export const DEFAULT_TEAMS = {
  teamA: {
    code: 'MM',
    name: 'Mumbai Mavericks',
    players: [
      'R. Sharma', 'I. Kishan', 'S. Yadav', 'T. Varma', 'H. Pandya',
      'T. David', 'N. Wadhera', 'P. Chawla', 'J. Bumrah', 'G. Coetzee', 'A. Madhwal'
    ],
    bowlers: ['J. Bumrah', 'G. Coetzee', 'H. Pandya', 'P. Chawla', 'A. Madhwal'],
  },
  teamB: {
    code: 'BB',
    name: 'Bengaluru Blazers',
    players: [
      'V. Kohli', 'F. du Plessis', 'R. Patidar', 'G. Maxwell', 'C. Green',
      'D. Karthik', 'M. Lomror', 'K. Sharma', 'M. Siraj', 'Y. Dayal', 'L. Ferguson'
    ],
    bowlers: ['M. Siraj', 'L. Ferguson', 'Y. Dayal', 'G. Maxwell', 'C. Green'],
  },
};

export function formatOvers(legalBalls) {
  const completedOvers = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completedOvers}.${balls}`;
}

export function calcRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return '0.00';
  return ((totalRuns * 6) / legalBalls).toFixed(2);
}

function createInningsState(battingTeam, bowlingTeam, inningsNumber, target = null) {
  const batters = {};
  for (const name of battingTeam.players) {
    batters[name] = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, wicketType: null };
  }
  const bowlers = {};
  for (const name of bowlingTeam.bowlers) {
    bowlers[name] = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: '0.00' };
  }
  return {
    innings: inningsNumber,
    battingTeam: battingTeam.code,
    battingTeamName: battingTeam.name,
    bowlingTeam: bowlingTeam.code,
    bowlingTeamName: bowlingTeam.name,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: '0.00',
    target,
    requiredRunRate: target ? '0.00' : null,
    extras: { total: 0, wide: 0, no_ball: 0, bye: 0, leg_bye: 0 },
    striker: battingTeam.players[0],
    nonStriker: battingTeam.players[1],
    nextBatterIndex: 2,
    bowler: bowlingTeam.bowlers[0],
    bowlerIndex: 0,
    batters,
    bowlers,
    overRuns: {},
    recentBalls: [],
    completed: false,
  };
}

export function createInitialScorecard(maxOvers = 5, teamA = DEFAULT_TEAMS.teamA, teamB = DEFAULT_TEAMS.teamB) {
  return {
    maxOvers,
    currentInnings: 1,
    status: 'live',
    result: null,
    innings1: createInningsState(teamA, teamB, 1, null),
    innings2: null,
  };
}

/**
 * Pure state transition for a single cricket delivery.
 * Returns { nextScorecard, ballRecord, overCompleted, completedOverNum, completedOverRuns, inningsEnded, matchEnded }.
 */
export function applyBall(prevScorecard, event, teams = DEFAULT_TEAMS) {
  const scorecard = structuredClone(prevScorecard);
  const innKey = scorecard.currentInnings === 1 ? 'innings1' : 'innings2';
  const inn = scorecard[innKey];

  if (!inn || inn.completed || scorecard.status === 'completed') {
    throw new Error('Current innings is already completed');
  }

  const extraType = event.extraType || null; // null | 'wide' | 'no_ball' | 'bye' | 'leg_bye'
  const rawRuns = Math.max(0, Number(event.runs || 0));
  const isWicket = Boolean(event.isWicket);
  const wicketType = isWicket ? (event.wicketType || 'caught') : null;

  const currentOverNum = Math.floor(inn.legalBalls / 6) + 1;
  let isLegal = true;
  let totalAdded = 0;
  let extrasAdded = 0;
  let batterRuns = 0;
  let batterBall = 1;
  let bowlerRuns = 0;

  if (extraType === 'wide') {
    isLegal = false;
    extrasAdded = 1 + rawRuns;
    totalAdded = extrasAdded;
    bowlerRuns = extrasAdded;
    batterBall = 0;
    inn.extras.wide += extrasAdded;
  } else if (extraType === 'no_ball') {
    isLegal = false;
    extrasAdded = 1;
    batterRuns = rawRuns;
    totalAdded = 1 + rawRuns;
    bowlerRuns = 1 + rawRuns;
    batterBall = 1;
    inn.extras.no_ball += 1;
  } else if (extraType === 'bye') {
    isLegal = true;
    extrasAdded = rawRuns;
    totalAdded = rawRuns;
    bowlerRuns = 0;
    batterBall = 1;
    inn.extras.bye += extrasAdded;
  } else if (extraType === 'leg_bye') {
    isLegal = true;
    extrasAdded = rawRuns;
    totalAdded = rawRuns;
    bowlerRuns = 0;
    batterBall = 1;
    inn.extras.leg_bye += extrasAdded;
  } else {
    isLegal = true;
    batterRuns = rawRuns;
    totalAdded = rawRuns;
    bowlerRuns = rawRuns;
    batterBall = 1;
  }

  inn.extras.total += extrasAdded;
  inn.totalRuns += totalAdded;

  if (isLegal) {
    inn.legalBalls += 1;
  }

  const ballInOver = isLegal ? ((inn.legalBalls - 1) % 6) + 1 : (inn.legalBalls % 6) + 1;
  inn.overs = formatOvers(inn.legalBalls);
  inn.runRate = calcRunRate(inn.totalRuns, inn.legalBalls);

  if (inn.target !== null) {
    const remainingBalls = Math.max(0, scorecard.maxOvers * 6 - inn.legalBalls);
    const needed = Math.max(0, inn.target - inn.totalRuns);
    inn.requiredRunRate = remainingBalls > 0 ? ((needed * 6) / remainingBalls).toFixed(2) : '0.00';
  }

  const strikerName = inn.striker;
  const nonStrikerName = inn.nonStriker;
  const bowlerName = inn.bowler;

  const batterStat = inn.batters[strikerName];
  if (batterStat) {
    batterStat.runs += batterRuns;
    batterStat.balls += batterBall;
    if (batterRuns === 4) batterStat.fours += 1;
    if (batterRuns === 6) batterStat.sixes += 1;
  }

  const bowlerStat = inn.bowlers[bowlerName];
  if (bowlerStat) {
    if (isLegal) bowlerStat.legalBalls += 1;
    bowlerStat.runs += bowlerRuns;
    if (isWicket && wicketType !== 'run_out') {
      bowlerStat.wickets += 1;
    }
    bowlerStat.overs = formatOvers(bowlerStat.legalBalls);
    bowlerStat.economy = calcRunRate(bowlerStat.runs, bowlerStat.legalBalls);
  }

  // Track over runs
  const overKey = String(currentOverNum);
  inn.overRuns[overKey] = (inn.overRuns[overKey] || 0) + totalAdded;

  // Short ticker label
  let label = String(batterRuns);
  if (isWicket) label = 'W';
  else if (extraType === 'wide') label = rawRuns > 0 ? `${1 + rawRuns}Wd` : 'Wd';
  else if (extraType === 'no_ball') label = rawRuns > 0 ? `${1 + rawRuns}Nb` : 'Nb';
  else if (extraType === 'bye') label = `${rawRuns}B`;
  else if (extraType === 'leg_bye') label = `${rawRuns}Lb`;

  inn.recentBalls = [...inn.recentBalls.slice(-11), { label, over: inn.overs, isWicket, runs: totalAdded }];

  // Handle wicket
  const battingRoster = inn.battingTeam === teams.teamA.code ? teams.teamA.players : teams.teamB.players;
  if (isWicket) {
    inn.wickets += 1;
    if (batterStat) {
      batterStat.out = true;
      batterStat.wicketType = wicketType;
    }
    if (inn.wickets < 10 && inn.nextBatterIndex < battingRoster.length) {
      inn.striker = battingRoster[inn.nextBatterIndex];
      inn.nextBatterIndex += 1;
    }
  } else if (rawRuns % 2 === 1) {
    // Rotate strike on odd runs
    const tmp = inn.striker;
    inn.striker = inn.nonStriker;
    inn.nonStriker = tmp;
  }

  const overCompleted = isLegal && inn.legalBalls > 0 && inn.legalBalls % 6 === 0;
  const maxLegalBalls = scorecard.maxOvers * 6;
  const targetChased = inn.target !== null && inn.totalRuns >= inn.target;
  const inningsEnded = inn.wickets >= 10 || inn.legalBalls >= maxLegalBalls || targetChased;

  if (overCompleted && !inningsEnded) {
    const tmp = inn.striker;
    inn.striker = inn.nonStriker;
    inn.nonStriker = tmp;
    const bowlingRoster = inn.bowlingTeam === teams.teamA.code ? teams.teamA.bowlers : teams.teamB.bowlers;
    inn.bowlerIndex = (inn.bowlerIndex + 1) % bowlingRoster.length;
    inn.bowler = bowlingRoster[inn.bowlerIndex];
  }

  let matchEnded = false;
  if (inningsEnded) {
    inn.completed = true;
    if (scorecard.currentInnings === 1) {
      scorecard.currentInnings = 2;
      scorecard.innings2 = createInningsState(teams.teamB, teams.teamA, 2, inn.totalRuns + 1);
    } else {
      matchEnded = true;
      scorecard.status = 'completed';
      if (inn.totalRuns >= inn.target) {
        scorecard.result = `${inn.battingTeamName} won by ${10 - inn.wickets} wickets`;
      } else if (inn.totalRuns === inn.target - 1) {
        scorecard.result = 'Match Tied';
      } else {
        scorecard.result = `${inn.bowlingTeamName} won by ${inn.target - 1 - inn.totalRuns} runs`;
      }
    }
  }

  const ballRecord = {
    innings: inn.innings,
    over: currentOverNum,
    ballInOver,
    runs: batterRuns,
    extras: extrasAdded,
    extraType,
    isLegal,
    isWicket,
    wicketType,
    batter: strikerName,
    nonStriker: nonStrikerName,
    bowler: bowlerName,
    scorecard,
  };

  return {
    nextScorecard: scorecard,
    ballRecord,
    overCompleted,
    completedOverNum: overCompleted || inningsEnded ? currentOverNum : null,
    completedOverRuns: overCompleted || inningsEnded ? inn.overRuns[overKey] : null,
    inningsEnded,
    completedInningsNum: inningsEnded ? inn.innings : null,
    matchEnded,
  };
}
