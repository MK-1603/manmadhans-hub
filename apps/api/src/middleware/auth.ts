import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config/env.js';
import { query } from '../lib/db.js';
import { globalCache } from '../lib/cache.js';

export interface AuthenticatedUser {
  id: number;
  email: string;
  username: string;
  role: 'owner' | 'member';
  tokenVersion: number;
}

const AUTH_CACHE_TTL_MS = 5000;

export function invalidateUserAuthCache(userId: number) {
  globalCache.delete(`auth-user-${userId}`);
}

export async function verifyJwtToken(token: string): Promise<AuthenticatedUser | null> {
  if (!token) return null;
  const secret = getJwtSecret();
  const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as {
    id?: number;
    tv?: number;
  };
  if (!decoded || typeof decoded.id !== 'number') return null;

  const cacheKey = `auth-user-${decoded.id}`;
  let userRow = globalCache.get(cacheKey);
  if (!userRow) {
    const res = await query(
      'SELECT id, email, username, role, COALESCE(token_version, 1) AS token_version FROM users WHERE id = $1',
      [decoded.id]
    );
    if (res.rows.length === 0) return null;
    userRow = res.rows[0];
    globalCache.set(cacheKey, userRow, AUTH_CACHE_TTL_MS);
  }

  const dbTokenVersion = Number(userRow.token_version || 1);
  if (typeof decoded.tv === 'number' && decoded.tv !== dbTokenVersion) {
    return null;
  }

  const normalizedRole = String(userRow.role || '').toLowerCase() === 'owner' ? 'owner' : 'member';
  return {
    id: userRow.id,
    email: userRow.email,
    username: userRow.username,
    role: normalizedRole,
    tokenVersion: dbTokenVersion,
  };
}

export const authorize = (roles: string[]) => {
  const allowed = roles.map((r) => r.toLowerCase());
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    try {
      const token = authHeader.slice(7).trim();
      const user = await verifyJwtToken(token);
      if (!user) {
        res.status(401).json({ error: 'Invalid or revoked session' });
        return;
      }

      if (!allowed.includes(user.role)) {
        res.status(403).json({ error: 'Insufficient permissions' });
        return;
      }

      (req as any).user = user;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired session' });
    }
  };
};

export const getCallerName = (req: Request): string => {
  const reqUser = (req as any).user as AuthenticatedUser | undefined;
  if (reqUser) {
    return reqUser.username || (reqUser.email?.includes('@') ? reqUser.email.split('@')[0] : reqUser.email) || String(reqUser.id);
  }
  return 'system';
};
