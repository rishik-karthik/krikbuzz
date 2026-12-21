import { getDb } from '../db/index.js';
import { acquireSimulatorLock } from '../redis/index.js';
import { DEFAULT_TEAMS, createInitialScorecard, applyBall } from './engine.js';
import { getCachedCalibrationStats, recordCompletedMatchCycle } from './historicalData.js';
import { computeWinProbability } from './winPredictor.js';

const BALL_OUTCOMES = [
  { weight: 28, runs: 0, extraType: null, isWicket: false },
  { weight: 26, runs: 1, extraType: null, isWicket: false },
  { weight: 10, runs: 2, extraType: null, isWicket: false },
  { weight: 3, runs: 3, extraType: null, isWicket: false },
  { weight: 13, runs: 4, extraType: null, isWicket: false },
  { weight: 7, runs: 6, extraType: null, isWicket: false },
  { weight: 4, runs: 0, extraType: 'wide', isWicket: false },
  { weight: 2, runs: 1, extraType: 'no_ball', isWicket: false },
  { weight: 2, runs: 1, extraType: 'bye', isWicket: false },
  { weight: 2, runs: 1, extraType: 'leg_bye', isWicket: false },
  { weight: 3, runs: 0, extraType: null, isWicket: true, wicketType: 'caught' },
];

function pickRandomOutcome() {
  const total = BALL_OUTCOMES.reduce((s, o) => s + o.weight, 0);
  let r = Math.random() * total;
  for (const outcome of BALL_OUTCOMES) {
    r -= outcome.weight;
    if (r <= 0) return outcome;
  }
  return BALL_OUTCOMES[0];
}

function quickFallbackCommentary(ball) {
  if (ball.isWicket) {
    return `OUT! ${ball.bowler} strikes — ${ball.batter} departs (${ball.wicketType || 'caught'})!`;
  }
  if (ball.extraType === 'wide') return `Wide ball down the leg side by ${ball.bowler}.`;
  if (ball.extraType === 'no_ball') return `No ball! Overstepped by ${ball.bowler}, free hit coming up.`;
  if (ball.runs === 6) return `MAXIMUM! ${ball.batter} launches ${ball.bowler} deep into the stands for SIX!`;
  if (ball.runs === 4) return `FOUR! Crisp boundary by ${ball.batter} off ${ball.bowler}.`;
  if (ball.runs === 0) return `Dot ball. ${ball.bowler} keeps it tight to ${ball.batter}.`;
  return `${ball.runs} run${ball.runs > 1 ? 's' : ''} taken by ${ball.batter} off ${ball.bowler}.`;
}

class MatchSimulator {
  constructor() {
    this.timer = null;
    this.paused = false;
    this.hooks = {
      onBallCommitted: null,
      onOverCompleted: null,
      onInningsEnded: null,
    };
    this.inFlight = false;
  }

  setHooks(hooks) {
    this.hooks = { ...this.hooks, ...hooks };
  }

  async ensureDemoMatch() {
    const db = getDb();
    const existing = await db.query('SELECT id FROM matches WHERE id = $1', ['demo']);
    if (existing.rows.length > 0) return;

    const initialScorecard = createInitialScorecard(5, DEFAULT_TEAMS.teamA, DEFAULT_TEAMS.teamB);
    await db.query(
      `INSERT INTO matches (id, title, team_a, team_b, status, max_overs, cycle, last_seq, scorecard)
       VALUES ($1, $2, $3, $4, 'live', 5, 1, 0, $5)`,
      [
        'demo',
        'Mumbai Mavericks vs Bengaluru Blazers (T5 Clash)',
        JSON.stringify(DEFAULT_TEAMS.teamA),
        JSON.stringify(DEFAULT_TEAMS.teamB),
        JSON.stringify(initialScorecard),
      ]
    );
  }

  async stepMatch(matchId = 'demo', forcedEvent = null) {
    if (this.inFlight) return null;
    this.inFlight = true;
    try {
      const db = getDb();
      let txResult = null;

      await db.transaction(async (tx) => {
        const res = await tx.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
        if (res.rows.length === 0) throw new Error(`Match ${matchId} not found`);
        const match = res.rows[0];
        let scorecard = typeof match.scorecard === 'string' ? JSON.parse(match.scorecard) : match.scorecard;
        let cycle = Number(match.cycle);

        // If previous cycle ended, start a fresh cycle while keeping last_seq strictly monotonic!
        if (scorecard.status === 'completed') {
          cycle += 1;
          scorecard = createInitialScorecard(Number(match.max_overs), DEFAULT_TEAMS.teamA, DEFAULT_TEAMS.teamB);
          await tx.query('DELETE FROM predictions WHERE match_id = $1', [matchId]);
        }

        const event = forcedEvent || pickRandomOutcome();
        const prevWin = computeWinProbability(scorecard, getCachedCalibrationStats(), [], null, false);
        const transition = applyBall(scorecard, event, DEFAULT_TEAMS);
        const nextSeq = Number(match.last_seq) + 1;
        const ball = transition.ballRecord;
        const initialCommentary = quickFallbackCommentary(ball);
        const timestamp = new Date().toISOString();
        const activeInn =
          transition.nextScorecard.currentInnings === 2 && transition.nextScorecard.innings2
            ? transition.nextScorecard.innings2
            : transition.nextScorecard.innings1;
        const prevPctForSameTeam =
          prevWin.battingTeam === activeInn.battingTeam
            ? prevWin.battingTeamWinPct
            : 100 - prevWin.battingTeamWinPct;
        const winProbability = computeWinProbability(
          transition.nextScorecard,
          getCachedCalibrationStats(),
          activeInn.recentBalls,
          prevPctForSameTeam
        );

        await tx.query(
          `INSERT INTO balls (
            match_id, seq, cycle, innings, over_num, ball_in_over,
            runs, extras, extra_type, is_legal, is_wicket, wicket_type,
            batter, non_striker, bowler, scorecard, commentary
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
          [
            matchId,
            nextSeq,
            cycle,
            ball.innings,
            ball.over,
            ball.ballInOver,
            ball.runs,
            ball.extras,
            ball.extraType,
            ball.isLegal,
            ball.isWicket,
            ball.wicketType,
            ball.batter,
            ball.nonStriker,
            ball.bowler,
            JSON.stringify(transition.nextScorecard),
            initialCommentary,
          ]
        );

        await tx.query(
          `UPDATE matches
           SET last_seq = $2, cycle = $3, status = $4, scorecard = $5, updated_at = NOW()
           WHERE id = $1`,
          [matchId, nextSeq, cycle, transition.nextScorecard.status, JSON.stringify(transition.nextScorecard)]
        );

        txResult = {
          matchId,
          cycle,
          transition,
          ballPayload: {
            type: 'ball',
            matchId,
            seq: nextSeq,
            cycle,
            innings: ball.innings,
            over: ball.over,
            ballInOver: ball.ballInOver,
            runs: ball.runs,
            extras: ball.extras,
            extraType: ball.extraType,
            isLegal: ball.isLegal,
            isWicket: ball.isWicket,
            wicketType: ball.wicketType,
            batter: ball.batter,
            nonStriker: ball.nonStriker,
            bowler: ball.bowler,
            scorecard: transition.nextScorecard,
            winProbability,
            commentary: initialCommentary,
            timestamp,
          },
        };
      });

      if (txResult) {
        if (txResult.transition.matchEnded) {
          recordCompletedMatchCycle(txResult.transition.nextScorecard);
        }
        if (this.hooks.onBallCommitted) {
          await this.hooks.onBallCommitted(txResult.ballPayload);
        }
        if (
          (txResult.transition.overCompleted || txResult.transition.inningsEnded) &&
          this.hooks.onOverCompleted
        ) {
          await this.hooks.onOverCompleted({
            matchId,
            innings: txResult.ballPayload.innings,
            over: txResult.transition.completedOverNum,
            runsInOver: txResult.transition.completedOverRuns,
          });
        }
        if (txResult.transition.inningsEnded && this.hooks.onInningsEnded) {
          await this.hooks.onInningsEnded({
            matchId,
            cycle: txResult.cycle,
            innings: txResult.transition.completedInningsNum,
          });
        }
      }

      return txResult?.ballPayload || null;
    } finally {
      this.inFlight = false;
    }
  }

  async simulateAction(matchId = 'demo', action = 'next_ball') {
    const db = getDb();
    if (action === 'pause') {
      this.paused = true;
      return { paused: true };
    }
    if (action === 'resume') {
      this.paused = false;
      return { paused: false };
    }
    if (action === 'reset') {
      await db.transaction(async (tx) => {
        const res = await tx.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
        if (res.rows.length === 0) throw new Error(`Match ${matchId} not found`);
        const match = res.rows[0];
        const nextCycle = match.cycle + 1;
        const fresh = createInitialScorecard(match.max_overs, DEFAULT_TEAMS.teamA, DEFAULT_TEAMS.teamB);
        await tx.query('DELETE FROM predictions WHERE match_id = $1', [matchId]);
        await tx.query(
          `UPDATE matches SET cycle = $2, status = 'live', scorecard = $3, updated_at = NOW() WHERE id = $1`,
          [matchId, nextCycle, JSON.stringify(fresh)]
        );
      });
      return { reset: true };
    }
    if (action === 'wicket') {
      return this.stepMatch(matchId, { runs: 0, extraType: null, isWicket: true, wicketType: 'bowled' });
    }
    if (action === 'six') {
      return this.stepMatch(matchId, { runs: 6, extraType: null, isWicket: false });
    }
    if (action === 'complete_over') {
      const res = await db.query('SELECT scorecard FROM matches WHERE id = $1', [matchId]);
      const sc = res.rows[0]?.scorecard;
      const parsed = typeof sc === 'string' ? JSON.parse(sc) : sc;
      const inn = parsed.currentInnings === 1 ? parsed.innings1 : parsed.innings2;
      const remaining = 6 - (inn.legalBalls % 6);
      let lastBall = null;
      for (let i = 0; i < remaining; i++) {
        lastBall = await this.stepMatch(matchId, { runs: 1, extraType: null, isWicket: false });
      }
      return lastBall;
    }
    if (action === 'end_innings') {
      const res = await db.query('SELECT scorecard, max_overs FROM matches WHERE id = $1', [matchId]);
      const row = res.rows[0];
      const sc = typeof row.scorecard === 'string' ? JSON.parse(row.scorecard) : row.scorecard;
      const inn = sc.currentInnings === 1 ? sc.innings1 : sc.innings2;
      const maxBalls = row.max_overs * 6;
      const remaining = Math.max(1, maxBalls - inn.legalBalls);
      let lastBall = null;
      for (let i = 0; i < remaining; i++) {
        lastBall = await this.stepMatch(matchId, { runs: 1, extraType: null, isWicket: false });
      }
      return lastBall;
    }

    return this.stepMatch(matchId, null);
  }

  start(intervalMs = 3000) {
    if (this.timer) return;
    if (process.env.RUN_SIMULATOR === 'false' || process.env.ENABLE_SIMULATOR === 'false') return;

    this.timer = setInterval(async () => {
      if (this.paused) return;
      try {
        const locked = await acquireSimulatorLock('demo', Math.max(1000, intervalMs - 500));
        if (!locked) return;
        await this.stepMatch('demo');
      } catch (err) {
        console.error('[Simulator] Error emitting ball:', err);
      }
    }, intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const simulator = new MatchSimulator();
