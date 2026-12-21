import { getDb } from '../db/index.js';

// DLS-inspired resource remaining percentages (0.0 to 1.0)
// Rows: wickets lost 0..10. Columns: overs remaining fraction [1.0, 0.8, 0.6, 0.4, 0.2, 0.0]
const DLS_FRACTIONS = [1.0, 0.8, 0.6, 0.4, 0.2, 0.0];
const DLS_TABLE = [
  [1.00, 0.85, 0.69, 0.50, 0.28, 0.00], // 0 wkts
  [0.93, 0.80, 0.65, 0.48, 0.27, 0.00], // 1 wkt
  [0.85, 0.74, 0.61, 0.45, 0.26, 0.00], // 2 wkts
  [0.75, 0.66, 0.55, 0.42, 0.24, 0.00], // 3 wkts
  [0.64, 0.57, 0.48, 0.37, 0.22, 0.00], // 4 wkts
  [0.52, 0.47, 0.40, 0.32, 0.20, 0.00], // 5 wkts
  [0.39, 0.36, 0.32, 0.26, 0.17, 0.00], // 6 wkts
  [0.27, 0.25, 0.23, 0.19, 0.13, 0.00], // 7 wkts
  [0.16, 0.15, 0.14, 0.12, 0.09, 0.00], // 8 wkts
  [0.07, 0.07, 0.06, 0.06, 0.05, 0.00], // 9 wkts
  [0.00, 0.00, 0.00, 0.00, 0.00, 0.00], // 10 wkts
];

export const PHASE_PAR_RPO = {
  powerplay: 7.9,
  middle: 7.5,
  death: 10.4,
};

export function getRemainingResourceFraction(oversRemainingFraction, wicketsLost) {
  const w = Math.max(0, Math.min(10, Math.floor(wicketsLost)));
  const f = Math.max(0, Math.min(1, oversRemainingFraction));
  const row = DLS_TABLE[w];

  if (f >= 1) return row[0];
  if (f <= 0) return 0;

  for (let i = 0; i < DLS_FRACTIONS.length - 1; i++) {
    const hi = DLS_FRACTIONS[i];
    const lo = DLS_FRACTIONS[i + 1];
    if (f <= hi && f >= lo) {
      const t = (f - lo) / (hi - lo);
      return row[i + 1] + t * (row[i] - row[i + 1]);
    }
  }
  return 0;
}

export const HISTORICAL_T20_SEED = [
  { max_overs: 20, innings1_runs: 184, innings1_wickets: 5, innings2_runs: 187, innings2_wickets: 4, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 196, innings1_wickets: 4, innings2_runs: 178, innings2_wickets: 8, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 162, innings1_wickets: 7, innings2_runs: 165, innings2_wickets: 3, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 211, innings1_wickets: 3, innings2_runs: 192, innings2_wickets: 7, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 148, innings1_wickets: 9, innings2_runs: 151, innings2_wickets: 2, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 175, innings1_wickets: 6, innings2_runs: 169, innings2_wickets: 9, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 189, innings1_wickets: 5, innings2_runs: 190, innings2_wickets: 6, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 168, innings1_wickets: 8, innings2_runs: 154, innings2_wickets: 10, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 203, innings1_wickets: 4, innings2_runs: 204, innings2_wickets: 5, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 155, innings1_wickets: 7, innings2_runs: 158, innings2_wickets: 4, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 179, innings1_wickets: 6, innings2_runs: 171, innings2_wickets: 8, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 192, innings1_wickets: 5, innings2_runs: 185, innings2_wickets: 7, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 144, innings1_wickets: 8, innings2_runs: 145, innings2_wickets: 3, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 166, innings1_wickets: 6, innings2_runs: 168, innings2_wickets: 5, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 218, innings1_wickets: 3, innings2_runs: 195, innings2_wickets: 9, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 171, innings1_wickets: 7, innings2_runs: 172, innings2_wickets: 6, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 183, innings1_wickets: 5, innings2_runs: 174, innings2_wickets: 8, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 159, innings1_wickets: 8, innings2_runs: 161, innings2_wickets: 4, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 199, innings1_wickets: 4, innings2_runs: 188, innings2_wickets: 7, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 138, innings1_wickets: 10, innings2_runs: 139, innings2_wickets: 2, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 177, innings1_wickets: 6, innings2_runs: 179, innings2_wickets: 5, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 194, innings1_wickets: 5, innings2_runs: 181, innings2_wickets: 9, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 164, innings1_wickets: 7, innings2_runs: 160, innings2_wickets: 8, winner: 'batting_first' },
  { max_overs: 20, innings1_runs: 186, innings1_wickets: 4, innings2_runs: 189, innings2_wickets: 6, winner: 'chasing' },
  { max_overs: 20, innings1_runs: 173, innings1_wickets: 6, innings2_runs: 168, innings2_wickets: 7, winner: 'batting_first' },
];

let cachedStats = {
  sampleSize: HISTORICAL_T20_SEED.length,
  avgFirstInningsParRpo: 8.85,
  chaseWinRate: 0.52,
};

export function getCachedCalibrationStats() {
  return cachedStats;
}

export async function refreshCalibrationStats() {
  try {
    const db = getDb();
    const res = await db.query(
      `SELECT
         COUNT(*)::int AS sample_size,
         AVG(innings1_runs::float / NULLIF(max_overs, 0)) AS avg_rpo,
         AVG(CASE WHEN winner = 'chasing' THEN 1.0 ELSE 0.0 END) AS chase_rate
       FROM historical_matches`
    );
    const row = res.rows[0];
    if (row && Number(row.sample_size) > 0) {
      cachedStats = {
        sampleSize: Number(row.sample_size),
        avgFirstInningsParRpo: Number(Number(row.avg_rpo || 8.85).toFixed(2)),
        chaseWinRate: Number(Number(row.chase_rate || 0.52).toFixed(3)),
      };
    }
  } catch {
    // Keep existing cachedStats if DB not ready
  }
  return cachedStats;
}

export async function seedHistoricalMatches() {
  const db = getDb();
  const countRes = await db.query('SELECT COUNT(*)::int AS cnt FROM historical_matches');
  if (Number(countRes.rows[0]?.cnt || 0) === 0) {
    for (const m of HISTORICAL_T20_SEED) {
      await db.query(
        `INSERT INTO historical_matches (source, max_overs, innings1_runs, innings1_wickets, innings2_runs, innings2_wickets, winner)
         VALUES ('t20_archive', $1, $2, $3, $4, $5, $6)`,
        [m.max_overs, m.innings1_runs, m.innings1_wickets, m.innings2_runs, m.innings2_wickets, m.winner]
      );
    }
  }
  return refreshCalibrationStats();
}

export async function recordCompletedMatchCycle(scorecard) {
  try {
    if (!scorecard?.innings1 || !scorecard?.innings2) return;
    const i1 = scorecard.innings1;
    const i2 = scorecard.innings2;
    const winner =
      i2.totalRuns > i1.totalRuns
        ? 'chasing'
        : i2.totalRuns === i1.totalRuns
        ? 'tie'
        : 'batting_first';

    const db = getDb();
    await db.query(
      `INSERT INTO historical_matches (source, max_overs, innings1_runs, innings1_wickets, innings2_runs, innings2_wickets, winner)
       VALUES ('demo_cycle', $1, $2, $3, $4, $5, $6)`,
      [
        Number(scorecard.maxOvers || 5),
        Number(i1.totalRuns),
        Number(i1.wickets),
        Number(i2.totalRuns),
        Number(i2.wickets),
        winner,
      ]
    );
    await refreshCalibrationStats();
  } catch (err) {
    console.error('[HistoricalData] Failed to record completed match cycle:', err.message);
  }
}
