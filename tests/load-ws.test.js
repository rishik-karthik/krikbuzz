import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server/src/index.js';
import { closeDb } from '../server/src/db/index.js';
import { closeRedis } from '../server/src/redis/index.js';
import { simulator } from '../server/src/cricket/simulator.js';

const emitTimestamps = new Map();

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const balls = [];
    const latencies = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') {
        const now = Date.now();
        balls.push(msg);
        if (emitTimestamps.has(msg.seq)) {
          latencies.push(now - emitTimestamps.get(msg.seq));
        }
      }
    });
    ws.on('open', () => resolve({ ws, balls, latencies }));
    ws.on('error', reject);
  });
}

async function waitUntil(fn, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

async function run() {
  const targetUrl = process.env.TARGET_URL ? process.env.TARGET_URL.replace(/\/$/, '') : null;
  let server = null;
  let wsHub = null;
  let baseUrl = targetUrl;
  let adminToken = null;

  if (!targetUrl) {
    const started = await startServer(0, { startSimulator: false });
    server = started.server;
    wsHub = started.wsHub;
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  } else {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: process.env.ADMIN_EMAIL || 'admin@krikbuzz.live',
        password: process.env.ADMIN_PASSWORD || 'Admin@12345',
      }),
    });
    assert.equal(loginRes.status, 200, 'Admin login failed on TARGET_URL');
    adminToken = (await loginRes.json()).token;
  }

  const matchesRes = await fetch(`${baseUrl}/api/matches`);
  assert.equal(matchesRes.status, 200);
  const { matches } = await matchesRes.json();
  const demo = matches.find((m) => m.id === 'demo');
  const startSeq = Number(demo?.lastSeq || 0);

  const wsOrigin = baseUrl.replace(/^http/, 'ws');
  const wsUrl = `${wsOrigin}/ws?matchId=demo&since=${startSeq}`;

  const emitBall = async (runs = 1) => {
    if (!targetUrl) {
      const b = await simulator.stepMatch('demo', { runs, isWicket: false });
      return b.seq;
    }
    const res = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'next_ball' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    return data.result.seq;
  };

  try {
    console.log(`[LoadTest] Connecting 50 concurrent WebSocket clients to ${wsUrl}...`);
    const clients = await Promise.all(Array.from({ length: 50 }, () => openClient(wsUrl)));
    console.log('[LoadTest] All 50 clients connected.');

    const totalInitialBalls = 5;
    let lastInitialSeq = startSeq;
    for (let i = 1; i <= totalInitialBalls; i++) {
      const seq = await emitBall(i % 4);
      emitTimestamps.set(seq, Date.now());
      lastInitialSeq = seq;
      await new Promise((r) => setTimeout(r, 150));
    }

    await waitUntil(() => clients.every((c) => c.balls.some((b) => b.seq >= lastInitialSeq)), 10000);

    const allLatencies = clients
      .flatMap((c) => c.latencies)
      .filter((v) => v >= 0)
      .sort((a, b) => a - b);
    const min = allLatencies[0] ?? 0;
    const max = allLatencies[allLatencies.length - 1] ?? 0;
    const avg = allLatencies.length
      ? (allLatencies.reduce((s, v) => s + v, 0) / allLatencies.length).toFixed(2)
      : '0.00';
    const p95 = percentile(allLatencies, 95);
    const p99 = percentile(allLatencies, 99);

    console.log(
      `[LoadTest] 50-client fan-out (${allLatencies.length} deliveries): min=${min}ms avg=${avg}ms p95=${p95}ms p99=${p99}ms max=${max}ms`
    );
    assert(max < 1000, `Expected max latency < 1000ms, got ${max}ms`);

    const disconnected = clients.slice(0, 10);
    const lastSeqBeforeDrop = disconnected[0].balls[disconnected[0].balls.length - 1].seq;
    for (const c of disconnected) {
      c.ws.close();
    }
    console.log(`[LoadTest] Disconnected 10 clients at seq=${lastSeqBeforeDrop}. Waiting 10s while emitting balls...`);

    const missedCount = 3;
    let latestSeqAfterDrop = lastSeqBeforeDrop;
    for (let i = 0; i < missedCount; i++) {
      await new Promise((r) => setTimeout(r, 3300));
      latestSeqAfterDrop = await emitBall(2);
    }

    const reconnectUrl = `${wsOrigin}/ws?matchId=demo&since=${lastSeqBeforeDrop}`;
    const reconnected = await Promise.all(Array.from({ length: 10 }, () => openClient(reconnectUrl)));

    await waitUntil(
      () => reconnected.every((c) => c.balls.some((b) => b.seq >= latestSeqAfterDrop)),
      10000
    );

    const expectedReplayed = latestSeqAfterDrop - lastSeqBeforeDrop;
    for (const c of reconnected) {
      const seqs = c.balls.map((b) => b.seq);
      assert(seqs.length >= expectedReplayed, `Expected at least ${expectedReplayed} replayed balls, got ${seqs.length}`);
      assert.equal(seqs[0], lastSeqBeforeDrop + 1, 'First replayed ball must be lastSeqBeforeDrop + 1');
      for (let i = 1; i < seqs.length; i++) {
        assert.equal(seqs[i], seqs[i - 1] + 1, 'Expected strict ascending seq without gaps/dupes');
      }
      c.ws.close();
    }

    for (const c of clients.slice(10)) {
      c.ws.close();
    }

    console.log('[LoadTest] Reconnect replay passed: 0 missed balls, 0 duplicates, strict ascending seq.');
  } finally {
    if (!targetUrl) {
      simulator.stop();
      await wsHub.close();
      await new Promise((resolve) => server.close(resolve));
      await closeRedis();
      await closeDb();
    }
  }
}

run().catch((err) => {
  console.error('[LoadTest] FAILED:', err);
  process.exit(1);
});
