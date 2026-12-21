import { Router } from 'express';
import webpush from 'web-push';
import { getDb } from '../db/index.js';

const router = Router();

let vapidKeys = null;
function ensureVapidKeys() {
  if (vapidKeys) return vapidKeys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapidKeys = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
  } else {
    vapidKeys = webpush.generateVAPIDKeys();
  }
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.live',
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );
  return vapidKeys;
}

export async function notifyWicketSubscribers(ballPayload) {
  if (!ballPayload?.isWicket) return;
  try {
    ensureVapidKeys();
    const db = getDb();
    const subs = await db.query('SELECT endpoint, keys FROM push_subscriptions');
    if (subs.rows.length === 0) return;

    const inn = ballPayload.scorecard?.currentInnings === 2
      ? ballPayload.scorecard.innings2
      : ballPayload.scorecard?.innings1;
    const payload = JSON.stringify({
      title: `WICKET! ${ballPayload.batter} OUT`,
      body: `${ballPayload.bowler} strikes! ${inn ? `${inn.battingTeam} ${inn.totalRuns}/${inn.wickets} (${inn.overs})` : ''}`,
      matchId: ballPayload.matchId,
      seq: ballPayload.seq,
    });

    await Promise.allSettled(
      subs.rows.map(async (row) => {
        const subscription = {
          endpoint: row.endpoint,
          keys: typeof row.keys === 'string' ? JSON.parse(row.keys) : row.keys,
        };
        try {
          await webpush.sendNotification(subscription, payload);
        } catch (err) {
          if (err.statusCode === 404 || err.statusCode === 410) {
            await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [row.endpoint]);
          }
        }
      })
    );
  } catch (err) {
    console.error('[Push] Notify error:', err.message);
  }
}

router.get('/vapid-public-key', (_req, res) => {
  const { publicKey } = ensureVapidKeys();
  res.status(200).json({ publicKey });
});

router.post('/subscribe', async (req, res) => {
  try {
    const { endpoint, keys } = req.body || {};
    if (!endpoint || !keys) {
      return res.status(400).json({ error: 'Valid push subscription required' });
    }
    const db = getDb();
    await db.query(
      `INSERT INTO push_subscriptions (endpoint, keys)
       VALUES ($1, $2)
       ON CONFLICT (endpoint) DO UPDATE SET keys = EXCLUDED.keys`,
      [endpoint, JSON.stringify(keys)]
    );
    res.status(201).json({ subscribed: true });
  } catch (err) {
    console.error('[Push] Subscribe error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
