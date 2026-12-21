import { Router } from 'express';
import { verifyToken } from '../auth/index.js';
import { checkRateLimit } from '../redis/index.js';
import { publishMatchEvent } from '../ws/hub.js';

const router = Router();
export const VALID_REACTIONS = ['fire', 'wicket', 'clap', 'six'];

const pendingBatches = new Map(); // matchId -> { fire, wicket, clap, six }
const rollingTimestamps = new Map(); // matchId -> number[]
let flushTimer = null;

function ensureFlushLoop() {
  if (flushTimer) return;
  flushTimer = setInterval(() => {
    const now = Date.now();
    const cutoff = now - 10_000;

    for (const [matchId, counts] of pendingBatches.entries()) {
      const totalInTick = counts.fire + counts.wicket + counts.clap + counts.six;
      if (totalInTick === 0) continue;

      pendingBatches.set(matchId, { fire: 0, wicket: 0, clap: 0, six: 0 });

      const recent = (rollingTimestamps.get(matchId) || []).filter((ts) => ts > cutoff);
      rollingTimestamps.set(matchId, recent);

      // 25+ reactions in 10s (2.5+/s) = 100 hype; scales smoothly
      const hypeScore = Math.min(100, Math.round((recent.length / 25) * 100));

      publishMatchEvent(matchId, {
        type: 'reaction_batch',
        matchId,
        counts: {
          fire: Number(counts.fire),
          wicket: Number(counts.wicket),
          clap: Number(counts.clap),
          six: Number(counts.six),
        },
        totalInTick: Number(totalInTick),
        hypeScore: Number(hypeScore),
        timestamp: new Date(now).toISOString(),
      }).catch(() => {});
    }
  }, 250);
  if (flushTimer.unref) flushTimer.unref();
}

export function enqueueReaction(matchId, reactionType) {
  if (!VALID_REACTIONS.includes(reactionType)) return false;
  ensureFlushLoop();

  if (!pendingBatches.has(matchId)) {
    pendingBatches.set(matchId, { fire: 0, wicket: 0, clap: 0, six: 0 });
  }
  const batch = pendingBatches.get(matchId);
  batch[reactionType] += 1;

  const now = Date.now();
  const list = rollingTimestamps.get(matchId) || [];
  list.push(now);
  if (list.length > 500) list.splice(0, list.length - 500);
  rollingTimestamps.set(matchId, list);
  return true;
}

export function stopReactionFlusher() {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  pendingBatches.clear();
  rollingTimestamps.clear();
}

function getOptionalUserKey(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      const user = verifyToken(header.slice(7).trim());
      if (user?.id) return `u:${user.id}`;
    } catch {
      // fall through to IP
    }
  }
  return `ip:${req.ip || req.socket?.remoteAddress || 'guest'}`;
}

router.post('/:id/reactions', async (req, res) => {
  try {
    const matchId = req.params.id;
    const { type } = req.body || {};
    if (!VALID_REACTIONS.includes(type)) {
      return res.status(400).json({ error: `Invalid reaction. Must be one of: ${VALID_REACTIONS.join(', ')}` });
    }

    const actorKey = getOptionalUserKey(req);
    const rate = await checkRateLimit(`react:${matchId}:${actorKey}`, 15, 10_000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Reaction rate limit exceeded (max 15 taps per 10 seconds)',
        retryAfterMs: rate.retryAfterMs,
      });
    }

    enqueueReaction(matchId, type);
    return res.status(202).json({ ok: true, queued: type });
  } catch (err) {
    console.error('[Reactions] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
