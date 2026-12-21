import assert from 'node:assert/strict';
import WebSocket from 'ws';

const API_1_URL = process.env.API_1_URL || 'http://127.0.0.1:3001';
const API_2_URL = process.env.API_2_URL || 'http://127.0.0.1:3002';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@12345';

async function run() {
  // Verify health on both instances
  const [h1, h2] = await Promise.all([
    fetch(`${API_1_URL}/api/health`).then((r) => r.json()),
    fetch(`${API_2_URL}/api/health`).then((r) => r.json()),
  ]);
  console.log('[G1] api-1 health:', h1);
  console.log('[G1] api-2 health:', h2);
  assert.equal(h1.redis, 'redis', 'api-1 must be connected to real Redis');
  assert.equal(h2.redis, 'redis', 'api-2 must be connected to real Redis');

  // Login as admin on api-1
  const loginRes = await fetch(`${API_1_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();

  const ws1Url = `${API_1_URL.replace(/^http/, 'ws')}/ws?matchId=demo`;
  const ws2Url = `${API_2_URL.replace(/^http/, 'ws')}/ws?matchId=demo`;

  const connect = (url) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const balls = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball') balls.push({ ...msg, receivedAt: Date.now() });
      });
      ws.on('open', () => resolve({ ws, balls }));
      ws.on('error', reject);
    });

  const [c1, c2] = await Promise.all([connect(ws1Url), connect(ws2Url)]);

  // Trigger a ball on api-1
  const t0 = Date.now();
  const simRes = await fetch(`${API_1_URL}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'six' }),
  });
  assert.equal(simRes.status, 200);
  const { result } = await simRes.json();
  const targetSeq = result.seq;

  // Wait for client B on api-2 to receive that exact seq
  const start = Date.now();
  let matchOnApi2 = null;
  while (Date.now() - start < 2000) {
    matchOnApi2 = c2.balls.find((b) => b.seq === targetSeq);
    if (matchOnApi2) break;
    await new Promise((r) => setTimeout(r, 15));
  }

  c1.ws.close();
  c2.ws.close();

  assert(matchOnApi2, `Client B on api-2 did not receive seq=${targetSeq} via Redis Pub/Sub`);
  const latencyMs = matchOnApi2.receivedAt - t0;
  console.log(`[G1] Cross-instance Redis Pub/Sub delivery seq=${targetSeq} on api-2 in ${latencyMs}ms`);
  assert(latencyMs < 1000, `Expected cross-instance latency < 1000ms, got ${latencyMs}ms`);
}

run().catch((err) => {
  console.error('[G1] FAILED:', err);
  process.exit(1);
});
