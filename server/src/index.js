import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { migrate, getDbMode } from './db/index.js';
import { initRedis, getRedisMode } from './redis/index.js';
import { seedAdmin } from './auth/index.js';
import { simulator } from './cricket/simulator.js';
import { attachWebSocketHub, publishMatchEvent } from './ws/hub.js';
import { generateBallCommentaryAsync, generateInningsSummaryAsync } from './ai/index.js';
import authRouter from './routes/auth.js';
import matchesRouter from './routes/matches.js';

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

  app.use('/api/auth', authRouter);
  app.use('/api/matches', matchesRouter);

  return app;
}

export async function startServer(port = Number(process.env.PORT || 3001), { startSimulator = true } = {}) {
  await migrate();
  await initRedis();
  await seedAdmin();
  await simulator.ensureDemoMatch();

  simulator.setHooks({
    onBallCommitted: async (ballPayload) => {
      // Broadcast ball immediately (<50ms)
      await publishMatchEvent(ballPayload.matchId, ballPayload);
      // Generate AI commentary asynchronously in the background
      generateBallCommentaryAsync(ballPayload, publishMatchEvent);
    },
    onInningsEnded: async (info) => {
      generateInningsSummaryAsync(info, publishMatchEvent);
    },
  });

  const app = createApp();
  const server = http.createServer(app);
  const wsHub = attachWebSocketHub(server);

  await new Promise((resolve) => {
    server.listen(port, resolve);
  });

  if (startSimulator) {
    simulator.start(3000);
  }

  console.log(`[Krikbuzz] Server listening on http://localhost:${port}`);
  return { app, server, wsHub };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
