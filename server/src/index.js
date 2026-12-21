import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { migrate, getDbMode } from './db/index.js';
import { initRedis, getRedisMode } from './redis/index.js';
import { seedAdmin } from './auth/index.js';
import { simulator } from './cricket/simulator.js';
import { seedHistoricalMatches } from './cricket/historicalData.js';
import { attachWebSocketHub, publishMatchEvent } from './ws/hub.js';
import { generateBallCommentaryAsync, generateInningsSummaryAsync } from './ai/index.js';
import authRouter from './routes/auth.js';
import matchesRouter from './routes/matches.js';
import predictionsRouter, { scoreOverPredictions } from './routes/predictions.js';
import chatRouter from './routes/chat.js';
import askRouter from './routes/ask.js';
import pushRouter, { notifyWicketSubscribers } from './routes/push.js';
import reactionsRouter from './routes/reactions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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
  app.use('/api/matches', predictionsRouter);
  app.use('/api/matches', chatRouter);
  app.use('/api/matches', askRouter);
  app.use('/api/matches', reactionsRouter);
  app.use('/api/push', pushRouter);

  // Serve built client static assets if present
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

export async function startServer(port = Number(process.env.PORT || 3001), { startSimulator = true } = {}) {
  await migrate();
  await initRedis();
  await seedAdmin();
  await seedHistoricalMatches();
  await simulator.ensureDemoMatch();

  let wsHub = null;

  simulator.setHooks({
    onBallCommitted: async (ballPayload) => {
      await publishMatchEvent(ballPayload.matchId, ballPayload);
      generateBallCommentaryAsync(ballPayload, publishMatchEvent, (id) =>
        wsHub ? wsHub.getActiveClientCount(id) : 0
      );
      notifyWicketSubscribers(ballPayload);
    },
    onOverCompleted: async (overInfo) => {
      await scoreOverPredictions(overInfo);
    },
    onInningsEnded: async (info) => {
      generateInningsSummaryAsync(info, publishMatchEvent);
    },
  });

  const app = createApp();
  const server = http.createServer(app);
  wsHub = attachWebSocketHub(server);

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
