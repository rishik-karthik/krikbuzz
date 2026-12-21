import { getDb } from '../db/index.js';
import { formatOvers, calcRunRate } from '../cricket/engine.js';
import { getCachedCalibrationStats } from '../cricket/historicalData.js';
import { computeWinProbability } from '../cricket/winPredictor.js';

/**
 * Deterministically compute verified MatchFacts directly from PostgreSQL ball rows.
 * Zero LLM involvement; 100% grounded in persisted match & ball data.
 */
export async function computeMatchFacts(matchId = 'demo') {
  const db = getDb();
  const matchRes = await db.query('SELECT * FROM matches WHERE id = $1', [matchId]);
  if (matchRes.rows.length === 0) return null;

  const match = matchRes.rows[0];
  const scorecard = typeof match.scorecard === 'string' ? JSON.parse(match.scorecard) : match.scorecard;

  const ballsRes = await db.query(
    'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
    [matchId, match.cycle]
  );
  const balls = ballsRes.rows;

  const buildInningsFacts = (innNum, innState) => {
    const innBalls = balls.filter((b) => b.innings === innNum);
    const overTotals = {};
    const partnerships = [];
    let currentPartnershipRuns = 0;
    let currentPartnershipBalls = 0;

    const battersMap = {};
    const bowlersMap = {};
    let totalRuns = 0;
    let wickets = 0;
    let legalBalls = 0;
    const extras = { total: 0, wide: 0, no_ball: 0, bye: 0, leg_bye: 0 };

    for (const b of innBalls) {
      const bRuns = Number(b.runs);
      const bExtras = Number(b.extras);
      const totalBallRuns = bRuns + bExtras;
      totalRuns += totalBallRuns;
      extras.total += bExtras;
      if (b.extra_type && extras[b.extra_type] !== undefined) {
        extras[b.extra_type] += bExtras;
      }
      if (b.is_legal) legalBalls += 1;

      const overKey = String(Number(b.over_num));
      overTotals[overKey] = (overTotals[overKey] || 0) + totalBallRuns;

      // Batter stats
      if (!battersMap[b.batter]) {
        battersMap[b.batter] = {
          name: b.batter,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          strikeRate: '0.00',
          out: false,
          wicketType: null,
        };
      }
      const bat = battersMap[b.batter];
      bat.runs += bRuns;
      if (b.extra_type !== 'wide') bat.balls += 1;
      if (bRuns === 4) bat.fours += 1;
      if (bRuns === 6) bat.sixes += 1;
      bat.strikeRate = bat.balls > 0 ? ((bat.runs * 100) / bat.balls).toFixed(2) : '0.00';

      // Bowler stats
      if (!bowlersMap[b.bowler]) {
        bowlersMap[b.bowler] = {
          name: b.bowler,
          legalBalls: 0,
          overs: '0.0',
          runsConceded: 0,
          wickets: 0,
          economy: '0.00',
        };
      }
      const bowl = bowlersMap[b.bowler];
      if (b.is_legal) bowl.legalBalls += 1;
      if (b.extra_type !== 'bye' && b.extra_type !== 'leg_bye') {
        bowl.runsConceded += totalBallRuns;
      }
      if (b.is_wicket && b.wicket_type !== 'run_out') {
        bowl.wickets += 1;
      }
      bowl.overs = formatOvers(bowl.legalBalls);
      bowl.economy = calcRunRate(bowl.runsConceded, bowl.legalBalls);

      currentPartnershipRuns += totalBallRuns;
      if (b.is_legal) currentPartnershipBalls += 1;

      if (b.is_wicket) {
        wickets += 1;
        bat.out = true;
        bat.wicketType = b.wicket_type || 'out';
        partnerships.push({
          wicketNumber: wickets,
          runs: currentPartnershipRuns,
          balls: currentPartnershipBalls,
          batterOut: b.batter,
        });
        currentPartnershipRuns = 0;
        currentPartnershipBalls = 0;
      }
    }

    if (currentPartnershipRuns > 0 || currentPartnershipBalls > 0) {
      partnerships.push({
        wicketNumber: wickets + 1,
        runs: currentPartnershipRuns,
        balls: currentPartnershipBalls,
        unbroken: true,
      });
    }

    const batters = Object.values(battersMap).sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const bowlers = Object.values(bowlersMap).sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
    const topScorer = batters[0] || null;
    const lowestScorer = batters.length > 0 ? batters[batters.length - 1] : null;
    const topBowler = bowlers[0] || null;

    return {
      innings: innNum,
      battingTeam: innState?.battingTeamName || (innNum === 1 ? 'Team A' : 'Team B'),
      bowlingTeam: innState?.bowlingTeamName || (innNum === 1 ? 'Team B' : 'Team A'),
      totalRuns,
      wickets,
      overs: formatOvers(legalBalls),
      legalBalls,
      runRate: calcRunRate(totalRuns, legalBalls),
      target: innState?.target ?? null,
      extras,
      overTotals,
      batters,
      bowlers,
      partnerships,
      topScorer,
      lowestScorer,
      topBowler,
    };
  };

  const innings1 = buildInningsFacts(1, scorecard.innings1);
  const innings2 = scorecard.innings2 ? buildInningsFacts(2, scorecard.innings2) : null;
  const activeInnings = scorecard.currentInnings === 2 && innings2 ? innings2 : innings1;

  const last6Balls = balls.slice(-6).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    over: b.over_num,
    ballInOver: b.ball_in_over,
    batter: b.batter,
    bowler: b.bowler,
    runs: b.runs,
    extras: b.extras,
    extraType: b.extra_type,
    isWicket: b.is_wicket,
  }));

  return {
    matchId: match.id,
    title: match.title,
    cycle: Number(match.cycle),
    status: scorecard.status,
    result: scorecard.result,
    currentInnings: Number(scorecard.currentInnings),
    maxOvers: Number(match.max_overs),
    totalBallsRecorded: balls.length,
    activeInnings,
    innings1,
    innings2,
    last6Balls,
    winProbability: computeWinProbability(scorecard, getCachedCalibrationStats(), last6Balls, null, false),
  };
}
