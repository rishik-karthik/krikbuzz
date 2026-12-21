import { Router } from 'express';
import { getDb } from '../db/index.js';
import { requireAuth } from '../auth/index.js';
import { publishMatchEvent } from '../ws/hub.js';

const router = Router();
const VALID_BUCKETS = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = bucketForRuns(actualRuns);
  const pIdx = VALID_BUCKETS.indexOf(predictedBucket);
  const aIdx = VALID_BUCKETS.indexOf(actualBucket);
  const diff = Math.abs(pIdx - aIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export async function getLeaderboard(matchId) {
  const db = getDb();
  const res = await db.query(
    `SELECT
       u.id AS "userId",
       u.name AS name,
       COALESCE(SUM(COALESCE(p.points, 0)), 0)::int AS points,
       COALESCE(SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END), 0)::int AS "exactHits",
       COUNT(p.id)::int AS "predictionsCount"
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, "exactHits" DESC, u.name ASC`,
    [matchId]
  );

  return res.rows.map((row, idx) => ({
    rank: idx + 1,
    userId: Number(row.userId),
    name: row.name,
    points: Number(row.points),
    exactHits: Number(row.exactHits),
    predictionsCount: Number(row.predictionsCount),
  }));
}

export async function scoreOverPredictions({ matchId, innings, over, runsInOver }) {
  const db = getDb();
  const pending = await db.query(
    `SELECT id, bucket FROM predictions
     WHERE match_id = $1 AND innings = $2 AND over_num = $3 AND scored = FALSE`,
    [matchId, innings, over]
  );

  if (pending.rows.length === 0) return;

  for (const row of pending.rows) {
    const pts = scorePrediction(row.bucket, runsInOver);
    await db.query(
      'UPDATE predictions SET points = $1, scored = TRUE WHERE id = $2',
      [pts, row.id]
    );
  }

  const leaderboard = await getLeaderboard(matchId);
  await publishMatchEvent(matchId, {
    type: 'leaderboard_update',
    matchId,
    innings,
    over,
    runsInOver,
    actualBucket: bucketForRuns(runsInOver),
    leaderboard,
    timestamp: new Date().toISOString(),
  });
}

router.post('/:id/predictions', requireAuth, async (req, res) => {
  try {
    const matchId = req.params.id;
    const { innings, over, bucket } = req.body || {};

    if (!VALID_BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: 'Invalid bucket. Must be "0-5", "6-10", or "11+"' });
    }
    const innNum = Number(innings);
    const overNum = Number(over);
    if (![1, 2].includes(innNum) || !Number.isInteger(overNum) || overNum < 1) {
      return res.status(400).json({ error: 'Valid innings (1 or 2) and over (>= 1) are required' });
    }

    const db = getDb();
    const matchRes = await db.query('SELECT * FROM matches WHERE id = $1', [matchId]);
    if (matchRes.rows.length === 0) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const match = matchRes.rows[0];
    if (overNum > match.max_overs) {
      return res.status(400).json({ error: `Over must be <= ${match.max_overs}` });
    }

    const sc = typeof match.scorecard === 'string' ? JSON.parse(match.scorecard) : match.scorecard;
    if (sc.status === 'completed' || innNum < sc.currentInnings) {
      return res.status(409).json({ error: 'Over already started' });
    }

    if (innNum === sc.currentInnings) {
      const inn = innNum === 1 ? sc.innings1 : sc.innings2;
      const currentActiveOver = Math.floor(inn.legalBalls / 6) + 1;
      const hasBallsInRequestedOver =
        overNum < currentActiveOver ||
        (overNum === currentActiveOver &&
          (inn.legalBalls % 6 > 0 || (inn.overRuns && inn.overRuns[String(overNum)] !== undefined)));

      if (inn.completed || hasBallsInRequestedOver) {
        return res.status(409).json({ error: 'Over already started' });
      }
    }

    const insertRes = await db.query(
      `INSERT INTO predictions (match_id, user_id, innings, over_num, bucket)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, match_id, user_id, innings, over_num, bucket, points, scored, created_at`,
      [matchId, req.user.id, innNum, overNum, bucket]
    );

    const row = insertRes.rows[0];
    return res.status(201).json({
      prediction: {
        id: Number(row.id),
        matchId: row.match_id,
        userId: Number(row.user_id),
        innings: Number(row.innings),
        over: Number(row.over_num),
        bucket: row.bucket,
        points: row.points === null ? null : Number(row.points),
        scored: Boolean(row.scored),
      },
    });
  } catch (err) {
    if (err.code === '23505' || /unique/i.test(err.message || '')) {
      return res.status(409).json({ error: 'Prediction already submitted for this over' });
    }
    console.error('[Predictions] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id/predictions', requireAuth, async (req, res) => {
  try {
    const db = getDb();
    const result = await db.query(
      `SELECT id, match_id, user_id, innings, over_num, bucket, points, scored, created_at
       FROM predictions
       WHERE match_id = $1 AND user_id = $2
       ORDER BY innings ASC, over_num ASC`,
      [req.params.id, req.user.id]
    );
    res.status(200).json({
      predictions: result.rows.map((r) => ({
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        innings: r.innings,
        over: r.over_num,
        bucket: r.bucket,
        points: r.points,
        scored: r.scored,
      })),
    });
  } catch (err) {
    console.error('[Predictions] List error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id/leaderboard', async (req, res) => {
  try {
    const leaderboard = await getLeaderboard(req.params.id);
    res.status(200).json({ leaderboard });
  } catch (err) {
    console.error('[Leaderboard] Error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
