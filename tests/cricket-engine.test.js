import { describe, it, expect } from 'vitest';
import {
  formatOvers,
  calcRunRate,
  createInitialScorecard,
  applyBall,
} from '../server/src/cricket/engine.js';

describe('Cricket Engine Unit Tests', () => {
  it('formats overs correctly (0.1 -> 0.5 -> 1.0, never 0.6)', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(7)).toBe('1.1');
    expect(formatOvers(12)).toBe('2.0');
  });

  it('computes run rate to 2 decimal places and 0.00 when 0 balls', () => {
    expect(calcRunRate(0, 0)).toBe('0.00');
    expect(calcRunRate(12, 6)).toBe('12.00');
    expect(calcRunRate(10, 8)).toBe('7.50');
  });

  it('handles wides and no-balls without incrementing legal ball count', () => {
    let sc = createInitialScorecard(5);
    // Wide + 1 run = 2 runs, 0 legal balls, 0 batter balls
    let res = applyBall(sc, { runs: 1, extraType: 'wide' });
    sc = res.nextScorecard;
    expect(sc.innings1.totalRuns).toBe(2);
    expect(sc.innings1.legalBalls).toBe(0);
    expect(sc.innings1.overs).toBe('0.0');
    expect(sc.innings1.batters[sc.innings1.striker].balls).toBe(0);

    // No-ball + 4 runs = 5 runs, 0 legal balls, 1 batter ball, 4 batter runs
    const striker = sc.innings1.striker;
    res = applyBall(sc, { runs: 4, extraType: 'no_ball' });
    sc = res.nextScorecard;
    expect(sc.innings1.totalRuns).toBe(7);
    expect(sc.innings1.legalBalls).toBe(0);
    expect(sc.innings1.batters[striker].runs).toBe(4);
    expect(sc.innings1.batters[striker].balls).toBe(1);
    expect(sc.innings1.bowlers[sc.innings1.bowler].runs).toBe(7);
  });

  it('handles byes and leg-byes as legal balls without charging bowler or batter', () => {
    let sc = createInitialScorecard(5);
    const striker = sc.innings1.striker;
    const bowler = sc.innings1.bowler;

    const res1 = applyBall(sc, { runs: 2, extraType: 'bye' });
    sc = res1.nextScorecard;
    expect(sc.innings1.totalRuns).toBe(2);
    expect(sc.innings1.legalBalls).toBe(1);
    expect(sc.innings1.overs).toBe('0.1');
    expect(sc.innings1.batters[striker].runs).toBe(0);
    expect(sc.innings1.batters[striker].balls).toBe(1);
    expect(sc.innings1.bowlers[bowler].runs).toBe(0);

    const res2 = applyBall(sc, { runs: 1, extraType: 'leg_bye' });
    sc = res2.nextScorecard;
    expect(sc.innings1.totalRuns).toBe(3);
    expect(sc.innings1.legalBalls).toBe(2);
    expect(sc.innings1.bowlers[bowler].runs).toBe(0);
  });

  it('rotates strike on odd runs and at over end, and transitions innings', () => {
    let sc = createInitialScorecard(1); // 1 over per innings
    const opener1 = sc.innings1.striker;
    const opener2 = sc.innings1.nonStriker;

    // 1 run -> strike swaps
    sc = applyBall(sc, { runs: 1 }).nextScorecard;
    expect(sc.innings1.striker).toBe(opener2);

    // 5 more legal balls (including a wicket) -> innings 1 ends, innings 2 starts
    sc = applyBall(sc, { runs: 0, isWicket: true, wicketType: 'bowled' }).nextScorecard;
    expect(sc.innings1.wickets).toBe(1);
    for (let i = 0; i < 4; i++) {
      const t = applyBall(sc, { runs: 2 });
      sc = t.nextScorecard;
      if (i === 3) {
        expect(t.overCompleted).toBe(true);
        expect(t.inningsEnded).toBe(true);
      }
    }
    expect(sc.currentInnings).toBe(2);
    expect(sc.innings2.target).toBe(sc.innings1.totalRuns + 1);
  });
});
