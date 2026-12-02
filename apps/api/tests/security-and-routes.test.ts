import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import pool, { normalizeDatabaseUrl } from '../src/lib/db.js';
import { getJwtSecret, getJwtExpiresIn, getCorsOrigins } from '../src/config/env.js';
import { isPrivateOrReservedIp, validateExternalProxyUrl } from '../src/lib/ssrf.js';
import { verifyJwtToken, invalidateUserAuthCache } from '../src/middleware/auth.js';
import { globalCache } from '../src/lib/cache.js';
import app from '../src/app.js';

const TEST_SECRET = 'manmadhans_hub_test_secret_at_least_32_chars_long!';

type QueryStubHandler = (sql: string, params?: unknown[]) => { rows: Record<string, unknown>[]; rowCount?: number };

describe('Security Controls & Route Contracts', () => {
  const originalSessionSecret = process.env.SESSION_SECRET;
  const originalPoolQuery = pool.query.bind(pool);

  let server: http.Server;
  let baseUrl = '';
  let queryHandler: QueryStubHandler = () => ({ rows: [], rowCount: 0 });

  before(async () => {
    process.env.SESSION_SECRET = TEST_SECRET;

    (pool as unknown as { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number }> }).query = async (
      sql: string,
      params?: unknown[]
    ) => {
      const res = queryHandler(sql, params);
      return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
    };

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral HTTP test port');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    (pool as unknown as { query: typeof originalPoolQuery }).query = originalPoolQuery;
    if (originalSessionSecret === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = originalSessionSecret;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    globalCache.clear();
    queryHandler = () => ({ rows: [], rowCount: 0 });
  });

  describe('Environment & Secret Hardening (env.ts)', () => {
    it('throws when SESSION_SECRET is unset or shorter than 16 chars', () => {
      const prev = process.env.SESSION_SECRET;
      try {
        delete process.env.SESSION_SECRET;
        assert.throws(() => getJwtSecret(), /SESSION_SECRET/);

        process.env.SESSION_SECRET = 'short_secret';
        assert.throws(() => getJwtSecret(), /minimum 16 characters/);

        process.env.SESSION_SECRET = TEST_SECRET;
        assert.equal(getJwtSecret(), TEST_SECRET);
      } finally {
        if (prev === undefined) delete process.env.SESSION_SECRET;
        else process.env.SESSION_SECRET = prev;
      }
    });

    it('defaults JWT expiration to 24h instead of 100y', () => {
      const prev = process.env.JWT_EXPIRES_IN;
      try {
        delete process.env.JWT_EXPIRES_IN;
        assert.equal(getJwtExpiresIn(), '24h');
      } finally {
        if (prev === undefined) delete process.env.JWT_EXPIRES_IN;
        else process.env.JWT_EXPIRES_IN = prev;
      }
    });

    it('rejects wildcard * origins in CORS origin parser', () => {
      const prev = process.env.CORS_ORIGIN;
      try {
        process.env.CORS_ORIGIN = '*, https://hub.example.com/, http://localhost:3000/';
        const origins = getCorsOrigins();
        assert.equal(origins.includes('*'), false);
        assert.equal(origins.includes('https://hub.example.com'), true);
        assert.equal(origins.includes('http://localhost:3000'), true);
      } finally {
        if (prev === undefined) delete process.env.CORS_ORIGIN;
        else process.env.CORS_ORIGIN = prev;
      }
    });

    it('normalizes legacy pg sslmode aliases to verify-full unless uselibpqcompat=true', () => {
      assert.equal(
        normalizeDatabaseUrl('postgresql://user:pass@db.neon.tech/hub?sslmode=require'),
        'postgresql://user:pass@db.neon.tech/hub?sslmode=verify-full'
      );
      assert.equal(
        normalizeDatabaseUrl('postgresql://user:pass@db.neon.tech/hub?sslmode=prefer'),
        'postgresql://user:pass@db.neon.tech/hub?sslmode=verify-full'
      );
      assert.equal(
        normalizeDatabaseUrl('postgresql://user:pass@db.neon.tech/hub?uselibpqcompat=true&sslmode=require'),
        'postgresql://user:pass@db.neon.tech/hub?uselibpqcompat=true&sslmode=require'
      );
    });
  });

  describe('SSRF Protection (lib/ssrf.ts)', () => {
    it('flags loopback, RFC1918, cloud metadata, CGNAT, and IPv6 local addresses', () => {
      const blockedIps = [
        '127.0.0.1',
        '10.20.30.40',
        '172.16.5.4',
        '192.168.1.50',
        '169.254.169.254',
        '100.64.1.1',
        '0.0.0.0',
        '::1',
        'fe80::1',
        'fc00::1',
        '::ffff:127.0.0.1',
        '::ffff:169.254.169.254',
      ];
      for (const ip of blockedIps) {
        assert.equal(isPrivateOrReservedIp(ip), true, `Expected IP ${ip} to be blocked`);
      }

      assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
      assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
    });

    it('rejects non-HTTP schemes, localhost, internal suffixes, and private literal IPs', async () => {
      const disallowed = [
        'file:///etc/passwd',
        'javascript:alert(1)',
        'ftp://example.com/resource',
        'http://localhost:4000/api/v1/health',
        'http://127.0.0.1:4000',
        'http://169.254.169.254/latest/meta-data/',
        'https://metadata.internal/token',
        'https://service.local/secret',
      ];
      for (const target of disallowed) {
        await assert.rejects(() => validateExternalProxyUrl(target));
      }

      const okUrl = await validateExternalProxyUrl('https://1.1.1.1/docs');
      assert.equal(okUrl.hostname, '1.1.1.1');
    });
  });

  describe('JWT & Session Revocation Verification (middleware/auth.ts)', () => {
    it('rejects unsigned (alg=none) and mismatched-secret tokens', async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ id: 1, role: 'owner' })).toString('base64url');
      const unsignedToken = `${header}.${payload}.`;

      await assert.rejects(() => verifyJwtToken(unsignedToken));

      const wrongSecretToken = jwt.sign({ id: 1, tv: 1 }, 'completely_different_signing_secret_1234', {
        algorithm: 'HS256',
      });
      await assert.rejects(() => verifyJwtToken(wrongSecretToken));
    });

    it('verifies token_version against DB state and invalidates on revocation', async () => {
      queryHandler = (sql) => {
        if (sql.includes('FROM users WHERE id = $1')) {
          return {
            rows: [{ id: 7, email: 'owner@hub.local', username: 'Owner', role: 'Owner', token_version: 2 }],
          };
        }
        return { rows: [] };
      };

      const staleToken = jwt.sign({ id: 7, tv: 1 }, TEST_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
      const staleUser = await verifyJwtToken(staleToken);
      assert.equal(staleUser, null);

      const currentToken = jwt.sign({ id: 7, tv: 2 }, TEST_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
      const activeUser = await verifyJwtToken(currentToken);
      assert.ok(activeUser);
      assert.equal(activeUser.role, 'owner');
      assert.equal(activeUser.tokenVersion, 2);

      invalidateUserAuthCache(7);
      assert.equal(globalCache.get('auth-user-7'), null);
    });
  });

  describe('HTTP Route Security & Regression Contracts', () => {
    it('disables self-service password exposure via POST /api/v1/auth/auto-recover', async () => {
      const res = await fetch(`${baseUrl}/api/v1/auth/auto-recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'owner@hub.local' }),
      });
      assert.equal(res.status, 403);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal('password' in body, false);
      assert.equal('tempPass' in body, false);
      assert.equal('token' in body, false);
    });

    it('returns existence only (no role/username PII) on POST /api/v1/auth/check-email', async () => {
      queryHandler = (sql) => {
        if (sql.includes('SELECT id FROM users')) {
          return { rows: [{ id: 1 }] };
        }
        return { rows: [] };
      };

      const res = await fetch(`${baseUrl}/api/v1/auth/check-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'user@example.com' }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.deepEqual(body, { success: true });
    });

    it('rejects short passkeys on POST /api/v1/auth/reset-password', async () => {
      const res = await fetch(`${baseUrl}/api/v1/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'member@example.com',
          oldPasskey: 'old_passkey_123',
          newPasskey: '1234',
        }),
      });
      assert.equal(res.status, 400);
    });

    it('increments token_version and succeeds on authenticated POST /api/v1/auth/logout', async () => {
      let versionIncremented = false;
      queryHandler = (sql) => {
        if (sql.includes('FROM users WHERE id = $1')) {
          return {
            rows: [{ id: 9, email: 'member@example.com', username: 'Member', role: 'member', token_version: 1 }],
          };
        }
        if (sql.includes('UPDATE users SET token_version')) {
          versionIncremented = true;
          return { rows: [] };
        }
        return { rows: [] };
      };

      const unauth = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: 'POST' });
      assert.equal(unauth.status, 401);

      const token = jwt.sign({ id: 9, tv: 1 }, TEST_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
      const res = await fetch(`${baseUrl}/api/v1/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 200);
      assert.equal(versionIncremented, true);
    });

    it('blocks SSRF targets on GET /api/v1/tools/gateway/proxy', async () => {
      const privateRes = await fetch(`${baseUrl}/api/v1/tools/gateway/proxy?url=${encodeURIComponent('http://127.0.0.1:4000/')}`);
      assert.equal(privateRes.status, 403);

      const fileRes = await fetch(`${baseUrl}/api/v1/tools/gateway/proxy?url=${encodeURIComponent('file:///etc/passwd')}`);
      assert.equal(fileRes.status, 403);
    });

    it('enforces ownership on PATCH & DELETE /api/v1/user-tools/:id', async () => {
      queryHandler = (sql) => {
        if (sql.includes('FROM users WHERE id = $1')) {
          return {
            rows: [{ id: 12, email: 'alice@example.com', username: 'Alice', role: 'member', token_version: 1 }],
          };
        }
        if (sql.includes('SELECT id, created_by FROM user_tools WHERE id = $1')) {
          return { rows: [{ id: 42, created_by: 99 }] }; // owned by someone else
        }
        return { rows: [] };
      };

      const memberToken = jwt.sign({ id: 12, tv: 1 }, TEST_SECRET, { algorithm: 'HS256', expiresIn: '1h' });

      const patchRes = await fetch(`${baseUrl}/api/v1/user-tools/42`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
        body: JSON.stringify({ name: 'Hijacked Tool' }),
      });
      assert.equal(patchRes.status, 403);

      const delRes = await fetch(`${baseUrl}/api/v1/user-tools/42`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${memberToken}` },
      });
      assert.equal(delRes.status, 403);
    });

    it('redacts user passkey hashes from owner backup downloads', async () => {
      queryHandler = (sql) => {
        if (sql.includes('FROM users WHERE id = $1')) {
          return {
            rows: [{ id: 1, email: 'owner@example.com', username: 'Owner', role: 'owner', token_version: 1 }],
          };
        }
        if (sql.includes('FROM system_snapshots WHERE backup_id = $1')) {
          return {
            rows: [
              {
                payload: {
                  users: [{ id: 1, email: 'owner@example.com', role: 'owner', passkey: '$2b$12$secret_bcrypt_hash' }],
                  ai_tools: [],
                  user_tools: [],
                },
              },
            ],
          };
        }
        return { rows: [] };
      };

      const ownerToken = jwt.sign({ id: 1, tv: 1 }, TEST_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
      const res = await fetch(`${baseUrl}/api/v1/admin/backups/BKP-1/download?scope=users`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as { users: Record<string, unknown>[] };
      assert.equal(data.users.length, 1);
      assert.equal('passkey' in data.users[0], false);
    });

    it('validates & persists user saved tools via /api/v1/workspace/saved-tools/:toolId', async () => {
      let insertedToolId: unknown = null;
      queryHandler = (sql, params) => {
        if (sql.includes('FROM users WHERE id = $1')) {
          return {
            rows: [{ id: 5, email: 'member@example.com', username: 'Member', role: 'member', token_version: 1 }],
          };
        }
        if (sql.includes('INSERT INTO user_saved_tools')) {
          insertedToolId = params?.[1];
          return { rows: [] };
        }
        return { rows: [] };
      };

      const memberToken = jwt.sign({ id: 5, tv: 1 }, TEST_SECRET, { algorithm: 'HS256', expiresIn: '1h' });

      const badRes = await fetch(`${baseUrl}/api/v1/workspace/saved-tools/not-a-number`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${memberToken}` },
      });
      assert.equal(badRes.status, 400);

      const goodRes = await fetch(`${baseUrl}/api/v1/workspace/saved-tools/108`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${memberToken}` },
      });
      assert.equal(goodRes.status, 200);
      assert.equal(insertedToolId, 108);
    });

    it('rejects Google OAuth users not registered in the database (403)', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
          return new Response(JSON.stringify({ email: 'stranger@gmail.com', email_verified: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      try {
        queryHandler = (sql) => {
          if (sql.includes('FROM users WHERE LOWER(email) = $1')) {
            return { rows: [] }; // not in DB
          }
          return { rows: [] };
        };

        const res = await originalFetch(`${baseUrl}/api/v1/auth/google`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: 'valid-google-token' }),
        });
        assert.equal(res.status, 403);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe('MicroCache Operations (lib/cache.ts)', () => {
    it('supports set, get, delete, and deleteByPrefix accurately', () => {
      globalCache.set('tools-page-1', { ok: true }, 5000);
      globalCache.set('tools-page-2', { ok: true }, 5000);
      globalCache.set('categories-all', { ok: true }, 5000);

      globalCache.deleteByPrefix('tools-');
      assert.equal(globalCache.get('tools-page-1'), null);
      assert.equal(globalCache.get('tools-page-2'), null);
      assert.deepEqual(globalCache.get('categories-all'), { ok: true });

      globalCache.delete('categories-all');
      assert.equal(globalCache.get('categories-all'), null);
    });
  });
});
