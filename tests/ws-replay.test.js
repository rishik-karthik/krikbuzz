import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { startServer } from '../server/src/index.js';
import { closeDb } from '../server/src/db/index.js';
import { closeRedis } from '../server/src/redis/index.js';
import { simulator } from '../server/src/cricket/simulator.js';

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()));
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for condition');
}

describe('WebSocket Hub, Replay & Async AI Commentary', () => {
  let server;
  let wsHub;
  let wsBase;

  beforeAll(async () => {
    const started = await startServer(0, { startSimulator: false });
    server = started.server;
    wsHub = started.wsHub;
    const { port } = server.address();
    wsBase = `ws://127.0.0.1:${port}/ws`;
  });

  afterAll(async () => {
    simulator.stop();
    if (wsHub) await wsHub.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    await closeRedis();
    await closeDb();
  });

  it('delivers live balls, async commentary, and replays missed balls with zero duplicates', async () => {
    const { ws: ws1, messages: msgs1 } = await connectWs(`${wsBase}?matchId=demo&since=0`);

    // Trigger 2 balls
    await simulator.stepMatch('demo', { runs: 4, isWicket: false });
    await simulator.stepMatch('demo', { runs: 6, isWicket: false });

    await waitFor(() => msgs1.filter((m) => m.type === 'ball').length >= 2);
    await waitFor(() => msgs1.filter((m) => m.type === 'commentary').length >= 2, 6500);

    const balls1 = msgs1.filter((m) => m.type === 'ball');
    expect(balls1.map((b) => b.seq)).toEqual([1, 2]);
    ws1.close();

    // Emit 2 more balls while client is disconnected
    await simulator.stepMatch('demo', { runs: 1, isWicket: false });
    await simulator.stepMatch('demo', { runs: 0, isWicket: true, wicketType: 'bowled' });

    // Reconnect with since=2 -> should receive seq 3 and 4 only
    const { ws: ws2, messages: msgs2 } = await connectWs(`${wsBase}?matchId=demo&since=2`);
    await waitFor(() => msgs2.filter((m) => m.type === 'ball').length >= 2);

    const balls2 = msgs2.filter((m) => m.type === 'ball');
    expect(balls2.map((b) => b.seq)).toEqual([3, 4]);
    ws2.close();

    // Connect without &since= parameter -> defaults to since=0 cleanly
    const { ws: ws3, messages: msgs3 } = await connectWs(`${wsBase}?matchId=demo`);
    await waitFor(() => msgs3.filter((m) => m.type === 'ball').length >= 4);
    expect(msgs3.filter((m) => m.type === 'ball').map((b) => b.seq)).toEqual([1, 2, 3, 4]);
    ws3.close();
  });
});
