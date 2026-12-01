import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import passport from 'passport';
import rateLimit from 'express-rate-limit';
import { query } from '../lib/db.js';
import { logSecurityEvent } from '../lib/logger.js';
import { authorize, invalidateUserAuthCache, AuthenticatedUser } from '../middleware/auth.js';
import { getJwtSecret, getJwtExpiresIn, getClientUrl } from '../config/env.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: 'Too many authentication attempts, please try again after 15 minutes' },
  standardHeaders: true,
  legacyHeaders: false,
});

function signSessionToken(user: { id: number; email: string; role: string; token_version?: number }) {
  const secret = getJwtSecret();
  const expiresIn = getJwtExpiresIn() as jwt.SignOptions['expiresIn'];
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: String(user.role || '').toLowerCase() === 'owner' ? 'owner' : 'member',
      tv: Number(user.token_version || 1),
      jti: crypto.randomUUID(),
    },
    secret,
    { algorithm: 'HS256', expiresIn }
  );
}

router.post('/login', authLimiter, async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const passkey = typeof req.body?.passkey === 'string' ? req.body.passkey : '';

  if (!email || !passkey) {
    return res.status(400).json({ error: 'Email and passkey are required' });
  }

  try {
    const result = await query(
      'SELECT id, email, username, passkey, role, must_change_password, COALESCE(token_version, 1) AS token_version FROM users WHERE LOWER(email) = $1',
      [email]
    );

    if (result.rows.length === 0) {
      await logSecurityEvent('Failed Login Attempt', 'High', `IP: ${req.ip || 'Unknown'}`, email || 'anonymous');
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = result.rows[0];
    const isMatch = await bcrypt.compare(passkey, user.passkey);
    if (!isMatch) {
      await logSecurityEvent('Failed Login Attempt', 'High', `IP: ${req.ip || 'Unknown'}`, user.username);
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = signSessionToken(user);
    await logSecurityEvent('Successful Authentication', 'Low', `IP: ${req.ip || 'Unknown'}`, user.username);

    res.json({
      message: 'Authentication successful',
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: String(user.role || '').toLowerCase() === 'owner' ? 'owner' : 'member',
        mustChangePassword: Boolean(user.must_change_password),
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/logout', authorize(['owner', 'member']), async (req: Request, res: Response) => {
  const authUser = (req as any).user as AuthenticatedUser;
  try {
    await query('UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = $1', [authUser.id]);
    invalidateUserAuthCache(authUser.id);
    await logSecurityEvent('Session Revoked on Logout', 'Low', `IP: ${req.ip || 'Unknown'}`, authUser.username);
    res.json({ success: true, message: 'Session terminated.' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Rate-limited existence check without disclosing role or username PII
router.post('/check-email', authLimiter, async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  try {
    const result = await query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Account not found' });
    }
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('Check email error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Disabled insecure unauthenticated password overwrite/disclosure endpoint
router.post('/auto-recover', authLimiter, async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'anonymous';
  await logSecurityEvent('Blocked Self-Service Password Recovery Attempt', 'Medium', `IP: ${req.ip || 'Unknown'}`, email);
  return res.status(403).json({
    error: 'Unverified self-service recovery is disabled for security. Please contact an authorized workspace Owner to reset your access.',
  });
});

router.post('/reset-password', authLimiter, async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const oldPasskey = typeof req.body?.oldPasskey === 'string' ? req.body.oldPasskey : '';
  const newPasskey = typeof req.body?.newPasskey === 'string' ? req.body.newPasskey : '';

  if (!email || !oldPasskey || !newPasskey) {
    return res.status(400).json({ error: 'All fields are required' });
  }

  if (newPasskey.length < 8) {
    return res.status(400).json({ error: 'New passkey must be at least 8 characters long' });
  }

  try {
    const userRes = await query('SELECT id, username, passkey FROM users WHERE LOWER(email) = $1', [email]);
    if (userRes.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(oldPasskey, userRes.rows[0].passkey);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid current credentials' });
    }

    const hashedNewPass = await bcrypt.hash(newPasskey, 12);

    const updatedUserRes = await query(
      `UPDATE users 
       SET passkey = $1, must_change_password = FALSE, token_version = COALESCE(token_version, 1) + 1 
       WHERE id = $2 
       RETURNING id, email, username, role, must_change_password, token_version`,
      [hashedNewPass, userRes.rows[0].id]
    );
    const updatedUser = updatedUserRes.rows[0];
    invalidateUserAuthCache(updatedUser.id);

    const token = signSessionToken(updatedUser);
    await logSecurityEvent('Passkey Reset Synchronized', 'Medium', `IP: ${req.ip || 'Unknown'}`, updatedUser.username || email);

    res.json({
      message: 'Passkey updated successfully',
      token,
      user: {
        id: updatedUser.id,
        email: updatedUser.email,
        username: updatedUser.username,
        role: String(updatedUser.role || '').toLowerCase() === 'owner' ? 'owner' : 'member',
        mustChangePassword: Boolean(updatedUser.must_change_password),
      },
    });
  } catch (error) {
    console.error('Reset error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/create-user', authorize(['owner']), async (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const passkey = typeof req.body?.passkey === 'string' ? req.body.passkey : '';
  const role = typeof req.body?.role === 'string' ? req.body.role.trim().toLowerCase() : '';

  if (!email || !username || !passkey || !role) {
    return res.status(400).json({ error: 'All fields are required' });
  }

  if (!['owner', 'member'].includes(role)) {
    return res.status(400).json({ error: 'Invalid role assignment' });
  }

  if (passkey.length < 8) {
    return res.status(400).json({ error: 'Passkey must be at least 8 characters long' });
  }

  try {
    const emailCheck = await query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (emailCheck.rows.length > 0) {
      return res.status(400).json({ error: 'Email is already in use by another node.' });
    }

    const usernameCheck = await query('SELECT id FROM users WHERE LOWER(username) = $1', [username.toLowerCase()]);
    if (usernameCheck.rows.length > 0) {
      return res.status(400).json({ error: 'Username is already in use by another node.' });
    }

    const hashedPass = await bcrypt.hash(passkey, 12);
    const result = await query(
      'INSERT INTO users (email, username, passkey, role, must_change_password) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [email, username, hashedPass, role, true]
    );

    const { io } = await import('../lib/socket.js');
    if (io) {
      io.to('role:owner').emit('notification', {
        title: 'Identity Synced',
        desc: `New node ${username} successfully registered.`,
        type: 'user',
        roles: ['owner'],
      });
    }

    res.status(201).json({
      message: 'User created successfully',
      userId: result.rows[0].id,
    });
  } catch (error: any) {
    if (error.code === '23505') {
      return res.status(400).json({ error: 'Email or username already registered' });
    }
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/update-profile', authorize(['owner', 'member']), async (req: Request, res: Response) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  if (!username || !email) {
    return res.status(400).json({ error: 'Username and email are required' });
  }

  try {
    const emailCheck = await query('SELECT id FROM users WHERE LOWER(email) = $1 AND id != $2', [email, authUser.id]);
    if (emailCheck.rows.length > 0) {
      return res.status(400).json({ error: 'Email is already in use by another node.' });
    }

    const usernameCheck = await query('SELECT id FROM users WHERE LOWER(username) = $1 AND id != $2', [username.toLowerCase(), authUser.id]);
    if (usernameCheck.rows.length > 0) {
      return res.status(400).json({ error: 'Username is already in use by another node.' });
    }

    const updatedRes = await query(
      'UPDATE users SET username = $1, email = $2 WHERE id = $3 RETURNING id, email, username, role, COALESCE(token_version, 1) AS token_version',
      [username, email, authUser.id]
    );
    const updated = updatedRes.rows[0];
    invalidateUserAuthCache(authUser.id);

    const token = signSessionToken(updated);
    await logSecurityEvent('Profile Updated', 'Low', `IP: ${req.ip || 'Unknown'}`, username);

    res.json({
      success: true,
      message: 'Profile credentials updated successfully',
      token,
      user: {
        id: updated.id,
        email: updated.email,
        username: updated.username,
        role: String(updated.role || '').toLowerCase() === 'owner' ? 'owner' : 'member',
      },
    });
  } catch (err) {
    console.error('Update profile error:', err);
    return res.status(500).json({ error: 'Failed to update profile credentials' });
  }
});

router.get('/me', authorize(['owner', 'member']), async (req: Request, res: Response) => {
  const authUser = (req as any).user as AuthenticatedUser;
  try {
    const result = await query(
      'SELECT id, email, username, role, created_at FROM users WHERE id = $1',
      [authUser.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Fetch /me error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Scoped personal audit logs for the currently authenticated user (available to both owner and member)
router.get('/audit-logs', authorize(['owner', 'member']), async (req: Request, res: Response) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const emailPrefix = authUser.email.includes('@') ? authUser.email.split('@')[0] : authUser.email;
  try {
    const result = await query(
      `SELECT id, admin_name, action, target, details, created_at
       FROM audit_logs
       WHERE LOWER(admin_name) = ANY($1::text[])
       ORDER BY created_at DESC
       LIMIT 50`,
      [[authUser.username.toLowerCase(), authUser.email.toLowerCase(), emailPrefix.toLowerCase()]]
    );
    res.json(
      result.rows.map((row) => ({
        id: `ADT-${row.id}`,
        admin: row.admin_name && row.admin_name.includes('@') ? row.admin_name.split('@')[0] : row.admin_name,
        action: row.action,
        target: row.target,
        time: new Date(row.created_at).toLocaleString(),
        details: row.details,
      }))
    );
  } catch (err) {
    console.error('Fetch personal audit logs error:', err);
    res.status(500).json({ error: 'Failed to retrieve personal audit logs' });
  }
});

router.post('/google', authLimiter, async (req: Request, res: Response) => {
  const accessToken = typeof req.body?.accessToken === 'string' ? req.body.accessToken.trim() : '';

  if (!accessToken) {
    return res.status(400).json({ error: 'Access token is required' });
  }

  try {
    const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      return res.status(401).json({ error: 'Invalid Google credentials' });
    }

    const googleUser = (await response.json()) as { email?: string; email_verified?: boolean };
    const email = googleUser.email?.trim().toLowerCase() || '';

    if (!email || googleUser.email_verified === false) {
      return res.status(400).json({ error: 'Google account email not verified or missing' });
    }

    const result = await query(
      'SELECT id, email, username, role, must_change_password, COALESCE(token_version, 1) AS token_version FROM users WHERE LOWER(email) = $1',
      [email]
    );

    if (result.rows.length === 0) {
      await logSecurityEvent('Failed Google Auth (Unauthorized Account)', 'High', `IP: ${req.ip || 'Unknown'}`, email);
      return res.status(403).json({
        error: 'This Google account is not authorized to access this platform. Please contact a Super Admin.',
      });
    }

    const user = result.rows[0];
    const token = signSessionToken(user);
    await logSecurityEvent('Successful Google Authentication', 'Low', `IP: ${req.ip || 'Unknown'}`, user.username);

    res.json({
      message: 'Authentication successful',
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: String(user.role || '').toLowerCase() === 'owner' ? 'owner' : 'member',
        mustChangePassword: Boolean(user.must_change_password),
      },
    });
  } catch (error) {
    console.error('Google auth error:', error);
    res.status(500).json({ error: 'Internal server error during Google validation' });
  }
});

router.get('/google', (req: Request, res: Response, next) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(501).json({ error: 'Google OAuth is not configured on this server.' });
  }
  passport.authenticate('google', { scope: ['profile', 'email'], session: false })(req, res, next);
});

router.get('/google/callback', (req: Request, res: Response, next) => {
  const clientUrl = getClientUrl();
  if (!clientUrl) {
    return res.status(500).send('CORS_ORIGIN / CLIENT_URL is not configured.');
  }

  passport.authenticate('google', { session: false }, async (err: any, user: any, info: any) => {
    const safeTargetOrigin = JSON.stringify(clientUrl);

    if (err || !user) {
      const errMsg = info?.message || (err as Error)?.message || 'Google authentication failed';
      return res.send(`
        <!DOCTYPE html>
        <html>
        <head><title>Auth Failed</title></head>
        <body>
          <script>
            try {
              var msg = { type: 'GOOGLE_AUTH_FAILURE', error: ${JSON.stringify(errMsg)} };
              if (window.opener) {
                window.opener.postMessage(msg, ${safeTargetOrigin});
              }
            } catch(e) {}
            setTimeout(function() { window.close(); }, 100);
          </script>
        </body>
        </html>
      `);
    }

    try {
      const token = signSessionToken(user);
      await logSecurityEvent('Successful Google Authentication', 'Low', `IP: ${req.ip || 'Unknown'}`, user.username);

      const userData = JSON.stringify({
        id: user.id,
        email: user.email,
        username: user.username,
        role: String(user.role || '').toLowerCase() === 'owner' ? 'owner' : 'member',
        mustChangePassword: Boolean(user.must_change_password),
      });

      return res.send(`
        <!DOCTYPE html>
        <html>
        <head><title>Auth Success</title></head>
        <body>
          <script>
            try {
              var msg = {
                type: 'GOOGLE_AUTH_SUCCESS',
                token: ${JSON.stringify(token)},
                user: ${userData}
              };
              if (window.opener) {
                window.opener.postMessage(msg, ${safeTargetOrigin});
              }
            } catch(e) {}
            setTimeout(function() { window.close(); }, 100);
          </script>
        </body>
        </html>
      `);
    } catch {
      return res.send(`
        <!DOCTYPE html>
        <html>
        <head><title>Auth Error</title></head>
        <body>
          <script>
            try {
              if (window.opener) {
                window.opener.postMessage({ type: 'GOOGLE_AUTH_FAILURE', error: 'Internal token generation error' }, ${safeTargetOrigin});
              }
            } catch(e) {}
            setTimeout(function() { window.close(); }, 100);
          </script>
        </body>
        </html>
      `);
    }
  })(req, res, next);
});

export default router;
