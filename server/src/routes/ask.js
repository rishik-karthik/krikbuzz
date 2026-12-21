import { Router } from 'express';
import { computeMatchFacts } from '../ai/facts.js';
import { callLLM } from '../ai/index.js';

const router = Router();

const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|forecast|wind)\b/i,
  /\b(stadium|capacity|crowd size|attendance|city|venue|pitch report)\b/i,
  /\b(toss|who won the toss)\b/i,
  /\b(career|odi|test match|world cup|ipl|trophy|records|history)\b/i,
  /\b(who will win|predict|prediction|odds|betting|chance of winning|future)\b/i,
  /\b(salary|net worth|age|birthday|wife|family|coach|owner)\b/i,
];

function answerDeterministically(question, facts) {
  const q = question.toLowerCase();

  if (/\b(favored|favourite|favorite|win probability|win percentage|projected score|who is winning)\b/i.test(q)) {
    const wp = facts.winProbability;
    if (wp) {
      return {
        refused: false,
        answer: `${wp.battingTeam} has a ${wp.battingTeamWinPct}% win probability vs ${wp.bowlingTeam} at ${wp.bowlingTeamWinPct}% (projected score ${wp.projectedScore}, calibrated on ${wp.calibrationSampleSize} matches). Key factors: ${wp.keyFactors.join('; ')}.`,
      };
    }
  }

  for (const pat of OUT_OF_SCOPE_PATTERNS) {
    const m = question.match(pat);
    if (m) {
      return {
        refused: true,
        answer: `I cannot answer about "${m[0]}" because it is not recorded in the live match data. I can only answer questions grounded in the current match scorecard, batter/bowler stats, run rates, overs, partnerships, and extras.`,
      };
    }
  }

  const inn = facts.activeInnings;
  if (!inn || facts.totalBallsRecorded === 0) {
    return {
      refused: false,
      answer: `${facts.title} is live, and no balls have been bowled yet in the current cycle.`,
    };
  }

  // Check specific batter or bowler mentioned by name
  const allBatters = [...(facts.innings1?.batters || []), ...(facts.innings2?.batters || [])];
  for (const b of allBatters) {
    const lastName = b.name.split(' ').pop().toLowerCase();
    if (q.includes(b.name.toLowerCase()) || (lastName.length > 3 && q.includes(lastName))) {
      return {
        refused: false,
        answer: `${b.name} has scored ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate})${b.out ? `, out (${b.wicketType})` : ' (not out)'}.`,
      };
    }
  }

  const allBowlers = [...(facts.innings1?.bowlers || []), ...(facts.innings2?.bowlers || [])];
  for (const bw of allBowlers) {
    const lastName = bw.name.split(' ').pop().toLowerCase();
    if (q.includes(bw.name.toLowerCase()) || (lastName.length > 3 && q.includes(lastName))) {
      return {
        refused: false,
        answer: `${bw.name} has bowled ${bw.overs} overs, conceding ${bw.runsConceded} runs and taking ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} (economy ${bw.economy}).`,
      };
    }
  }

  if (/\b(top scorer|highest scorer|most runs|leading scorer)\b/i.test(q)) {
    if (!inn.topScorer) return { refused: false, answer: 'No batter has scored yet in this innings.' };
    const t = inn.topScorer;
    return {
      refused: false,
      answer: `The top scorer in the current innings (${inn.battingTeam}) is ${t.name} with ${t.runs} runs off ${t.balls} balls (SR ${t.strikeRate}).`,
    };
  }

  if (/\b(most wickets|top bowler|best bowler|leading wicket)\b/i.test(q)) {
    if (!inn.topBowler) return { refused: false, answer: 'No bowling figures recorded yet in this innings.' };
    const b = inn.topBowler;
    return {
      refused: false,
      answer: `The leading bowler in the current innings is ${b.name} with ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} for ${b.runsConceded} runs in ${b.overs} overs (econ ${b.economy}).`,
    };
  }

  if (/\b(run rate|crr|economy)\b/i.test(q)) {
    return {
      refused: false,
      answer: `${inn.battingTeam}'s current run rate is ${inn.runRate} (${inn.totalRuns}/${inn.wickets} in ${inn.overs} overs).`,
    };
  }

  if (/\b(extras|wide|no ball|bye)\b/i.test(q)) {
    const e = inn.extras;
    return {
      refused: false,
      answer: `Extras in the current innings total ${e.total} (Wides: ${e.wide}, No-balls: ${e.no_ball}, Byes: ${e.bye}, Leg-byes: ${e.leg_bye}).`,
    };
  }

  if (/\b(last over|last 6|recent)\b/i.test(q)) {
    const summary = facts.last6Balls
      .map((b) => `${b.over}.${b.ballInOver}: ${b.isWicket ? 'W' : b.runs + b.extras}`)
      .join(', ');
    return {
      refused: false,
      answer: `Last ${facts.last6Balls.length} deliveries: ${summary}.`,
    };
  }

  if (/\b(score|scorecard|status|target|wickets|overs)\b/i.test(q)) {
    const targetNote = inn.target ? ` Target is ${inn.target}.` : '';
    return {
      refused: false,
      answer: `${inn.battingTeam} are ${inn.totalRuns}/${inn.wickets} in ${inn.overs} overs (CRR ${inn.runRate}).${targetNote}`,
    };
  }

  // Fallback for unrecognized or ungrounded questions
  return {
    refused: true,
    answer: `I can only answer questions directly supported by the live MatchFacts (current score: ${inn.battingTeam} ${inn.totalRuns}/${inn.wickets} in ${inn.overs} overs, batter/bowler stats, extras, and recent balls). That specific detail is not available in the match feed.`,
  };
}

router.post('/:id/ask', async (req, res) => {
  try {
    const { question } = req.body || {};
    if (!question || typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ error: 'Question is required' });
    }

    const facts = await computeMatchFacts(req.params.id);
    if (!facts) {
      return res.status(404).json({ error: 'Match not found' });
    }

    const deterministic = answerDeterministically(question.trim(), facts);
    if (deterministic.refused) {
      return res.status(200).json({ answer: deterministic.answer, grounded: true, refused: true });
    }

    const systemPrompt = [
      'You are Krikbuzz Match Assistant. Answer ONLY using the provided MatchFacts JSON.',
      'STRICT RULES:',
      '1. Never invent, estimate, or extrapolate any number, player, or event not explicitly in MatchFacts.',
      '2. If the question cannot be answered strictly from MatchFacts, refuse and explain what live data is available.',
      '3. Keep the answer concise (1-2 sentences).',
    ].join('\n');

    const llmAnswer = await callLLM(
      systemPrompt,
      `MatchFacts:\n${JSON.stringify(facts)}\n\nQuestion: ${question.trim()}`
    );

    return res.status(200).json({
      answer: llmAnswer || deterministic.answer,
      grounded: true,
      refused: false,
    });
  } catch (err) {
    console.error('[Ask] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
