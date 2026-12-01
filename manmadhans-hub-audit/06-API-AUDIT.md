# 06 — Complete API Endpoint Audit

**Base URL:** `/api/v1` (`apps/api/src/routes/index.ts`)  
**Global Middleware (`apps/api/src/app.ts`):** `cors`, `helmet` (no CSP), `compression`, `express.json()` (default 100 KB limit), `express.urlencoded()`, `passport.initialize()`.  
**Global Rate Limiting:** None (only `authLimiter` on 3 auth endpoints).

---

## Complete Endpoint Inventory (41 Endpoints)

### 1. Health & Root (`apps/api/src/app.ts`, `routes/index.ts`)
| Method | Path | Auth | Purpose | Issues / Concerns |
|---|---|---|---|---|
| `ALL` | `/` | Public | Root operational status | Responds to every HTTP method (`app.all`). |
| `GET` | `/api/v1` | Public | API welcome message | Duplicate of `routes/index.ts:34` (`router.get('/')`). |
| `GET` | `/api/v1/health` | Public | DB `SELECT 1` + uptime check | Reports `ws: 'active'` hardcoded without verifying Socket.IO server state. |
| `GET` | `/login` | Public | Legacy redirect to `${CLIENT_URL}/auth/denied` | Note frontend has no `/auth/denied` route (`404`!). |

### 2. Authentication Subsystem (`apps/api/src/routes/auth.ts`)
| Method | Path | Auth | Validation / Rate Limit | Security & Functional Issues |
|---|---|---|---|---|
| `POST` | `/api/v1/auth/login` | Public | Body presence check; `authLimiter` (10/15m) | Issues `100y` non-revocable JWT; no account lockout; no email format normalization. |
| `POST` | `/api/v1/auth/check-email` | Public | Body presence check; **No rate limit** | **User & role enumeration**: returns `{ id, username, role }`. |
| `POST` | `/api/v1/auth/auto-recover` | Public | Body presence check; `authLimiter` | **P0 Account Takeover**: overwrites user password and returns plaintext `recoveryPassword` in HTTP JSON! |
| `POST` | `/api/v1/auth/reset-password` | Old passkey in body | Presence check; `authLimiter` | No password strength/min-length enforcement on `newPasskey`; issues `100y` JWT. |
| `POST` | `/api/v1/auth/create-user` | `authorize(['owner'])` | Checks `['owner','member']` | Forces `must_change_password = true`; no password strength check. |
| `PATCH` | `/api/v1/auth/update-profile` | Manual `jwt.verify` | Inline try/catch; **No rate limit** | Uses `auth.ts` `JWT_SECRET`; returns `401` even on DB failure (`catch` block at `L293-295`); does not issue refreshed JWT with updated email/username. |
| `GET` | `/api/v1/auth/me` | Manual `jwt.verify` | None | Duplicates auth parsing instead of using `authorize()` middleware. |
| `POST` | `/api/v1/auth/google` | Public | **No rate limit** | Query string token interpolation `?access_token=${accessToken}`; `NODE_ENV==='development' && mockEmail` auth bypass; `100y` JWT. |
| `GET` | `/api/v1/auth/google` | Public | **No rate limit** | Returns `501` if Google OAuth env vars missing; redirects to Google consent screen. |
| `GET` | `/api/v1/auth/google/callback` | Google OAuth | Passport stateless | Unescaped `'${clientUrl}'` inside `<script>` `postMessage`; fails if `CORS_ORIGIN` is comma-separated or `*`. |

### 3. Admin & Governance Subsystem (`apps/api/src/routes/admin.ts`)
*Note: `admin.ts:12` defines `JWT_SECRET = process.env.SESSION_SECRET || 'fallback_secret'` (unused directly, relies on `middleware/auth.ts` which also has `'fallback_secret'`).*

| Method | Path | Auth | Validation / Cache | Security, Performance & Contract Issues |
|---|---|---|---|---|
| `GET` | `/api/v1/admin/security-logs` | `owner` | `globalCache` 2s | Unpaginated (`LIMIT 50`); no `offset`/filtering. |
| `GET` | `/api/v1/admin/audit-logs` | `owner` | `globalCache` 2s | Called by `SecuritySettings.tsx:65` for `member` accounts -> **403 Forbidden**! |
| `POST` | `/api/v1/admin/invite` | `owner` | Presence check only | Hardcoded `'Welcome@123'`, weak `bcrypt(..., 5)`, **no role allowlist**, ignores invitation expiry, doesn't invalidate `admin-identities` cache. |
| `PATCH` | `/api/v1/admin/approve-tool/:id` | `owner` | None | **Schema drift**: dual-insert into `ai_tools` omits `sub_category` & `micro_category`; doesn't clear `tools-*` cache. |
| `GET` | `/api/v1/admin/check-availability` | **Public (No Auth!)** | Query params; **No rate limit** | **Unauthenticated user/email enumeration**. |
| `GET` | `/api/v1/admin/identities` | `owner` | `globalCache` 2s | Computes `OID-`/`MID-` sequence IDs dynamically in JS (unstable across deletions/sorts). |
| `PATCH` | `/api/v1/admin/identities/:id` | `owner` | Presence check | **No role allowlist**; accepts `'Owner'` (capitalized), breaking `role === 'owner'` checks elsewhere; doesn't invalidate cache. |
| `DELETE` | `/api/v1/admin/identities/:id` | `owner` | Checks `role === 'owner'` | Case-sensitive `role === 'owner'` bypassed if role is `'Owner'`; doesn't revoke active JWTs or sockets. |
| `GET` | `/api/v1/admin/backups` | `owner` | `globalCache` 2s | Hardcodes `encrypted: true` even though payload is plaintext JSON in `JSONB`! |
| `POST` | `/api/v1/admin/backups` | `owner` | None | Ignores `req.body.type` scope; dumps `users.passkey` hashes; no cache invalidation; `SNP-xxxx` random ID collision possible. |
| `POST` | `/api/v1/admin/backups/:backup_id/restore` | `owner` | Payload check | **P0 Data-Loss Bug**: executes `BEGIN` / `TRUNCATE` / `INSERT` / `COMMIT` via `pool.query()` instead of a dedicated `pool.connect()` client; sequential N+1 inserts; omits `sub_category` & `micro_category`. |
| `GET` | `/api/v1/admin/backups/:backup_id/download` | `owner` | `scope` query | Downloads plaintext `users` table including `passkey` bcrypt hashes! |
| `DELETE` | `/api/v1/admin/backups/:backup_id` | `owner` | None | Doesn't check `rowCount` (returns 200 even if missing) or invalidate cache. |

### 4. Neural Catalog Subsystem (`apps/api/src/routes/tools.ts`)
| Method | Path | Auth | Caching | Issues / Mismatches |
|---|---|---|---|---|
| `GET` | `/api/v1/tools` | **Public** | `globalCache` 2s | Destructures `pricing` (`L15`) and **never uses it**; ignores `featured` sent by `ToolManagement.tsx:98`; `all=true` dumps full table; leading-wildcard `ILIKE` forces seq scan; `search` omits `url`/`tags`. |
| `POST` | `/api/v1/tools/bulk` | `owner` | None | Sequential 5-query N+1 loop per tool; **express.json() 100 KB limit rejects >100 KB bulk uploads** despite UI claiming 50 MB; expects `url`/`pricing_model`/`model_version`/`platform_type`/`is_featured` while UI templates send `website_url`/`pricing_type`/`ai_model_used`/`platform_support`/`featured`; dual-inserts `sub_category`/`micro_category` into `user_tools` (which may lack those columns). |
| `POST` | `/api/v1/tools` | `owner` | None | Discards `sector_id`/`sector_name`/`sector_icon`; doesn't invalidate `tools-*` cache. |
| `GET` | `/api/v1/tools/gateway/proxy` | **Public (No Auth!)** | None | **P0 SSRF + HTML/XSS Proxy**: bypassable regex blocklist, follows redirects, unescaped `<base href="${targetUrl}">`, sets `Content-Type: text/html` + `X-Frame-Options: ALLOWALL` on API origin, leaks fetch error banners. |
| `GET` | `/api/v1/tools/:id` | **Public** | None | Queries `ai_tools` only; fails 404 or collides for `user_tools` IDs. |
| `PATCH` | `/api/v1/tools/:id` | `owner` | None | Dynamic update skips validation (`rating`, `url` scheme); syncs `sub_category`/`micro_category` to `user_tools`; doesn't clear `globalCache`. |
| `DELETE` | `/api/v1/tools/:id` | `owner` | None | Doesn't check `rowCount` or clear `globalCache`. |

### 5. User Contribution Subsystem (`apps/api/src/routes/user-tools.ts`)
| Method | Path | Auth | Issues / Mismatches |
|---|---|---|---|
| `GET` | `/api/v1/user-tools` | **Public** | `pricing` ignored; `sub_category` & `micro_category` omitted from `SELECT`; `MyRegistry.tsx:75` calls without `?all=true` (capped at 30). |
| `POST` | `/api/v1/user-tools` | `owner`, `member` | Ignores `created_at` sent by `AddTools.tsx`; doesn't record `created_by` user ID; no rate limit or per-user tool cap (`AddTools.tsx` 3-tool cap is client-only). |
| `GET` | `/api/v1/user-tools/:id` | **Public** | No `owner_id` tracking. |
| `PATCH` | `/api/v1/user-tools/:id` | `owner`, `member` | **P0 IDOR / Privilege Escalation**: zero ownership check! Any `member` can modify any `user_tools` row and set `tool_status = 'active'` or `is_featured = true` (`L250,254`). |
| `DELETE` | `/api/v1/user-tools/:id` | `owner`, `member` | **P0 IDOR**: any `member` can delete any row in `user_tools`. |

### 6. Categories, Compare Engine & Web Push (`categories.ts`, `compare.ts`, `push.ts`)
| Method | Path | Auth | Issues / Mismatches |
|---|---|---|---|
| `GET` | `/api/v1/categories` | **Public** | Correlated `COUNT(*)` subquery with `OR`; excludes `user_tools`. |
| `POST` / `PATCH` / `DELETE` | `/api/v1/categories(/:id)` | `owner` | None clear `categories-all` cache; `POST` ID slug collision (`name.toLowerCase().replace(/[^a-z0-9]/g, '-')`) can fail on duplicate IDs. |
| `POST` | `/api/v1/engine/compare` | **Public** | JSDoc says `/api/v1/compare` (mounted at `/api/v1/engine/compare`); queries `ai_tools` only (breaks for `user_tools`); no upper limit on `toolIds.length`; generates static template HTML rather than real AI analysis. |
| `GET` | `/api/v1/push/vapid-public-key` | **Public** | Crashes entire API server at startup (`push.ts:9-13`) if `VAPID_PUBLIC_KEY` or `VAPID_PRIVATE_KEY` are undefined. |
| `POST` / `DELETE` | `/api/v1/push/subscribe`, `/unsubscribe` | **Public (No Auth!)** | Allows unauthenticated subscription tampering for any `username`; falls back to non-shared per-worker `memorySubscriptions`. |
| `POST` | `/api/v1/push/send` | `owner` | Works as intended if VAPID configured; no payload length validation. |
