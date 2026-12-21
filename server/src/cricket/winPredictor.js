import { applyBall } from './engine.js';
import { getRemainingResourceFraction, getCachedCalibrationStats } from './historicalData.js';

/**
 * Pure, sub-millisecond, deterministic Win Probability engine.
 * Normalizes by maxOvers so both 5-over demo matches and 20-over T20s produce smooth curves.
 */
export function computeWinProbability(
  scorecard,
  historyStats = getCachedCalibrationStats(),
  recentBalls = [],
  prevBattingWinPct = null,
  includeWhatIf = true
) {
  if (!scorecard || !scorecard.innings1) {
    return {
      battingTeamWinPct: 50,
      bowlingTeamWinPct: 50,
      projectedScore: 0,
      parScore: 0,
      deltaFromPrevBall: 0,
      keyFactors: ['Match starting'],
      whatIf: { dot: 50, four: 50, six: 50, wicket: 50 },
      calibrationSampleSize: Number(historyStats?.sampleSize || 25),
    };
  }

  const maxOvers = Math.max(1, Number(scorecard.maxOvers || 5));
  const totalLegalBalls = maxOvers * 6;
  const parRpo = Number(historyStats?.avgFirstInningsParRpo || 8.85);
  const parTotal = parRpo * maxOvers;
  const calibrationSampleSize = Number(historyStats?.sampleSize || 25);

  const isSecondInnings = scorecard.currentInnings === 2 && Boolean(scorecard.innings2);
  const inn = isSecondInnings ? scorecard.innings2 : scorecard.innings1;

  const legalBalls = Number(inn.legalBalls || 0);
  const totalRuns = Number(inn.totalRuns || 0);
  const wickets = Number(inn.wickets || 0);

  const oversRemainingFraction = Math.max(0, (totalLegalBalls - legalBalls) / totalLegalBalls);
  const resourceRemaining = getRemainingResourceFraction(oversRemainingFraction, wickets);
  const resourceUsed = Math.max(0, 1 - resourceRemaining);

  const parScore = Math.round((isSecondInnings && inn.target ? Number(inn.target) - 1 : parTotal) * resourceUsed);
  const projectedScore = Math.round(totalRuns + parTotal * resourceRemaining);

  const last6 = (recentBalls && recentBalls.length > 0 ? recentBalls : inn.recentBalls || []).slice(-6);
  const last6Runs = last6.reduce((s, b) => s + Number(b.runs || 0) + Number(b.extras || 0), 0);
  const last6Wickets = last6.filter((b) => Boolean(b.isWicket)).length;

  let battingTeamWinPct = 50;
  const keyFactors = [];

  if (scorecard.status === 'completed') {
    const target = Number(inn.target || 0);
    if (totalRuns >= target) {
      battingTeamWinPct = 100;
      keyFactors.push(`${inn.battingTeam} chased target ${target}`);
    } else if (totalRuns === target - 1) {
      battingTeamWinPct = 50;
      keyFactors.push('Match tied on exact target');
    } else {
      battingTeamWinPct = 0;
      keyFactors.push(`${inn.bowlingTeam} defended ${target - 1}`);
    }
  } else if (!isSecondInnings) {
    // 1st innings: compare projected score vs historical parTotal + recent momentum
    const projDiff = projectedScore - parTotal;
    const momentumAdj = (last6Runs - parRpo) * 0.025 - last6Wickets * 0.14;
    const raw = 50 + 50 * Math.tanh(projDiff / Math.max(10, parTotal * 0.30) + momentumAdj);
    battingTeamWinPct = Math.max(5, Math.min(95, Math.round(raw)));

    keyFactors.push(`Projected ${projectedScore} vs par ${Math.round(parTotal)}`);
    keyFactors.push(`${10 - wickets} wickets in hand`);
    if (last6.length > 0) {
      keyFactors.push(`Last ${last6.length} balls: ${last6Runs} runs`);
    }
  } else {
    // 2nd innings chase
    const target = Number(inn.target || 1);
    const runsNeeded = target - totalRuns;
    const ballsRemaining = Math.max(0, totalLegalBalls - legalBalls);

    if (runsNeeded <= 0) {
      battingTeamWinPct = 100;
      keyFactors.push('Target achieved');
    } else if (ballsRemaining <= 0 || wickets >= 10) {
      battingTeamWinPct = 0;
      keyFactors.push(wickets >= 10 ? 'All out before target' : 'No balls remaining');
    } else {
      const rrr = (runsNeeded * 6) / ballsRemaining;
      const wicketsInHand = 10 - wickets;
      const expectedRemainingRuns = parTotal * resourceRemaining * (0.95 + 0.015 * wicketsInHand);
      const surplus = expectedRemainingRuns - runsNeeded;
      const scale = Math.max(8, parTotal * 0.25);
      const raw = 100 / (1 + Math.exp(-surplus / scale));
      battingTeamWinPct = Math.max(1, Math.min(99, Math.round(raw)));

      const rrrGap = rrr - parRpo;
      keyFactors.push(
        `RRR ${rrr.toFixed(2)} (${rrrGap >= 0 ? '+' : ''}${rrrGap.toFixed(1)} vs par)`
      );
      keyFactors.push(`${wicketsInHand} wickets in hand, need ${runsNeeded} off ${ballsRemaining}b`);
      if (last6.length > 0) {
        keyFactors.push(`Last ${last6.length} balls: ${last6Runs} runs`);
      }
    }
  }

  const bowlingTeamWinPct = 100 - battingTeamWinPct;
  const deltaFromPrevBall =
    prevBattingWinPct !== null && prevBattingWinPct !== undefined
      ? Number(battingTeamWinPct - Number(prevBattingWinPct))
      : 0;

  let whatIf = null;
  if (includeWhatIf) {
    if (scorecard.status === 'completed') {
      whatIf = {
        dot: battingTeamWinPct,
        four: battingTeamWinPct,
        six: battingTeamWinPct,
        wicket: battingTeamWinPct,
      };
    } else {
      const simScenario = (ev) => {
        try {
          const t = applyBall(scorecard, ev);
          // If 1st innings just ended on this simulated ball, flip perspective back to 1st innings batting team
          // so whatIf always compares the current batting team's win %
          const nextSc = t.nextScorecard;
          const res = computeWinProbability(nextSc, historyStats, recentBalls, battingTeamWinPct, false);
          if (!isSecondInnings && t.inningsEnded && nextSc.currentInnings === 2) {
            return Number(100 - res.battingTeamWinPct);
          }
          return Number(res.battingTeamWinPct);
        } catch {
          return battingTeamWinPct;
        }
      };

      whatIf = {
        dot: simScenario({ runs: 0, isWicket: false }),
        four: simScenario({ runs: 4, isWicket: false }),
        six: simScenario({ runs: 6, isWicket: false }),
        wicket: simScenario({ runs: 0, isWicket: true, wicketType: 'caught' }),
      };
    }
  }

  return {
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    battingTeamWinPct: Number(battingTeamWinPct),
    bowlingTeamWinPct: Number(bowlingTeamWinPct),
    projectedScore: Number(projectedScore),
    parScore: Number(parScore),
    deltaFromPrevBall: Number(deltaFromPrevBall),
    keyFactors: keyFactors.slice(0, 3),
    whatIf,
    calibrationSampleSize,
  };
}
