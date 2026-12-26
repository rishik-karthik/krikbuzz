import { WebSocketServer, WebSocket } from 'ws';
import { getDb } from '../db/index.js';
import { publishEvent, subscribeChannel, checkRateLimit } from '../redis/index.js';
import { mapBallRow } from '../routes/matches.js';
import { enqueueReaction, VALID_REACTIONS } from '../routes/reactions.js';

export function matchChannel(matchId) {
  return `match:${matchId}`;
}

export async function publishMatchEvent(matchId, payload) {
  await publishEvent(matchChannel(matchId), payload);
}

export function attachWebSocketHub(httpServer) {
  const wss = new WebSocketServer({ noServer: true });
  const channelSubscriptions = new Map(); // matchId -> Set<clientCtx>
  const redisUnsubs = new Map();

  async function ensureChannelSubscribed(matchId) {
    if (channelSubscriptions.has(matchId)) return;
    channelSubscriptions.set(matchId, new Set());
    const unsub = await subscribeChannel(matchChannel(matchId), (event) => {
      const clients = channelSubscriptions.get(matchId);
      if (!clients) return;
      for (const ctx of clients) {
        ctx.handleLiveEvent(event);
      }
    });
    redisUnsubs.set(matchId, unsub);
  }

  function safeSend(ws, obj) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws, _req, url) => {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const since = Math.max(0, Number.parseInt(url.searchParams.get('since') || '0', 10) || 0);

    let mode = 'BUFFERING';
    let lastSentSeq = since;
    const buffer = [];

    const deliverEvent = (event) => {
      if (event.type === 'ball' && typeof event.seq === 'number') {
        if (event.seq <= lastSentSeq) return; // Dedupe
        lastSentSeq = event.seq;
      }
      safeSend(ws, event);
    };

    const ctx = {
      ws,
      handleLiveEvent: (event) => {
        if (mode === 'BUFFERING') {
          buffer.push(event);
        } else {
          deliverEvent(event);
        }
      },
    };

    // Step 1: Immediately subscribe in BUFFERING mode before querying DB
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    await ensureChannelSubscribed(matchId);
    const clients = channelSubscriptions.get(matchId);
    clients.add(ctx);

    const socketId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg?.type === 'reaction' && VALID_REACTIONS.includes(msg.reaction)) {
          const rate = await checkRateLimit(`react:${matchId}:ws:${socketId}`, 15, 10_000);
          if (rate.allowed) {
            enqueueReaction(matchId, msg.reaction);
          }
        }
      } catch {
        // Ignore malformed client WS messages
      }
    });

    ws.on('close', () => {
      clients.delete(ctx);
    });

    ws.on('error', () => {
      clients.delete(ctx);
    });

    try {
      // Step 2: Query PostgreSQL for missed balls where seq > since
      const db = getDb();
      const res = await db.query(
        'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
        [matchId, since]
      );

      // Step 3: Stream missed DB balls in exact ascending seq order
      for (const row of res.rows) {
        const ballEvent = mapBallRow(row);
        deliverEvent(ballEvent);
      }

      // Step 4: Drain live buffer, deduplicating any overlap via lastSentSeq
      while (buffer.length > 0) {
        const queued = buffer.shift();
        deliverEvent(queued);
      }

      // Step 5: Switch to LIVE mode
      mode = 'LIVE';
    } catch (err) {
      console.error('[WS] Replay error:', err);
      safeSend(ws, { type: 'error', message: 'Failed to replay match stream' });
      mode = 'LIVE';
    }
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }, 25_000);
  if (heartbeat.unref) heartbeat.unref();

  return {
    wss,
    getActiveClientCount: (matchId = 'demo') => channelSubscriptions.get(matchId)?.size || 0,
    close: async () => {
      clearInterval(heartbeat);
      for (const unsub of redisUnsubs.values()) {
        unsub();
      }
      redisUnsubs.clear();
      channelSubscriptions.clear();
      for (const ws of wss.clients) {
        ws.terminate();
      }
      await new Promise((resolve) => wss.close(resolve));
    },
  };
}
