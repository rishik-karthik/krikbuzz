import { Router } from 'express';
import { getDb } from '../db/index.js';
import { requireAuth, requireAdmin } from '../auth/index.js';
import { simulator } from '../cricket/simulator.js';
import { recordMatchActivity } from '../ai/index.js';

const router = Router();

export function mapBallRow(row) {
  return {
    type: 'ball',
    matchId: row.match_id,
    seq: Number(row.seq),
    cycle: Number(row.cycle),
    innings: Number(row.innings),
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    runs: Number(row.runs),
    extras: Number(row.extras),
    extraType: row.extra_type,
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    wicketType: row.wicket_type,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    scorecard: typeof row.scorecard === 'string' ? JSON.parse(row.scorecard) : row.scorecard,
    commentary: row.commentary,
    timestamp: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

router.get('/', async (_req, res) => {
  try {
    recordMatchActivity('demo');
    const db = getDb();
    const result = await db.query('SELECT * FROM matches ORDER BY id ASC');
    const matches = result.rows.map((m) => ({
      id: m.id,
      title: m.title,
      teamA: typeof m.team_a === 'string' ? JSON.parse(m.team_a) : m.team_a,
      teamB: typeof m.team_b === 'string' ? JSON.parse(m.team_b) : m.team_b,
      status: m.status,
      maxOvers: Number(m.max_overs),
      cycle: Number(m.cycle),
      lastSeq: Number(m.last_seq),
      scorecard: typeof m.scorecard === 'string' ? JSON.parse(m.scorecard) : m.scorecard,
      updatedAt: m.updated_at,
    }));
    res.status(200).json({ matches });
  } catch (err) {
    console.error('[Matches] List error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:id/balls', async (req, res) => {
  try {
    recordMatchActivity(req.params.id);
    const since = Math.max(0, Number.parseInt(req.query.since || '0', 10) || 0);
    const db = getDb();
    const result = await db.query(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
      [req.params.id, since]
    );
    res.status(200).json({ balls: result.rows.map(mapBallRow) });
  } catch (err) {
    console.error('[Matches] Balls fetch error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { action = 'next_ball' } = req.body || {};
    const allowed = ['next_ball', 'wicket', 'six', 'complete_over', 'end_innings', 'reset', 'pause', 'resume'];
    if (!allowed.includes(action)) {
      return res.status(400).json({ error: `Invalid action. Allowed: ${allowed.join(', ')}` });
    }
    const result = await simulator.simulateAction(req.params.id, action);
    return res.status(200).json({ ok: true, action, result });
  } catch (err) {
    console.error('[Matches] Simulate error:', err);
    return res.status(500).json({ error: err.message || 'Simulation failed' });
  }
});

export default router;
