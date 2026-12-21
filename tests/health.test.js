import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer } from '../server/src/index.js';
import { closeDb } from '../server/src/db/index.js';
import { closeRedis } from '../server/src/redis/index.js';

describe('Health & Boot', () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const started = await startServer(0);
    server = started.server;
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeRedis();
    await closeDb();
  });

  it('GET /api/health returns 200 { status: "ok" }', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
  });
});
