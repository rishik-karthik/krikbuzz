import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server/src/index.js';
import { closeDb } from '../server/src/db/index.js';
import { closeRedis } from '../server/src/redis/index.js';
import { simulator } from '../server/src/cricket/simulator.js';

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

const emitTimestamps = new Map();

async function waitUntil(fn, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

async function run() {
  const { server, wsHub } = await startServer(0, { startSimulator: false });
  const { port } = server.address();
  const wsUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=0`;

  try {
    console.log(`[LoadTest] Connecting 50 concurrent WebSocket clients to ${wsUrl}...`);
    const clients = await Promise.all(Array.from({ length: 50 }, () => openClient(wsUrl)));
    console.log('[LoadTest] All 50 clients connected.');

    // Emit 5 balls and measure broadcast latency across all 50 clients
    const totalInitialBalls = 5;
    for (let i = 1; i <= totalInitialBalls; i++) {
      emitTimestamps.set(i, Date.now());
      await simulator.stepMatch('demo', { runs: i % 4, isWicket: false });
      await new Promise((r) => setTimeout(r, 150));
    }

    await waitUntil(() => clients.every((c) => c.balls.length >= totalInitialBalls), 5000);

    const allLatencies = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
    const min = allLatencies[0];
    const max = allLatencies[allLatencies.length - 1];
    const avg = (allLatencies.reduce((s, v) => s + v, 0) / allLatencies.length).toFixed(2);
    const p95 = percentile(allLatencies, 95);
    const p99 = percentile(allLatencies, 99);

    console.log(
      `[LoadTest] 50-client fan-out (${allLatencies.length} deliveries): min=${min}ms avg=${avg}ms p95=${p95}ms p99=${p99}ms max=${max}ms`
    );
    assert(max < 1000, `Expected max latency < 1000ms, got ${max}ms`);

    // Disconnect 10 clients for 10 seconds while balls are emitted
    const disconnected = clients.slice(0, 10);
    const lastSeqBeforeDrop = disconnected[0].balls[disconnected[0].balls.length - 1].seq;
    for (const c of disconnected) {
      c.ws.close();
    }
    console.log(`[LoadTest] Disconnected 10 clients at seq=${lastSeqBeforeDrop}. Waiting 10s while emitting balls...`);

    const missedCount = 3;
    for (let i = 0; i < missedCount; i++) {
      await new Promise((r) => setTimeout(r, 3300));
      await simulator.stepMatch('demo', { runs: 2, isWicket: false });
    }

    const expectedFinalSeq = lastSeqBeforeDrop + missedCount;
    const reconnectUrl = `ws://127.0.0.1:${port}/ws?matchId=demo&since=${lastSeqBeforeDrop}`;
    const reconnected = await Promise.all(Array.from({ length: 10 }, () => openClient(reconnectUrl)));

    await waitUntil(() => reconnected.every((c) => c.balls.length >= missedCount), 5000);

    for (const c of reconnected) {
      const seqs = c.balls.map((b) => b.seq);
      assert.equal(seqs.length, missedCount, `Expected ${missedCount} replayed balls, got ${seqs.length}`);
      for (let i = 0; i < seqs.length; i++) {
        assert.equal(seqs[i], lastSeqBeforeDrop + 1 + i, `Expected strict ascending seq without gaps/dupes`);
      }
      assert.equal(seqs[seqs.length - 1], expectedFinalSeq);
      c.ws.close();
    }

    for (const c of clients.slice(10)) {
      c.ws.close();
    }

    console.log('[LoadTest] Reconnect replay passed: 0 missed balls, 0 duplicates, strict ascending seq.');
  } finally {
    simulator.stop();
    await wsHub.close();
    await new Promise((resolve) => server.close(resolve));
    await closeRedis();
    await closeDb();
  }
}

run().catch((err) => {
  console.error('[LoadTest] FAILED:', err);
  process.exit(1);
});
