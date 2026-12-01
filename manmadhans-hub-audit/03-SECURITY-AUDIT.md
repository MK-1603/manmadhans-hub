# 03 — Complete Security Audit

> [!CAUTION]
> **Audit Finding:** Multiple **P0 Critical** vulnerabilities allow unauthenticated account takeover, unauthenticated session hijacking/termination via WebSockets, cross-origin token injection, SSRF, and stored/peer-to-peer XSS. All sensitive credential strings observed in source are redacted or described generically below.

---

## 1. Authentication Audit

| Area | Implementation Observed | Verified Vulnerabilities & Gaps | Severity |
|---|---|---|---|
| **Login** | `POST /api/v1/auth/login` (`auth.ts:33-84`) checks email & bcrypt hash. | Rate limiter (`authLimiter`: 10 req / 15 min per IP) exists, **but** depends on `req.ip` with `trust proxy: 1` (`app.ts:18`), and no account-level lockout exists. | Medium |
| **Logout** | Client clears `localStorage` (`SuperAdminDashboard.tsx:651-664`). No backend `/logout` endpoint. | **No server-side token revocation.** Stolen JWTs remain valid for 100 years even after logout, password reset, or user deletion. | High |
| **Password Hashing** | `bcrypt` cost `10` in `auth.ts:117,153,221`; cost `5` in `admin.ts:97`. | `admin.ts:97` uses `bcrypt` rounds = `5` (weak/fast to crack offline) for the hardcoded default password assigned to every invited user. | High |
| **JWT Config & Secrets** | `auth.ts:13-17` exits if `SESSION_SECRET` missing; `middleware/auth.ts:4` & `admin.ts:12` use `process.env.SESSION_SECRET \|\| 'fallback_secret'`. | **Hardcoded fallback secret `'fallback_secret'`**: if `SESSION_SECRET` is ever unset or mismatched across modules/workers, attackers can forge arbitrary `owner` JWTs. No `algorithm` pinned in `jwt.verify()`. | Critical |
| **Token Expiration** | `auth.ts:64,171,371,437` sets `{ expiresIn: '100y' }`. | **100-year JWT lifetime** with no refresh tokens and no `jti`/token-version invalidation. | High |
| **Token Storage** | `LoginModal.tsx:104-112` writes `session_token`, `user_role`, `user_name` to `localStorage`; `offlineCache.ts:95` stores raw JWT in IndexedDB (falling back to `localStorage`). | Fully readable by any XSS payload and persisted indefinitely across sessions. | High |
| **Password Recovery** | `POST /api/v1/auth/auto-recover` (`auth.ts:104-131`) & `LoginModal.tsx:415-428,1104`. | **Unauthenticated Account Takeover (ATO):** Submitting any valid email overwrites the user's passkey (`must_change_password = TRUE`) and returns `{ recoveryPassword }` **directly in the HTTP JSON response** (and displays it in the modal!). | **Critical (P0)** |
| **Password Reset** | `POST /api/v1/auth/reset-password` (`auth.ts:133-191`). | Enforces old passkey check (`bcrypt.compare`), **but** has no backend password complexity/length validation (can set 1-char password via API), and `SecuritySettings.tsx:195` ignores the new JWT returned. | Medium |
| **Google OAuth (`POST`)** | `POST /api/v1/auth/google` (`auth.ts:327-391`). | 1) `fetch(\`...userinfo?access_token=${accessToken}\`)` allows query parameter injection instead of `Authorization: Bearer` header. 2) `mockEmail` bypass when `NODE_ENV === 'development'`. 3) `LoginModal.tsx:224-235` embeds a mock client ID & preset admin/user buttons on `localhost`. | High |
| **Google OAuth (`GET` Popup)** | `GET /api/v1/auth/google/callback` (`auth.ts:408-490`) + `LoginModal.tsx:190-215`. | 1) **Critical:** `LoginModal.tsx:190-215` explicitly disables `event.origin` and `event.source` verification on `window.addEventListener("message")`, allowing any cross-origin popup/iframe to inject a fake `GOOGLE_AUTH_SUCCESS` token & role! 2) Backend `auth.ts:422,463` embeds `'${clientUrl}'` unescaped inside `<script>`; if `CORS_ORIGIN` is comma-separated or `*`, `postMessage` leaks tokens to `*` or causes a JS syntax error. | **Critical (P0)** |
| **Offline Authentication** | `LoginModal.tsx:340-359`, `offlineCache.ts:91-121`. | Stores **unsalted SHA-256** of passkey + raw `100y` JWT in IndexedDB (`idb_fallback_*` in `localStorage`). No `cachedAt` TTL check, no salt, no brute-force throttle. | High |
| **User Enumeration** | `POST /api/v1/auth/check-email` (`auth.ts:86-102`), `GET /api/v1/admin/check-availability` (`admin.ts:199-215`). | Unauthenticated endpoints disclose valid emails, usernames, and user roles (`owner`/`member`) before authentication (`LoginModal.tsx:916-923`). | High |
| **Invite-Only Onboarding** | `POST /api/v1/admin/invite` (`admin.ts:76-140`). | No expiring UUID token despite UI/docs claiming `24h`/`7d`/`30d` (`InvitationCenter.tsx:135`). All invited accounts start with the same hardcoded default password (`admin.ts:78`), shared via unencrypted WhatsApp URL (`InvitationCenter.tsx:504`). | High |

---

## 2. Authorization & RBAC Audit

- **Role Naming & Case-Sensitivity Bugs:**
  - Backend `authorize()` lowercases `decoded.role` (`middleware/auth.ts:18`), whereas `routes/admin.ts:306` checks `targetUser.rows[0].role === 'owner'` (case-sensitive!) and `user-tools.ts:117` checks `req.user?.role === 'owner'`.
  - Meanwhile, `EditIdentityView.tsx:189-190`, `InvitationCenter.tsx:145-146`, and `IdentityManagement.tsx:67` send capitalized `'Owner'` and `'Member'`! Saving `'Owner'` via `EditIdentityView` bypasses the owner-deletion guard at `admin.ts:306`!
  - `routes/auth.ts:206` checks `if (creatorRole === 'owner' && !['owner', 'member'].includes(role))`, whereas `routes/admin.ts:76,258` (`invite`, `PATCH /identities/:id`) do **not** validate `role` against an allowlist at all.
- **Missing Ownership Checks (IDOR) on `user_tools` (`routes/user-tools.ts:190-307`):**
  - `PATCH /api/v1/user-tools/:id` and `DELETE /api/v1/user-tools/:id` allow `authorize(['owner', 'member'])`, and `user_tools` table has **no `owner_id` / `created_by` column**! Any `member` can edit or delete any other user's contributed tools AND pass `tool_status: 'active'` or `is_featured: true` directly in `PATCH` body (`user-tools.ts:250,254`).
- **Missing Auth on Push Endpoints (`routes/push.ts:24-60`):**
  - `POST /api/v1/push/subscribe` and `DELETE /api/v1/push/unsubscribe` have **no `authorize()` middleware**; anyone can register/delete subscriptions for arbitrary `username`s.
- **Client-Side-Only Admin Gates (`SuperAdminDashboard.tsx:1273-1308`):**
  - Non-owner users can navigate via `#settings`, `#security`, `#audit`, `#flags`, `#status`, `#ai-tools`, `#categories`, `#invitations` in the URL hash and render admin panels (though backend `owner` routes block data mutations).
- **Client-Side App Lock Theater (`AppLockOverlay.tsx:24-140`):**
  - Stores 4-digit PIN in plaintext in `localStorage.hub_app_lock_pin` with no rate limit and fails open if `storedPin` is empty.

---

## 3. API Security Audit

| Control | Current State | Assessment |
|---|---|---|
| **Rate Limiting** | Only `authLimiter` (10 req / 15 min) on `/login`, `/auto-recover`, `/reset-password`. **Missing** on `/check-email`, `/google`, `/admin/check-availability`, `/tools/gateway/proxy`, `/tools/*`, `/user-tools/*`. | High Risk (enumeration, proxy abuse, DoS) |
| **CORS** | `app.ts:20-43`: If `CORS_ORIGIN` is unset or `'*'`, falls back to `['http://localhost:3000', 'https://manmadhans-hub-web.vercel.app']` with `credentials: true`. | `localhost:3000` is permanently whitelisted in production (`app.ts:28-30`)! |
| **Helmet & Headers** | `app.ts:47-51`: `contentSecurityPolicy: false`, `crossOriginOpenerPolicy: false`, `crossOriginResourcePolicy: 'cross-origin'`. | CSP completely disabled; `tools.ts:413` sets `X-Frame-Options: ALLOWALL`. |
| **SSRF & Proxy XSS** | `GET /api/v1/tools/gateway/proxy` (`tools.ts:372-419`): Unauthenticated HTML proxy. | **Critical (P0):** Regex blocks only literal IPv4 RFC1918/127.0.0.1. Bypassable via `0.0.0.0`, IPv6 (`[::1]`, `::ffff:127.0.0.1`), integer/octal IPs, HTTP redirects, DNS rebinding, and non-HTTP schemes. Injects unescaped `<base href="${targetUrl}">` and serves remote HTML/JS on the API origin (`Content-Type: text/html`). |
| **Iframe Sandbox** | `SandboxViewer.tsx:112`: `sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"`. | **Critical (P0):** `allow-scripts` + `allow-same-origin` disables iframe origin isolation on the proxy origin. |
| **XSS Sinks** | `CompareTools.tsx:968` (`dangerouslySetInnerHTML` from Socket.IO / error string); unvalidated `<a href={tool.url}>` / `window.open(tool.url)` in 7+ components (`WorkspacePages`, `AIToolsRegistry`, `ToolManagement`, `AddTools`, `MyRegistry`, `ToolDetails`, `UploadHistory`). | **Critical (P0)** for `CompareTools`; **High** for `javascript:` URLs in tool links. |
| **Request Size Limits** | `app.ts:53-54`: `express.json()` uses default `100kb` limit! | Ironically, `BulkImportTools.tsx:222` advertises **50MB** JSON uploads, which will fail with `413 Payload Too Large` at 100 KB (`app.ts:53`). |
| **SQL Injection** | Parameterized `$1..$N` queries used in routes (`tools.ts`, `user-tools.ts`, `auth.ts`, `admin.ts`, `categories.ts`, `compare.ts`). | **Low SQLi risk** in parameterized values; note `tools.ts:478` interpolates hardcoded column names (safe) and `compare.ts:31` interpolates placeholder indices `$1..$N` (safe if `toolIds` is array, though unbounded length). `reset-db.ts:39` interpolates table names from `pg_tables` (CLI script). |
| **Error Handling** | `errorHandler.ts:13` exposes `err.stack` in `development`; `tools.ts:417` returns `err.message` from SSRF `fetch()` (enabling port/service banner probing). | Medium |

---

## 4. WebSocket (Socket.IO) Security Audit (`apps/api/src/index.ts:178-342`)

**Socket.IO has ZERO authentication middleware (`io.use(...)` does not exist).** Every connected client has unrestricted access to:

1. **Session Exfiltration:** `socket.on('request_all_sessions')` (`L198`) and `broadcastAllSessionsUpdate()` (`L152`) send all connected users' `socket.id`, `user`, `ip`, `location`, `browser`, and worker PID to everyone.
2. **Arbitrary Session Termination (DoS):** `socket.on('revoke_session', targetSocketId)` (`L248`) force-disconnects (`force_logout`) any user's socket without verifying caller identity or ownership.
3. **Forged Security & Audit Logs:** `socket.on('client_security_alert')` (`L222`) and `socket.on('client_audit_log')` (`L227`) insert caller-supplied `event`, `severity`, `user`, `action` directly into `security_logs` and `audit_logs`.
4. **Global Push Notification Spam:** `socket.on('client_trigger_notification')` (`L289`) broadcasts `io.emit('notification')` and triggers `sendPushToAll()` to all subscribed browsers.
5. **Cross-Tenant Admin Telemetry Leak:** `security_log_update`, `audit_log_update`, `users_update`, `admins_update`, `stats_update`, `analytics_update` are broadcast via `io.emit(...)` to every socket including unauthenticated visitors on `/` (`socket.ts:6` sets `autoConnect: true`).
6. **Compare Room XSS Relay:** `compare_verdict_completed` (`L324-327`) relays raw `verdictHTML` from any client to all sockets in `global_compare`.

---

## 5. Database & Dependency Security Summary

- **Database Permissions & Secrets:**
  - `lib/db.ts:14` and all seed/reset scripts configure `ssl: { rejectUnauthorized: false }` (disables TLS certificate verification, exposing DB traffic to MitM).
  - `POST /api/v1/admin/backups` (`admin.ts:357`) and `GET /backups/:id/download` (`admin.ts:544-560`) export `SELECT * FROM users` **including `passkey` bcrypt hashes** in downloadable JSON snapshots!
  - Hardcoded owner/admin emails and default password `'Welcome@123'` are present in `apps/api/src/seed-users.ts`, `seed-new.ts`, `add-user.ts`, `routes/admin.ts:78`.
- **Dependencies:** At least **8 Dependabot security/version update branches** exist on `origin` (including `next` 16.2.6 -> 16.4.5, `express` 4.22.2 -> 4.22.3, `qs`, `body-parser`, `hono`, `fast-uri`, `@modelcontextprotocol/sdk`, `postcss-selector-parser`, `zod`/`shadcn`). See [12-DEPENDENCY-AUDIT.md](./12-DEPENDENCY-AUDIT.md).
