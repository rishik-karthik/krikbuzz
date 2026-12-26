import { Router } from 'express';
import { getDb } from '../db/index.js';
import { requireAuth } from '../auth/index.js';
import { checkRateLimit } from '../redis/index.js';
import { publishMatchEvent } from '../ws/hub.js';
import { callLLM } from '../ai/index.js';

const router = Router();

const TOXIC_PATTERNS = [
  /\b(fuck|fucking|shit|bitch|asshole|bastard|dick|cunt|whore|slut)\b/i,
  /\b(nigger|nigga|faggot|retard|kike|chink|paki)\b/i,
  /\b(kill yourself|kys|i will kill you|die in hell|go die)\b/i,
  /\b(idiot|moron|stupid loser|trash human)\b/i,
];

async function moderateMessage(text) {
  for (const pattern of TOXIC_PATTERNS) {
    if (pattern.test(text)) {
      return { blocked: true, reason: 'Abusive, profane, or harassing language is not allowed.' };
    }
  }

  const aiVerdict = await callLLM(
    'You are a strict sports chat moderator. Reply ONLY "SAFE" or "BLOCK: <short reason>" if the message contains hate speech, slurs, harassment, threats, or severe toxicity.',
    text,
    1200
  );
  if (aiVerdict && aiVerdict.toUpperCase().startsWith('BLOCK')) {
    const reason = aiVerdict.replace(/^BLOCK\s*:?\s*/i, '').trim() || 'Violates community guidelines.';
    return { blocked: true, reason };
  }

  return { blocked: false };
}

router.get('/:id/chat', async (req, res) => {
  try {
    const db = getDb();
    const result = await db.query(
      `SELECT id, match_id, user_id, user_name, text, created_at
       FROM chat_messages
       WHERE match_id = $1
       ORDER BY id DESC
       LIMIT 50`,
      [req.params.id]
    );
    const messages = result.rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      text: r.text,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    }));
    res.status(200).json({ messages });
  } catch (err) {
    console.error('[Chat] Fetch error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/:id/chat', requireAuth, async (req, res) => {
  try {
    const matchId = req.params.id;
    const { text } = req.body || {};

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Message text is required' });
    }
    const cleanText = text.trim();
    if (cleanText.length > 500) {
      return res.status(400).json({ error: 'Message exceeds 500 character limit' });
    }

    const moderation = await moderateMessage(cleanText);
    if (moderation.blocked) {
      return res.status(422).json({
        error: 'Message blocked by moderation',
        reason: moderation.reason,
      });
    }

    // Sliding window rate limit: 5 messages per 10 seconds per user
    const rate = await checkRateLimit(`chat:${matchId}:${req.user.id}`, 5, 10_000);
    if (!rate.allowed) {
      return res.status(429).json({
        error: 'Rate limit exceeded: max 5 messages per 10 seconds',
        retryAfterMs: rate.retryAfterMs,
      });
    }

    const db = getDb();
    const insertRes = await db.query(
      `INSERT INTO chat_messages (match_id, user_id, user_name, text)
       VALUES ($1, $2, $3, $4)
       RETURNING id, match_id, user_id, user_name, text, created_at`,
      [matchId, req.user.id, req.user.name, cleanText]
    );
    const row = insertRes.rows[0];
    const message = {
      id: row.id,
      matchId: row.match_id,
      userId: row.user_id,
      userName: row.user_name,
      text: row.text,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    };

    await publishMatchEvent(matchId, {
      type: 'chat',
      matchId,
      message,
    });

    return res.status(201).json({ message });
  } catch (err) {
    console.error('[Chat] Post error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
