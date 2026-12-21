import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { startServer } from '../server/src/index.js';
import { closeDb } from '../server/src/db/index.js';
import { closeRedis, resetMemoryRateLimits } from '../server/src/redis/index.js';
import { simulator } from '../server/src/cricket/simulator.js';

describe('Full API Contract: Predictions, Leaderboard, Chat Moderation, Grounded Ask, Push', () => {
  let server;
  let wsHub;
  let baseUrl;
  let wsUrl;
  let fan1Token;
  let fan2Token;
  let fan3Token;

  beforeAll(async () => {
    resetMemoryRateLimits();
    const started = await startServer(0, { startSimulator: false });
    server = started.server;
    wsHub = started.wsHub;
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`;

    const signup = async (email, name) => {
      const res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123', name }),
      });
      return (await res.json()).token;
    };

    fan1Token = await signup('p1@test.com', 'Alice');
    fan2Token = await signup('p2@test.com', 'Bob');
    fan3Token = await signup('p3@test.com', 'Charlie');
  });

  afterAll(async () => {
    simulator.stop();
    if (wsHub) await wsHub.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    await closeRedis();
    await closeDb();
  });

  it('enforces prediction validation, pre-over locking, uniqueness, and auto-scoring', async () => {
    // Invalid bucket -> 400
    const badBucket = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '99+' }),
    });
    expect(badBucket.status).toBe(400);

    // Valid predictions for Over 1 before any ball is bowled
    const p1 = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(p1.status).toBe(201);

    // Duplicate prediction -> 409
    const dup = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    expect(dup.status).toBe(409);

    // Fan 2 predicts 0-5 (adjacent to 6-10 -> 3 pts), Fan 3 predicts 11+ (adjacent -> 3 pts; or let's score 11+!)
    await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan2Token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan3Token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
    });

    // Connect WS to verify leaderboard_update broadcast
    const ws = new WebSocket(wsUrl);
    const events = [];
    await new Promise((resolve) => {
      ws.on('open', resolve);
      ws.on('message', (d) => events.push(JSON.parse(d.toString())));
    });

    // Bowl 1 ball (1 run) -> Over 1 has now started!
    await simulator.stepMatch('demo', { runs: 1, isWicket: false });

    // Predicting Over 1 after first ball must be rejected with 409
    const latePred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    expect(latePred.status).toBe(409);

    // Bowl 5 more balls (total 6 runs in over 1 -> bucket '6-10')
    for (let i = 0; i < 5; i++) {
      await simulator.stepMatch('demo', { runs: 1, isWicket: false });
    }

    // Wait for leaderboard_update WS event
    const start = Date.now();
    while (!events.some((e) => e.type === 'leaderboard_update') && Date.now() - start < 2000) {
      await new Promise((r) => setTimeout(r, 25));
    }
    ws.close();

    const lbEvent = events.find((e) => e.type === 'leaderboard_update');
    expect(lbEvent).toBeTruthy();
    expect(lbEvent.actualBucket).toBe('6-10');

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    expect(lbRes.status).toBe(200);
    const { leaderboard } = await lbRes.json();
    expect(leaderboard[0].name).toBe('Alice');
    expect(leaderboard[0].points).toBe(10);
    expect(leaderboard[0].exactHits).toBe(1);
    expect(leaderboard[1].points).toBe(3);
    expect(leaderboard[2].points).toBe(3);
  });

  it('enforces chat moderation (422) and sliding-window rate limit (429) for the same user', async () => {
    // Abusive message -> 422 and NOT persisted, and does not consume valid-message quota
    const toxic = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ text: 'you are a fucking idiot' }),
    });
    expect(toxic.status).toBe(422);

    // 5 valid messages -> 201
    for (let i = 1; i <= 5; i++) {
      const ok = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
        body: JSON.stringify({ text: `Great shot #${i}!` }),
      });
      expect(ok.status).toBe(201);
    }

    // 6th message within 10s -> 429
    const limited = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ text: 'Too fast!' }),
    });
    expect(limited.status).toBe(429);
  });

  it('grounds Ask the Match in MatchFacts and refuses out-of-scope questions', async () => {
    const scoreRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the current score and run rate?' }),
    });
    expect(scoreRes.status).toBe(200);
    const scoreData = await scoreRes.json();
    expect(scoreData.answer).toContain('6/0');
    expect(scoreData.refused).toBe(false);

    const weatherRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is the weather forecast and stadium capacity?' }),
    });
    expect(weatherRes.status).toBe(200);
    const weatherData = await weatherRes.json();
    expect(weatherData.refused).toBe(true);

    // Optional auth: both /ask and /leaderboard must also succeed WITH an Authorization header
    const authAsk = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ question: 'What is the current score?' }),
    });
    expect(authAsk.status).toBe(200);

    const authLb = await fetch(`${baseUrl}/api/matches/demo/leaderboard`, {
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    expect(authLb.status).toBe(200);
  });

  it('serves VAPID public key and stores push subscriptions', async () => {
    const keyRes = await fetch(`${baseUrl}/api/push/vapid-public-key`);
    expect(keyRes.status).toBe(200);
    const { publicKey } = await keyRes.json();
    expect(publicKey).toBeTruthy();

    const subRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'https://push.example.com/sub/123',
        keys: { p256dh: 'abc', auth: 'def' },
      }),
    });
    expect(subRes.status).toBe(201);
  });
});
