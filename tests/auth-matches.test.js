import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer } from '../server/src/index.js';
import { closeDb } from '../server/src/db/index.js';
import { closeRedis } from '../server/src/redis/index.js';
import { simulator } from '../server/src/cricket/simulator.js';

describe('Auth, Roles, Matches & Simulator API', () => {
  let server;
  let baseUrl;
  let fanToken;
  let adminToken;

  beforeAll(async () => {
    const started = await startServer(0, { startSimulator: false });
    server = started.server;
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    simulator.stop();
    if (server) await new Promise((resolve) => server.close(resolve));
    await closeRedis();
    await closeDb();
  });

  it('POST /api/auth/signup creates a fan (ignores client role) and rejects duplicates with 409', async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan1@example.com',
        password: 'password123',
        name: 'Virat Fan',
        role: 'admin', // Attempted escalation must be ignored
      }),
    });
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.token).toBeTruthy();
    expect(data.user.role).toBe('fan');
    fanToken = data.token;

    const dup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fan1@example.com',
        password: 'password123',
        name: 'Dup Fan',
      }),
    });
    expect(dup.status).toBe(409);
  });

  it('POST /api/auth/login logs in seeded admin and rejects bad password with 401', async () => {
    const bad = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'wrong' }),
    });
    expect(bad.status).toBe(401);

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'Admin@12345' }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.user.role).toBe('admin');
    adminToken = data.token;
  });

  it('GET /api/matches includes demo match and POST /api/matches/demo/simulate enforces admin role', async () => {
    const listRes = await fetch(`${baseUrl}/api/matches`);
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.matches.some((m) => m.id === 'demo')).toBe(true);

    // Unauthenticated -> 401
    const unauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'six' }),
    });
    expect(unauth.status).toBe(401);

    // Fan -> 403
    const forbidden = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ action: 'six' }),
    });
    expect(forbidden.status).toBe(403);

    // Admin -> 200
    const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'six' }),
    });
    expect(simRes.status).toBe(200);
    const simData = await simRes.json();
    expect(simData.result.seq).toBe(1);
    expect(simData.result.runs).toBe(6);

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`);
    expect(ballsRes.status).toBe(200);
    const ballsData = await ballsRes.json();
    expect(ballsData.balls.length).toBe(1);
    expect(ballsData.balls[0].seq).toBe(1);
  });
});
