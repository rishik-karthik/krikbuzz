import { getDb } from '../db/index.js';
import { computeMatchFacts } from './facts.js';

const LLM_TIMEOUT_MS = 4500;
const IDLE_WINDOW_MS = 120_000;
const lastMatchActivity = new Map();

export function recordMatchActivity(matchId = 'demo') {
  lastMatchActivity.set(matchId, Date.now());
}

export function isMatchRecentlyActive(matchId = 'demo', windowMs = IDLE_WINDOW_MS) {
  const ts = lastMatchActivity.get(matchId);
  return typeof ts === 'number' && Date.now() - ts <= windowMs;
}

export async function callLLM(systemPrompt, userPrompt, timeoutMs = LLM_TIMEOUT_MS) {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const openrouterKey = process.env.OPENROUTER_API_KEY;

  if (!geminiKey && !groqKey && !openrouterKey) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (groqKey) {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          temperature: 0.2,
          max_tokens: 220,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        return data.choices?.[0]?.message?.content?.trim() || null;
      }
    }

    if (openrouterKey) {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openrouterKey}`,
        },
        body: JSON.stringify({
          model: 'meta-llama/llama-3.1-8b-instruct:free',
          temperature: 0.2,
          max_tokens: 220,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        return data.choices?.[0]?.message?.content?.trim() || null;
      }
    }

    if (geminiKey) {
      const model = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 220 },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function deterministicBallCommentary(ball) {
  const inn = ball.scorecard?.currentInnings === 2 ? ball.scorecard.innings2 : ball.scorecard?.innings1;
  const scoreTag = inn ? `(${inn.battingTeam} ${inn.totalRuns}/${inn.wickets})` : '';

  if (ball.isWicket) {
    return `BIG WICKET! ${ball.bowler} dismisses ${ball.batter} (${ball.wicketType || 'caught'}) ${scoreTag}.`;
  }
  if (ball.extraType === 'wide') {
    return `Wide called against ${ball.bowler}, ${ball.extras} extra added ${scoreTag}.`;
  }
  if (ball.extraType === 'no_ball') {
    return `No ball from ${ball.bowler}! ${ball.runs} off the bat plus penalty ${scoreTag}.`;
  }
  if (ball.runs === 6) {
    return `INTO THE CROWD! ${ball.batter} deposits ${ball.bowler} for a towering six ${scoreTag}!`;
  }
  if (ball.runs === 4) {
    return `CRACKING FOUR! ${ball.batter} threads the gap off ${ball.bowler} ${scoreTag}.`;
  }
  if (ball.runs === 0) {
    return `Tight line from ${ball.bowler}, ${ball.batter} defends cleanly ${scoreTag}.`;
  }
  return `Smart rotation: ${ball.batter} works ${ball.bowler} for ${ball.runs} run${ball.runs > 1 ? 's' : ''} ${scoreTag}.`;
}

export function generateBallCommentaryAsync(ballPayload, publishFn, getActiveClientCountFn = null) {
  setImmediate(async () => {
    try {
      const hasWsClients = getActiveClientCountFn ? getActiveClientCountFn(ballPayload.matchId) > 0 : false;
      const recentlyActive = isMatchRecentlyActive(ballPayload.matchId);

      let commentary = null;
      if (hasWsClients || recentlyActive) {
        const systemPrompt =
          'You are a live cricket TV commentator. Write ONE punchy sentence (max 22 words) describing ONLY this ball. Do not invent any player stats or facts not in the JSON.';
        const userPrompt = JSON.stringify({
          over: ballPayload.over,
          ballInOver: ballPayload.ballInOver,
          batter: ballPayload.batter,
          bowler: ballPayload.bowler,
          runs: ballPayload.runs,
          extras: ballPayload.extras,
          extraType: ballPayload.extraType,
          isWicket: ballPayload.isWicket,
          wicketType: ballPayload.wicketType,
        });
        commentary = await callLLM(systemPrompt, userPrompt);
      }

      if (!commentary) {
        commentary = deterministicBallCommentary(ballPayload);
      }

      const db = getDb();
      await db.query(
        'UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3',
        [commentary, ballPayload.matchId, ballPayload.seq]
      );

      if (publishFn) {
        await publishFn(ballPayload.matchId, {
          type: 'commentary',
          matchId: ballPayload.matchId,
          seq: ballPayload.seq,
          commentary,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error('[AI] Async commentary error:', err.message);
    }
  });
}

export function generateInningsSummaryAsync({ matchId, cycle, innings }, publishFn) {
  setImmediate(async () => {
    try {
      const facts = await computeMatchFacts(matchId);
      if (!facts) return;
      const innFacts = innings === 2 ? facts.innings2 : facts.innings1;
      if (!innFacts) return;

      const highlights = [
        `${innFacts.battingTeam} finished on ${innFacts.totalRuns}/${innFacts.wickets} in ${innFacts.overs} overs (RR ${innFacts.runRate}).`,
        innFacts.topScorer
          ? `Top scorer: ${innFacts.topScorer.name} with ${innFacts.topScorer.runs} off ${innFacts.topScorer.balls} balls (SR ${innFacts.topScorer.strikeRate}).`
          : `Extras contributed ${innFacts.extras.total} runs to the total.`,
        innFacts.topBowler
          ? `Pick of the bowlers: ${innFacts.topBowler.name} with ${innFacts.topBowler.wickets}/${innFacts.topBowler.runsConceded} in ${innFacts.topBowler.overs} overs.`
          : `Bowling unit conceded ${innFacts.extras.total} extras across the innings.`,
      ];

      let summary = highlights.join(' ');
      const aiSummary = await callLLM(
        'Summarize this cricket innings in 2 concise sentences using ONLY the provided MatchFacts JSON. Do not invent any numbers.',
        JSON.stringify(innFacts)
      );
      if (aiSummary) summary = aiSummary;

      const db = getDb();
      await db.query(
        `INSERT INTO innings_summaries (match_id, cycle, innings, summary, highlights)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (match_id, cycle, innings) DO UPDATE
           SET summary = EXCLUDED.summary, highlights = EXCLUDED.highlights`,
        [matchId, cycle, innings, summary, JSON.stringify(highlights)]
      );

      if (publishFn) {
        await publishFn(matchId, {
          type: 'innings_summary',
          matchId,
          cycle,
          innings,
          summary,
          highlights,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error('[AI] Innings summary error:', err.message);
    }
  });
}
