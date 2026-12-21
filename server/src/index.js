import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { migrate, getDbMode } from './db/index.js';
import { initRedis, getRedisMode } from './redis/index.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      instance: process.env.INSTANCE_ID || 'local',
      db: getDbMode(),
      redis: getRedisMode(),
    });
  });

  return app;
}

export async function startServer(port = Number(process.env.PORT || 3001)) {
  await migrate();
  await initRedis();
  const app = createApp();
  const server = http.createServer(app);

  await new Promise((resolve) => {
    server.listen(port, resolve);
  });

  console.log(`[Krikbuzz] Server listening on http://localhost:${port}`);
  return { app, server };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
