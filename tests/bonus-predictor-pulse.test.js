import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { createInitialScorecard, applyBall } from '../server/src/cricket/engine.js';
import { computeWinProbability } from '../server/src/cricket/winPredictor.js';
import { startServer } from '../server/src/index.js';
import { closeDb } from '../server/src/db/index.js';
import { closeRedis, resetMemoryRateLimits } from '../server/src/redis/index.js';
import { simulator } from '../server/src/cricket/simulator.js';
import { stopReactionFlusher } from '../server/src/routes/reactions.js';

describe('Bonus Feature A: Win Predictor Unit Tests', () => {
  const stats = { sampleSize: 25, avgFirstInningsParRpo: 8.85, chaseWinRate: 0.52 };

  it('computes 1st-innings projection and whatIf ordering (wicket < dot < six)', () => {
    let sc = createInitialScorecard(5);
    sc = applyBall(sc, { runs: 4, isWicket: false }).nextScorecard;
    const wp = computeWinProbability(sc, stats);

    expect(wp.projectedScore).toBeGreaterThan(0);
    expect(wp.calibrationSampleSize).toBe(25);
    expect(wp.whatIf.wicket).toBeLessThan(wp.whatIf.dot);
    expect(wp.whatIf.dot).toBeLessThanOrEqual(wp.whatIf.six);
  });

  it('computes 2nd-innings chase edge cases (already won = 100%, all out = 0%, wicket drops %, six raises %)', () => {
    let sc = createInitialScorecard(2);
    // Score 10 in 1st innings (2 overs) -> target 11
    for (let i = 0; i < 12; i++) {
      sc = applyBall(sc, { runs: i < 10 ? 1 : 0, isWicket: false }).nextScorecard;
    }
    expect(sc.currentInnings).toBe(2);
    expect(sc.innings2.target).toBe(11);

    const before = computeWinProbability(sc, stats);
    const afterWicket = computeWinProbability(
      applyBall(sc, { runs: 0, isWicket: true, wicketType: 'bowled' }).nextScorecard,
      stats
    );
    const afterSix = computeWinProbability(
      applyBall(sc, { runs: 6, isWicket: false }).nextScorecard,
      stats
    );
    expect(afterWicket.battingTeamWinPct).toBeLessThan(before.battingTeamWinPct);
    expect(afterSix.battingTeamWinPct).toBeGreaterThan(before.battingTeamWinPct);

    // Chased target -> 100%
    let wonSc = applyBall(sc, { runs: 6, isWicket: false }).nextScorecard;
    wonSc = applyBall(wonSc, { runs: 6, isWicket: false }).nextScorecard;
    expect(wonSc.status).toBe('completed');
    expect(computeWinProbability(wonSc, stats).battingTeamWinPct).toBe(100);

    // All out before target -> 0%
    let lostSc = sc;
    for (let i = 0; i < 10; i++) {
      lostSc = applyBall(lostSc, { runs: 0, isWicket: true, wicketType: 'caught' }).nextScorecard;
    }
    expect(lostSc.status).toBe('completed');
    expect(computeWinProbability(lostSc, stats).battingTeamWinPct).toBe(0);
  });
});

describe('Bonus Features A & B: API & WebSocket Integration', () => {
  let server;
  let wsHub;
  let baseUrl;
  let wsUrl;

  beforeAll(async () => {
    resetMemoryRateLimits();
    const started = await startServer(0, { startSimulator: false });
    server = started.server;
    wsHub = started.wsHub;
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`;
  });

  afterAll(async () => {
    stopReactionFlusher();
    simulator.stop();
    if (wsHub) await wsHub.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    await closeRedis();
    await closeDb();
  });

  it('GET /api/matches/demo/win-probability returns calibrated prediction, whatIf, and timeline', async () => {
    await simulator.stepMatch('demo', { runs: 4, isWicket: false });
    await simulator.stepMatch('demo', { runs: 0, isWicket: true, wicketType: 'caught' });

    const res = await fetch(`${baseUrl}/api/matches/demo/win-probability`);
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(typeof data.battingTeamWinPct).toBe('number');
    expect(typeof data.bowlingTeamWinPct).toBe('number');
    expect(data.battingTeamWinPct + data.bowlingTeamWinPct).toBe(100);
    expect(data.calibrationSampleSize).toBeGreaterThanOrEqual(25);
    expect(data.whatIf).toHaveProperty('dot');
    expect(data.whatIf).toHaveProperty('four');
    expect(data.whatIf).toHaveProperty('six');
    expect(data.whatIf).toHaveProperty('wicket');
    expect(Array.isArray(data.timeline)).toBe(true);
    expect(data.timeline.length).toBe(2);
    expect(data.timeline[0].seq).toBe(1);
    expect(data.timeline[1].isWicket).toBe(true);
  });

  it('POST /api/matches/demo/reactions batches over 250ms and enforces 15/10s rate limit (429)', async () => {
    const ws = new WebSocket(wsUrl);
    const batches = [];
    await new Promise((resolve) => {
      ws.on('open', resolve);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'reaction_batch') batches.push(msg);
      });
    });

    // Send 15 reactions -> 202
    for (let i = 0; i < 15; i++) {
      const type = i % 2 === 0 ? 'fire' : 'six';
      const r = await fetch(`${baseUrl}/api/matches/demo/reactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type }),
      });
      expect(r.status).toBe(202);
    }

    // 16th within 10s -> 429
    const limited = await fetch(`${baseUrl}/api/matches/demo/reactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'clap' }),
    });
    expect(limited.status).toBe(429);

    // Wait for 250ms batch flush
    const start = Date.now();
    while (batches.length === 0 && Date.now() - start < 1500) {
      await new Promise((r) => setTimeout(r, 30));
    }
    ws.close();

    expect(batches.length).toBeGreaterThanOrEqual(1);
    const totalFlushed = batches.reduce((s, b) => s + b.totalInTick, 0);
    expect(totalFlushed).toBe(15);
    expect(batches[batches.length - 1].hypeScore).toBeGreaterThan(0);
  });
});
