import { Router } from 'express';
import webpush from 'web-push';
import { query } from '../lib/db.js';
import { authorize, AuthenticatedUser } from '../middleware/auth.js';
import { getVapidConfig } from '../config/env.js';

const router = Router();
let vapidConfigured = false;

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  const cfg = getVapidConfig();
  if (!cfg) return false;
  webpush.setVapidDetails(cfg.email, cfg.publicKey, cfg.privateKey);
  vapidConfigured = true;
  return true;
}

router.get('/vapid-public-key', (_req, res) => {
  const cfg = getVapidConfig();
  if (!cfg) {
    return res.status(503).json({ message: 'Web Push VAPID keys are not configured.' });
  }
  res.json({ publicKey: cfg.publicKey });
});

router.post('/subscribe', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const { subscription } = req.body || {};
  if (!subscription?.endpoint) {
    return res.status(400).json({ message: 'Invalid subscription object.' });
  }

  try {
    await query(
      `INSERT INTO push_subscriptions (username, endpoint, subscription_json)
       VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET subscription_json = $3, username = $1`,
      [authUser.username, subscription.endpoint, JSON.stringify(subscription)]
    );
    res.json({ success: true, message: 'Push subscription registered.' });
  } catch (err) {
    console.error('Push subscribe error:', err);
    res.status(500).json({ message: 'Failed to register push subscription.' });
  }
});

router.delete('/unsubscribe', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const { endpoint } = req.body || {};
  if (!endpoint) return res.status(400).json({ message: 'Endpoint required.' });

  try {
    await query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND username = $2', [
      endpoint,
      authUser.username,
    ]);
    res.json({ success: true });
  } catch (err) {
    console.error('Push unsubscribe error:', err);
    res.status(500).json({ message: 'Failed to remove push subscription.' });
  }
});

router.post('/send', authorize(['owner']), async (req, res) => {
  if (!ensureVapidConfigured()) {
    return res.status(503).json({ message: 'Web Push VAPID keys are not configured.' });
  }

  const { title, body, url, username } = req.body || {};
  if (!title) return res.status(400).json({ message: 'title is required.' });

  const payload = JSON.stringify({ title, body: body || '', url: url || '/dashboard' });

  try {
    const q = username
      ? await query('SELECT subscription_json FROM push_subscriptions WHERE username = $1', [username])
      : await query('SELECT subscription_json FROM push_subscriptions');
    const subs = q.rows.map((r) => JSON.parse(r.subscription_json));

    let sent = 0;
    let failed = 0;
    await Promise.all(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(sub, payload);
          sent++;
        } catch (err: any) {
          failed++;
          if (err?.statusCode === 410 || err?.statusCode === 404) {
            await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]).catch(() => {});
          }
        }
      })
    );

    res.json({ success: true, sent, failed });
  } catch (err) {
    console.error('Push send error:', err);
    res.status(500).json({ message: 'Failed to dispatch push notifications.' });
  }
});

export const sendPushToAll = async (title: string, body: string, url = '/dashboard') => {
  if (!ensureVapidConfigured()) return;
  const payload = JSON.stringify({ title, body, url });
  try {
    const q = await query('SELECT subscription_json FROM push_subscriptions');
    const subs = q.rows.map((r) => JSON.parse(r.subscription_json));
    await Promise.allSettled(subs.map((sub) => webpush.sendNotification(sub, payload)));
  } catch {
    // Non-fatal
  }
};

export const sendPushToUser = async (username: string, title: string, body: string, url = '/dashboard') => {
  if (!ensureVapidConfigured()) return;
  const payload = JSON.stringify({ title, body, url });
  try {
    const q = await query('SELECT subscription_json FROM push_subscriptions WHERE username = $1', [username]);
    const subs = q.rows.map((r) => JSON.parse(r.subscription_json));
    await Promise.allSettled(subs.map((sub) => webpush.sendNotification(sub, payload)));
  } catch {
    // Non-fatal
  }
};

export default router;
