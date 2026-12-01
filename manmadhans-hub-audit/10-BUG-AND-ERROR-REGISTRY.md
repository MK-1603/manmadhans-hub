# 10 — Centralized Bug & Error Registry

Every issue includes classification (`Confirmed defect`, `Confirmed vulnerability`, `Performance hypothesis`, `Technical debt`, `Missing functionality`, `Environmental issue`) and all required engineering metadata.

---

## P0 — Critical Issues (`MH-001` – `MH-013`)

### `MH-001` — Unauthenticated Account Takeover via `/api/v1/auth/auto-recover`
- **Classification:** Confirmed vulnerability
- **Module:** Backend Auth / Frontend LoginModal
- **Affected Files:** `apps/api/src/routes/auth.ts:104-131`, `apps/web/src/components/auth/LoginModal.tsx:415-428, 1104-1115`
- **Severity / Priority:** Critical / P0
- **Description:** `POST /api/v1/auth/auto-recover` accepts `{ email }`, resets the account's password in PostgreSQL, and returns `{ recoveryPassword }` directly in the HTTP response without any verification token, OTP, or email delivery.
- **Root Cause:** Recovery endpoint lacks out-of-band verification (email/admin approval) and leaks the newly generated credential in the response body.
- **Evidence:** `auth.ts:116-126` (`return res.status(200).json({ success: true, recoveryPassword: recoveryPass, ... })`); `LoginModal.tsx:1104-1115`.
- **Reproduction Steps:** Send `POST /api/v1/auth/auto-recover` with `{"email": "<target_owner_email>"}` -> read `recoveryPassword` from response -> call `POST /api/v1/auth/login`.
- **Expected Behavior:** Password recovery must issue a time-limited, hashed one-time token delivered out-of-band (or require verified admin reset), never returned in HTTP response.
- **Actual Behavior:** Immediate full account takeover of any user, including `owner`s.
- **Recommended Solution:** Disable immediate credential return; implement signed/hashed expiring reset tokens sent via verified email/admin channel or remove self-service `auto-recover` until email transport exists.
- **Dependencies:** Email provider / admin reset flow (`MH-015`).
- **Risk of Fixing / Complexity:** Low risk / Medium complexity.
- **Validation Criteria:** `POST /auto-recover` never returns passwords in HTTP responses and cannot overwrite credentials without verified token ownership.

### `MH-002` — Unauthenticated Socket.IO Server (Session Hijack, Log Forgery, Push Spam, Force Logout)
- **Classification:** Confirmed vulnerability
- **Module:** Real-Time WebSocket Gateway
- **Affected Files:** `apps/api/src/index.ts:178-342`, `apps/api/src/lib/socket.ts:6-14`, `apps/web/src/lib/socket.ts:5-11`
- **Severity / Priority:** Critical / P0
- **Description:** Socket.IO performs zero JWT authentication or RBAC checks. Any unauthenticated client can dump active sessions (`request_all_sessions`), force-logout any socket (`revoke_session`), inject forged rows into `security_logs`/`audit_logs` (`client_security_alert`, `client_audit_log`), and trigger global push notifications (`client_trigger_notification`).
- **Root Cause:** `io.use()` authentication middleware was never implemented; sensitive state and admin mutations were trusted over raw socket events.
- **Evidence:** `apps/api/src/index.ts:198-200, 222-230, 248-264, 289-298`.
- **Reproduction Steps:** Connect any Socket.IO client to `WS_URL` without credentials -> emit `request_all_sessions` or `revoke_session` or `client_trigger_notification`.
- **Expected Behavior:** Socket handshake verifies JWT; sockets join role/user rooms (`role:owner`, `user:<id>`); admin events require `owner`; server derives `user` from verified JWT and stops accepting client-forged audit/security writes.
- **Actual Behavior:** Full unauthenticated control over sessions, push notifications, and log tables.
- **Recommended Solution:** Add `io.use()` JWT verification, room-scoped emissions, server-side ownership checks on `revoke_session`, and remove `client_security_alert`/`client_audit_log`/`client_trigger_notification` trust.
- **Dependencies:** `MH-014` (JWT secret standardization).
- **Risk of Fixing / Complexity:** Medium risk (must ensure client `socket.ts` sends token and reconnects on login) / High complexity.
- **Validation Criteria:** Unauthenticated Socket.IO connections fail handshake; `member` sockets cannot receive `admin`/`owner` telemetry or revoke other users' sessions.

### `MH-003` — Cross-Origin `postMessage` Origin & Source Check Disabled in `LoginModal.tsx`
- **Classification:** Confirmed vulnerability
- **Module:** Frontend Google OAuth Handler
- **Affected Files:** `apps/web/src/components/auth/LoginModal.tsx:190-215`, `apps/api/src/routes/auth.ts:422, 463`
- **Severity / Priority:** Critical / P0
- **Description:** `LoginModal.tsx` explicitly comments out/skips `event.origin` and `event.source` verification on `window.addEventListener("message")`, accepting `GOOGLE_AUTH_SUCCESS` from any origin.
- **Root Cause:** Author bypassed origin check due to cross-domain API URL instead of comparing against `new URL(API_URL).origin`.
- **Evidence:** `LoginModal.tsx:190-215` (`// Do NOT do strict origin check...`).
- **Reproduction Steps:** While `LoginModal` is open, any third-party popup/tab with opener reference sends `window.opener.postMessage({ type: 'GOOGLE_AUTH_SUCCESS', token: '...', user: { role: 'owner', ... } }, '*')`.
- **Expected Behavior:** Strictly validate `event.origin === new URL(API_URL).origin` AND `event.source === popupWindowRef`, and use exact `JSON.stringify(clientOrigin)` in `auth.ts` callback script.
- **Actual Behavior:** Any cross-origin window can inject arbitrary tokens and roles into `localStorage`.
- **Recommended Solution:** Enforce strict `event.origin` and `event.source` checks; replace HTML `postMessage` token transfer with short-lived one-time auth code exchange or HttpOnly cookies.
- **Dependencies:** None.
- **Risk of Fixing / Complexity:** Low risk / Low complexity.
- **Validation Criteria:** Messages from non-API origins or non-popup `event.source` are rejected.

### `MH-004` — SSRF + Reflected HTML/XSS Proxy (`gateway/proxy`) & Insecure Iframe Sandbox
- **Classification:** Confirmed vulnerability
- **Module:** Tools Sandbox / API Proxy
- **Affected Files:** `apps/api/src/routes/tools.ts:372-419`, `apps/web/src/components/workspace/SandboxViewer.tsx:107-114`
- **Severity / Priority:** Critical / P0
- **Description:** Unauthenticated `GET /api/v1/tools/gateway/proxy?url=...` has a bypassable IPv4 regex SSRF guard (`[::1]`, `0.0.0.0`, decimal IPs, redirects, DNS rebinding), injects unescaped `<base href="${targetUrl}">`, and serves arbitrary HTML on the API origin (`X-Frame-Options: ALLOWALL`). `SandboxViewer.tsx:112` sets `allow-scripts allow-same-origin`, neutralizing sandbox origin isolation.
- **Root Cause:** Attempting to strip `X-Frame-Options` via a naive server-side HTML proxy without authentication, DNS resolution checks, redirect blocking, or isolated sandbox origin.
- **Evidence:** `tools.ts:381, 399, 412-413`; `SandboxViewer.tsx:112`.
- **Reproduction Steps:** Request `/api/v1/tools/gateway/proxy?url=http://[::1]:4000/api/v1/health` or `http://0.0.0.0:4000/` or host malicious JS on an external page to execute on the API origin.
- **Expected Behavior:** Only authorized users can preview vetted `https://` tool URLs; SSRF protection resolves DNS and blocks private/loopback/link-local/IPv6 ranges and redirects; untrusted HTML is never served as same-origin active content (`sandbox` must not combine `allow-scripts` and `allow-same-origin`).
- **Actual Behavior:** Open SSRF proxy + arbitrary script execution on API origin.
- **Recommended Solution:** Require auth, enforce `https:` + DNS-resolved IP allow/blocklist + `redirect: 'manual'` + response size/timeout caps, remove `allow-same-origin` from `SandboxViewer` (or render direct URL / CSP-sandboxed static domain), and escape `baseTag` or eliminate HTML rewriting.
- **Dependencies:** None.
- **Risk of Fixing / Complexity:** Medium risk (some external tools block iframes natively -> handle fallback "Open in New Tab" cleanly) / Medium-High complexity.
- **Validation Criteria:** Loopback/IPv6/private IPs/redirects return 403; proxy rejects unauthenticated requests; iframe cannot access parent/API origin.

### `MH-005` — Non-Atomic Database Restore Transaction Using `pool.query()`
- **Classification:** Confirmed defect
- **Module:** Admin Backup & Restore
- **Affected Files:** `apps/api/src/routes/admin.ts:404-526`, `apps/api/src/lib/db.ts:21-31`
- **Severity / Priority:** Critical / P0
- **Description:** `POST /api/v1/admin/backups/:backup_id/restore` issues `BEGIN`, `TRUNCATE TABLE ... RESTART IDENTITY CASCADE`, sequential `INSERT`s, and `COMMIT` via `pool.query()` instead of a dedicated `pool.connect()` client. It also omits `sub_category`/`micro_category` and fails to reset `SERIAL` sequences after explicit-ID inserts.
- **Root Cause:** Misunderstanding of `pg.Pool` connection checkout semantics (each `pool.query` may run on a different connection).
- **Evidence:** `admin.ts:424-509` calling `query(...)` from `lib/db.ts:23` (`pool.query`).
- **Reproduction Steps:** Trigger restore under concurrent DB traffic -> `BEGIN` runs on connection A, `TRUNCATE` runs on connection B (auto-committed!), `INSERT` fails or rolls back on connection C, wiping `users`, `ai_tools`, `user_tools`.
- **Expected Behavior:** Acquire `const client = await pool.connect()`, execute `BEGIN`/`TRUNCATE`/batched `INSERT`/`setval`/`COMMIT` on `client`, `ROLLBACK` on error, and `client.release()` in `finally`.
- **Actual Behavior:** Broken transaction atomicity, sequence drift, and missing columns.
- **Recommended Solution:** Refactor restore to use a dedicated `PoolClient`, batch inserts, restore `sub_category`/`micro_category`, reset sequences, and add a pre-restore safety snapshot.
- **Dependencies:** `MH-034` (backup password hash redaction).
- **Risk of Fixing / Complexity:** Medium risk / Medium complexity.
- **Validation Criteria:** Simulated failure mid-restore rolls back all `TRUNCATE`s cleanly on the same PostgreSQL backend PID; post-restore `INSERT` succeeds without PK collision.

### `MH-006` — `Preloader.tsx` Wipes `localStorage` and `sessionStorage` on Mount/Navigation
- **Classification:** Confirmed defect
- **Module:** Frontend Initialization / Auth Persistence
- **Affected Files:** `apps/web/src/components/ui/preloader.tsx:16-28`
- **Severity / Priority:** Critical / P0
- **Description:** `Preloader` executes `localStorage.clear(); sessionStorage.clear();` immediately inside `useEffect`, before checking `session_token` on lines 19–21.
- **Root Cause:** Leftover debugging/reset code left inside `Preloader.tsx`.
- **Evidence:** `preloader.tsx:16-21`.
- **Reproduction Steps:** Any route/component mounting `<Preloader />` wipes `session_token`, `user_role`, theme preferences, `saved_tools_*`, and `idb_fallback_*`.
- **Expected Behavior:** `Preloader` checks session status without destroying browser storage.
- **Actual Behavior:** Destroys all `localStorage` & `sessionStorage` keys and leaves lines 19–28 dead.
- **Recommended Solution:** Remove `localStorage.clear()` and `sessionStorage.clear()` from `Preloader.tsx`.
- **Dependencies:** None.
- **Risk of Fixing / Complexity:** Low risk / Low complexity.
- **Validation Criteria:** Mounting `Preloader` preserves `session_token` and user settings.

### `MH-007` — Startup Crash When VAPID Env Vars Missing & Hardcoded `'fallback_secret'` JWT Key
- **Classification:** Confirmed defect / Confirmed vulnerability
- **Module:** Backend Startup & Auth Middleware
- **Affected Files:** `apps/api/src/routes/push.ts:9-13`, `apps/api/src/middleware/auth.ts:4`, `apps/api/src/routes/admin.ts:12`
- **Severity / Priority:** Critical / P0
- **Description:** `push.ts` calls `webpush.setVapidDetails(..., process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!)` unconditionally at import time, crashing the API if VAPID keys aren't set. Meanwhile `middleware/auth.ts:4` and `admin.ts:12` silently fall back to `'fallback_secret'` if `SESSION_SECRET` is unset.
- **Root Cause:** Unsafe non-null assertions on optional feature env vars (`VAPID_*`) paired with insecure fallback string on critical security secret (`SESSION_SECRET`).
- **Evidence:** `push.ts:9-13`; `middleware/auth.ts:4`; `admin.ts:12`.
- **Reproduction Steps:** Boot `apps/api` without `VAPID_PUBLIC_KEY` -> `web-push` throws and aborts process.
- **Expected Behavior:** Guard `setVapidDetails` with `if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY)` (degrade push gracefully); centralize `SESSION_SECRET` validation to fail fast at startup with zero hardcoded fallback.
- **Actual Behavior:** Server crashes without VAPID; middleware allows forged `'fallback_secret'` tokens if `SESSION_SECRET` is missing.
- **Recommended Solution:** Create centralized validated `config/env.ts` failing fast on `SESSION_SECRET`/`DATABASE_URL` and gracefully disabling optional Web Push when VAPID keys are absent.
- **Dependencies:** None.
- **Risk of Fixing / Complexity:** Low risk / Low complexity.
- **Validation Criteria:** API starts cleanly without VAPID keys (returning 503 on `/push/*`), and refuses startup without `SESSION_SECRET`.

### `MH-008` — Blank Screen on `analytics` and `identities` Dashboard Tabs
- **Classification:** Confirmed defect
- **Module:** Dashboard Navigation
- **Affected Files:** `apps/web/src/components/dashboard/SuperAdminDashboard.tsx:416, 711, 1273-1317`, `apps/web/src/components/dashboard/Overview.tsx:478-479, 585, 594`
- **Severity / Priority:** Critical / P0
- **Description:** `'analytics'` and `'identities'` are valid tabs in `allowedLinks` and `Overview` quick links, and `PlatformAnalytics` / `IdentityManagement` are imported (`L72,75`), yet neither has a render branch in `SuperAdminDashboard.tsx:1273-1308`. Also `about-app`, `manmadhan-movie`, `upload-history` are omitted from `allowedLinks`.
- **Root Cause:** Missing JSX conditional branches during dashboard refactoring.
- **Evidence:** `SuperAdminDashboard.tsx:416, 1273-1317`.
- **Reproduction Steps:** Navigate to `/dashboard#analytics` or `/dashboard#identities` (or click "View Telemetry" / "New Identity" in Overview) -> blank content area.
- **Expected Behavior:** Renders `<PlatformAnalytics />` and `<IdentityManagement />`; all valid nav tabs included in `allowedLinks`.
- **Actual Behavior:** Blank white/dark screen.
- **Recommended Solution:** Add `activeTab === 'analytics'` and `activeTab === 'identities'` render branches (gated for `owner` where appropriate) and sync `allowedLinks` with `navLinks`.
- **Dependencies:** None.
- **Risk of Fixing / Complexity:** Low risk / Low complexity.
- **Validation Criteria:** All sidebar/overview tabs render their respective components and persist across page refresh.

### `MH-009` — Stored/Peer-to-Peer XSS in `CompareTools.tsx` via Socket.IO `compare_verdict_completed`
- **Classification:** Confirmed vulnerability
- **Module:** Compare Engine UI
- **Affected Files:** `apps/web/src/components/dashboard/CompareTools.tsx:174-176, 357, 968`, `apps/api/src/index.ts:324-327`
- **Severity / Priority:** Critical / P0
- **Description:** `CompareTools.tsx:968` renders `dangerouslySetInnerHTML={{ __html: aiVerdict }}` directly from unauthenticated Socket.IO `compare_verdict_completed` events and unescaped `err.message`.
- **Root Cause:** Passing raw HTML over WebSockets and rendering unsanitized HTML in React.
- **Evidence:** `CompareTools.tsx:175, 357, 968`; `index.ts:324-327`.
- **Reproduction Steps:** Connect to Socket.IO, join `'global_compare'`, emit `compare_verdict_completed` with `{ verdictHTML: '<img src=x onerror=alert(document.domain)>' }`.
- **Expected Behavior:** Render structured JSON verdict in React JSX (never raw HTML from sockets or error messages).
- **Actual Behavior:** Arbitrary JS executes in all connected operators' browsers.
- **Recommended Solution:** Return structured JSON from `POST /api/v1/engine/compare` and render via safe React JSX components (preserving exact visual styling), removing `dangerouslySetInnerHTML`.
- **Dependencies:** `MH-002`.
- **Risk of Fixing / Complexity:** Low risk / Medium complexity.
- **Validation Criteria:** Zero `dangerouslySetInnerHTML` in `CompareTools.tsx`; HTML payloads render as escaped text or structured data.

### `MH-010` — IDOR & Privilege Escalation on `user_tools` `PATCH` and `DELETE`
- **Classification:** Confirmed vulnerability
- **Module:** User Tools API
- **Affected Files:** `apps/api/src/routes/user-tools.ts:190-307`
- **Severity / Priority:** Critical / P0
- **Description:** Any authenticated `member` can `PATCH` or `DELETE` any record in `user_tools` (no `created_by`/`owner_id` column or check) and can self-approve tools (`tool_status: 'active'`, `is_featured: true`).
- **Root Cause:** Missing ownership attribution column in `user_tools` and missing field-level RBAC filtering in `PATCH`.
- **Evidence:** `user-tools.ts:190, 250, 254, 291`.
- **Reproduction Steps:** Authenticate as `member`, send `PATCH /api/v1/user-tools/1` with `{"tool_status":"active","is_featured":true}` or `DELETE /api/v1/user-tools/1`.
- **Expected Behavior:** `member`s can only modify/delete their own pending submissions and cannot set `tool_status` or `is_featured`.
- **Actual Behavior:** Any `member` can tamper with or delete all user tools.
- **Recommended Solution:** Add `created_by INTEGER REFERENCES users(id)` to `user_tools`, enforce ownership for `member`, and restrict `tool_status`/`is_featured` updates to `owner`.
- **Dependencies:** DB migration (`MH-026`).
- **Risk of Fixing / Complexity:** Low risk / Medium complexity.
- **Validation Criteria:** Cross-user `PATCH`/`DELETE` by a `member` returns `403 Forbidden`.

### `MH-011` — SSR Blocking in `BootProvider.tsx` & Blocking Font `@import`s
- **Classification:** Confirmed defect (Performance)
- **Module:** App Shell / Initial Render
- **Affected Files:** `apps/web/src/components/providers/BootProvider.tsx:6-22`, `apps/web/src/styles/globals.css:1-2`
- **Severity / Priority:** High / P0 (Top Performance Driver)
- **Description:** `BootProvider` blocks 100% of SSR page output behind a splash screen until `useEffect` sets `mounted = true`, while `globals.css:1-2` uses render-blocking external font `@import`s duplicating `next/font/google`.
- **Root Cause:** Client-mount gate placed at root provider (`AppProviders.tsx:14`) instead of scoping only client-only widgets.
- **Evidence:** `BootProvider.tsx:13-19`; `globals.css:1-2`.
- **Expected Behavior:** Server renders real page content immediately; fonts load via `next/font` without blocking `@import`s.
- **Actual Behavior:** Initial HTML contains only `<img src="/favicon.ico">`.
- **Recommended Solution:** Remove blocking `!mounted` gate from `BootProvider` (after fixing the 3 SSR hydration mismatches in `Home.tsx:493,1319` and `LoginModal.tsx:1300`) and remove duplicate `@import url(...)` lines in `globals.css` (or load via `next/font` preserving font families).
- **Dependencies:** `MH-037` (hydration fixes).
- **Risk of Fixing / Complexity:** Medium risk (must fix hydration mismatches first) / Medium complexity.
- **Validation Criteria:** Initial SSR HTML includes real page content; zero React hydration warnings in console.

### `MH-012` — 7.35 MiB `logo.png` and 479 KB `favicon.ico` Unoptimized Assets
- **Classification:** Confirmed defect (Performance)
- **Module:** Public Assets / Navbar / Home
- **Affected Files:** `apps/web/public/logo.png`, `apps/web/public/favicon.ico`, `apps/web/public/icons/icon-512x512.png`, `apps/web/src/components/layout/Navbar.tsx:89`, `apps/web/src/components/pages/home/Home.tsx:1300`
- **Severity / Priority:** High / P0 (Top Performance Driver)
- **Description:** `logo.png` is 7,709,479 bytes (~7.35 MiB) and `Navbar.tsx:89` renders it with raw `<img>` at ~36px. `favicon.ico` and `icon-512x512.png` are 490,536 bytes (~479 KB) each.
- **Root Cause:** Uncompressed/oversized source PNG/ICO committed directly to `public/`.
- **Evidence:** File size measurements in `evidence/repo-inventory.txt`.
- **Expected Behavior:** Compressed WebP/PNG icons (<30 KB for logo/icons, <15 KB for favicon) and `next/image` usage where appropriate.
- **Actual Behavior:** Every visitor downloads ~8 MB of icon/logo assets.
- **Recommended Solution:** Compress/resize `logo.png`, `favicon.ico`, `icon-512x512.png` losslessly/visually identically and switch `Navbar.tsx:89` to optimized image dimensions.
- **Dependencies:** None.
- **Risk of Fixing / Complexity:** Low risk / Low complexity.
- **Validation Criteria:** Total `public/` image payload < 150 KB while preserving exact visual logo appearance.

### `MH-013` — TypeScript/Runtime Stubs & `SecuritySettings.tsx` Keystroke Re-Fetch Loop
- **Classification:** Confirmed defect
- **Module:** Dashboard Workspace & Security Settings
- **Affected Files:** `apps/web/src/components/dashboard/WorkspacePages.tsx:3085-3087`, `apps/web/src/components/dashboard/CompareTools.tsx:1165-1167`, `apps/web/src/components/dashboard/SecuritySettings.tsx:41-104`
- **Severity / Priority:** Critical / P0
- **Description:** 1) `WorkspacePages.tsx` and `CompareTools.tsx` have leftover `throw new Error('Function not implemented.')` stubs at EOF. 2) `SecuritySettings.tsx:104` puts `[email, username]` in `useEffect` dependencies while calling `setEmail`/`setUsername` inside the effect, firing 2 API requests and resetting inputs on every keystroke! Also calls `owner`-only `/api/v1/admin/audit-logs` for `member`s (403).
- **Root Cause:** Incomplete IDE auto-generated stubs and incorrect `useEffect` dependency array.
- **Evidence:** `WorkspacePages.tsx:3085-3087`; `CompareTools.tsx:1165-1167`; `SecuritySettings.tsx:41-104`.
- **Recommended Solution:** Remove dead stubs; change `SecuritySettings` `useEffect` deps to `[]`; provide a user-scoped audit log endpoint or gate admin audit log fetch to `owner`.
- **Dependencies:** None.
- **Risk of Fixing / Complexity:** Low risk / Low complexity.
- **Validation Criteria:** Typing in Profile inputs triggers 0 network requests; `npm run check-types` / `tsc --noEmit` passes.

---

## P1 — High Issues (`MH-014` – `MH-031`)

| ID | Title | Classification | Primary File(s) | Summary & Solution |
|---|---|---|---|---|
| `MH-014` | **100-Year JWTs & No Token Revocation / `algorithm` Pinning** | Confirmed vulnerability | `auth.ts:64,171,371,437`, `middleware/auth.ts:16` | Replace `'100y'` with short-lived access tokens + refresh/token-version revocation; pin `algorithms: ['HS256']`. |
| `MH-015` | **Weak Default Password (`bcrypt` cost 5) & Fake Invite Expiry** | Confirmed vulnerability / Defect | `admin.ts:78,97`, `InvitationCenter.tsx:135,504` | Enforce unique cryptographically random invite tokens with DB expiry (24h/7d/30d) and cost >= 10 `bcrypt`; stop sharing plaintext creds via `wa.me`. |
| `MH-016` | **Pre-Auth User & Role Enumeration + Dev `mockEmail` Auth Bypass** | Confirmed vulnerability | `auth.ts:86,333`, `admin.ts:199`, `LoginModal.tsx:224,916` | Remove unauthenticated `/check-email` role disclosure & `/admin/check-availability` public access; remove `mockEmail` bypass and mock client ID from client bundle; use `Authorization: Bearer` header for Google userinfo. |
| `MH-017` | **WebGL 10 Hz `getComputedStyle` Polling, Uncancelled RAF & GPU Leaks** | Confirmed defect (Perf) | `background-3d.tsx:233-360`, `CTASection.tsx:53-65` | Replace 100ms `setInterval` with `resolvedTheme` effect; pause RAF when `document.hidden`; dispose `CanvasTexture` & `TorusGeometry`; cancel RAF in `CTASection.tsx`. |
| `MH-018` | **Repeated `?all=true` Fetching + Unvirtualized 1,271+ Lists + Keystroke Search** | Confirmed defect (Perf) | `OfflineProvider.tsx:65`, `WorkspacePages.tsx` (7 views), `CompareTools.tsx:73,221`, `AIToolsRegistry.tsx:310`, `BulkImportTools.tsx:363` | Paginate server queries; share cached React context across workspace views; debounce search (300ms); fix `CompareTools` socket room deps; offload JSON parse / paginate lists. |
| `MH-019` | **Socket.IO Cluster Telemetry Storm & Fake `Math.random()` Metrics** | Confirmed defect (Perf) | `index.ts:181-191,344-368`, `lib/realtime.ts:31-33,148,190,229-254` | Stop running 4 queries per socket connect & 6 queries/12s globally; emit room-scoped updates only when subscribers exist; remove `Math.random()` jitter; ensure timer survives Worker 1 restart. |
| `MH-020` | **Global `socket.off(event)` Strips Sibling Listeners Across Dashboard** | Confirmed defect | `SuperAdminDashboard.tsx:337`, `Overview.tsx:402`, `Analytics.tsx:238`, `SystemStatus.tsx:101`, `AuditLog.tsx:38`, `BackupRecovery.tsx:38`, `IdentityManagement.tsx:314`, `WorkspacePages.tsx:2612` | Always pass the exact callback function reference to `socket.off(event, handler)`. |
| `MH-021` | **Frontend-Backend Tool Schema Mismatch (`website_url`, `pricing_type`, etc.)** | Confirmed defect | `BulkImportTools.tsx:134-182`, `AddTools.tsx:9,142`, `ToolManagement.tsx:592`, `AIToolsRegistry.tsx:164`, `tools.ts:98,268,439` | Normalize field aliases on API/UI (`url`/`website_url`, `pricing_model`/`pricing_type`, `model_version`/`ai_model_used`, `platform_type`/`platform_support`, `is_featured`/`featured`) and remove conflicting template keys. |
| `MH-022` | **Sequential N+1 Bulk Import & Express 100 KB Payload Limit Mismatch** | Confirmed defect (Perf/Func) | `tools.ts:97-246`, `app.ts:53`, `BulkImportTools.tsx:222` | Batch SQL upserts (`UNNEST` / multi-row `INSERT ... ON CONFLICT`), validate `file.size`, and configure an explicit body limit on the bulk route only. |
| `MH-023` | **`user_tools` Broken in `ToolDetails`, `CompareTools`, `MyRegistry` & Role Filters** | Confirmed defect | `ToolDetails.tsx:68`, `CompareTools.tsx:332`, `compare.ts:36`, `MyRegistry.tsx:75`, `AIToolsRegistry.tsx:147,269` | Support `user_tools` lookup in details/compare; fix `MyRegistry` pagination; fix `'admin'`/`'user'` vs `'owner'`/`'member'` filter mismatch. |
| `MH-024` | **Case-Sensitive Role Drift (`'Owner'`/`'Member'` vs `'owner'`/`'member'`)** | Confirmed defect / Vulnerability | `admin.ts:76,258,306`, `EditIdentityView.tsx:189`, `InvitationCenter.tsx:145`, `IdentityManagement.tsx:67` | Enforce lowercase `'owner'` \| `'member'` enum in API validation and UI dropdowns; normalize role comparisons server-side. |
| `MH-025` | **Unvalidated `javascript:` Tool URLs & Missing `noopener`** | Confirmed vulnerability | `WorkspacePages.tsx:363,1225`, `AIToolsRegistry.tsx:406`, `ToolManagement.tsx:456`, `AddTools.tsx:821`, `MyRegistry.tsx:406`, `ToolDetails.tsx:360`, `UploadHistory.tsx:226` | Enforce strict `^https?://` URL sanitizer helper before rendering `<a href>` or calling `window.open(..., '_blank', 'noopener,noreferrer')`. |
| `MH-026` | **Missing DB Schema Migrations (`prisma/schema.prisma` Empty; `sub_category` Drift)** | Confirmed defect | `apps/api/prisma/schema.prisma`, `import-fixed-schema.ts:19`, `tools.ts:199,331`, `admin.ts:160,445` | Author canonical versioned SQL/Prisma schema covering all 10 tables, indexes, and FKs; align `sub_category`/`micro_category` on `user_tools` and `admin.ts`. |
| `MH-027` | **Unauthenticated `/push/subscribe` & `/unsubscribe` + Worker Memory Fallback** | Confirmed vulnerability / Defect | `apps/api/src/routes/push.ts:24-60` | Add `authorize(['owner', 'member'])`, bind `username` from JWT, and remove non-shared per-worker `memorySubscriptions`. |
| `MH-028` | **Client-Side-Only App Lock PIN & Offline Auth Storage Weaknesses** | Confirmed vulnerability | `AppLockOverlay.tsx:24-140`, `AppSettings.tsx:145`, `offlineCache.ts:48,91-121` | Hash/salt App Lock PIN, add attempt lockout, fail closed on invalid config; add TTL/salted PBKDF2 or remove cached JWT reuse in offline auth. |
| `MH-029` | **Unencrypted `ssl: { rejectUnauthorized: false }` & `pg.Pool` Exhaustion Risk** | Confirmed vulnerability / Perf | `apps/api/src/lib/db.ts:10-16` (+ seed scripts), `config/database.ts` | Enforce proper TLS verification in prod, lower `connectionTimeoutMillis` to 5s, bound `max` pool size per worker, remove dead `config/database.ts`. |
| `MH-030` | **Service Worker `/manifest.json` 404 & Cross-User API Caching Risk** | Confirmed defect / Vulnerability | `apps/web/public/sw.js:13,61-64` | Update `SHELL_ASSETS` to `/manifest.webmanifest`; never cache authenticated `Authorization` API responses in shared SW `API_CACHE`. |
| `MH-031` | **Broken `AppSettings` Mobile Save, `Profile` Ping, `SystemStatus` Sync & `AddTools` Dup Check** | Confirmed defect | `AppSettings.tsx:565,647`, `Profile.tsx:72-82`, `SystemStatus.tsx:107`, `AddTools.tsx:142,362` | Add mobile Save button; fix `Profile` to emit `ping_heartbeat` + cleanup; fix `SystemStatus` to emit `request_telemetry`; fix `AddTools` URL search & `website_url` filter. |

---

## P2 — Medium Issues (`MH-032` – `MH-040`)

| ID | Title | Classification | Primary File(s) | Summary |
|---|---|---|---|---|
| `MH-032` | **Unused Heavy Dependencies & `@types/express` v5/v4 Type Mismatch** | Technical debt | `apps/api/package.json` | 7 unused API deps (`langchain`, `@langchain/*`, `@prisma/*`, `bullmq`, `ioredis`), unused `morgan`, and `@types/express: ^5.0.0` with `express: ^4.21.2`. |
| `MH-033` | **Dependabot Security & Dependency Updates Pending (8 Branches)** | Potential vulnerability | `package-lock.json`, `apps/web/package.json`, `apps/api/package.json` | `next` 16.2.6 -> 16.4.5, `express` 4.22.2 -> 4.22.3, `qs`, `body-parser`, `hono`, `fast-uri`, `zod`/`shadcn`, `postcss-selector-parser`. |
| `MH-034` | **Backup Snapshots Store & Download `users.passkey` Hashes + Ignore `type`** | Potential vulnerability / Defect | `apps/api/src/routes/admin.ts:348-396, 528-566` | Exclude/redact `passkey` from downloadable snapshots or encrypt payloads; honor `type` scope. |
| `MH-035` | **CORS Always Allows `localhost:3000` & Dead Legacy Redirects (`/auth/denied`, `/not-found-matrix`)** | Environmental issue / Defect | `apps/api/src/app.ts:28-35, 109-117`, `turbo.json` | Restrict `localhost:3000` to non-production; map redirects to actual frontend routes; update `turbo.json` env list. |
| `MH-036` | **`SavedTools`, `Collections`, `FeatureFlags`, `PlatformSettings`, `Notepad`, `Games` Not Persisted to DB** | Missing functionality | `WorkspacePages.tsx`, `FeatureFlags.tsx`, `PlatformSettings.tsx`, `NotepadWidget.tsx`, `HubGames.tsx` | All store state in `localStorage` or ephemeral React state; `PlatformSettings` fires fake global push alerts. |
| `MH-037` | **SSR Hydration Mismatches, 1s Dashboard Re-Renders & `parseInt("1,234")` Truncation** | Confirmed defect | `Home.tsx:493,1319`, `LoginModal.tsx:1300`, `Overview.tsx:54,337`, `Analytics.tsx:18,220` | Replace `Math.random()` / `new Date()` / `localStorage` in render; localize clock state; parse comma-formatted numbers (`Number(val.replace(/,/g, ''))`). |
| `MH-038` | **Missing A11y Semantics, Nested Interactive Elements & Light-Theme Contrast Bugs** | Confirmed defect (UI/a11y) | `LoginModal.tsx`, `NotepadWidget.tsx`, `ToastContext.tsx`, `ConfirmModal.tsx`, `CustomDropdown.tsx`, `AuditLog.tsx`, `SecurityLog.tsx` | Add `role="dialog"`, `aria-modal`, `aria-label`, Escape handlers; fix nested `<button>`s; scope `CustomDropdown` `layoutId`; fix light-mode text contrast. |
| `MH-039` | **`GET /api/v1/tools` Ignores `pricing`/`featured`, Unencoded Query Params & Cache Not Invalidated** | Confirmed defect | `apps/api/src/routes/tools.ts:15`, `categories.ts`, `ToolManagement.tsx:96`, `CompareTools.tsx:73` | Implement `pricing` and `featured` filters; `encodeURIComponent` params; invalidate `globalCache` on mutations. |
| `MH-040` | **Zero Automated Test Suite & `only-warn` Masking ESLint Errors** | Technical debt | `packages/eslint-config/base.js:25`, `package.json:9`, `apps/*/tsconfig.json` | Zero tests in repo; `eslint-plugin-only-warn` turns errors into warnings; `check-types` script missing in apps; TS configs don't extend `@repo/typescript-config`. |

---

## P3 — Low Issues (`MH-041` – `MH-045`)

| ID | Title | Classification | Primary File(s) | Summary |
|---|---|---|---|---|
| `MH-041` | **Stray Broken Migration/Scratch Scripts & Hardcoded Paths** | Technical debt | `apps/web/update_*.js` (9 files), `apps/web/replace-*.ts`, `apps/web/scratch_copy.js`, `apps/api/replace-backend.ts`, `import-fixed-schema.ts:24`, `seed-new.ts:65` | Remove or archive one-off scripts with syntax errors and hardcoded local paths (`d:\manmadhans-hub\...`). |
| `MH-042` | **Duplicate / Empty / Dead Frontend Components & Unimplemented Routes** | Technical debt | `Footer.tsx` (0 bytes), `components/Toast.tsx`, `custom-cursor.tsx`, `app/error/404`, `sections/home/*` (12 unused), `Home.tsx` dead links, `booting-screen` `/playstore.png` 404 | Clean up dead duplicates, fix `/playstore.png` 404, deduplicate `LoginModal` mount between `Navbar.tsx` and `Home.tsx`. |
| `MH-043` | **`HubGames.tsx` AudioContext Leak & Broken Snake High Score** | Confirmed defect | `apps/web/src/components/dashboard/HubGames.tsx:13-34, 196-204, 729-758, 937` | Reuse single `AudioContext`, fix stale `score` closure in Snake, fix `NeuralLinkMatch` state mutation & `QuantumRPS` interval cleanup. |
| `MH-044` | **External Third-Party Telemetry/Icon Leakage & Missing `CORS` / Offline Fallbacks** | Technical debt | `SuperAdminDashboard.tsx:489` (`ipapi.co`), `ErrorPage.tsx:33` (`vercel.app/noise.svg`), `WorkspacePages.tsx:216` (`icon.horse`), `Home.tsx:88` (`google.com/s2/favicons`), `UploadHistory.tsx:40` (CSV formula injection) | Eliminate external `ipapi.co` & offline-breaking `noise.svg`; neutralize CSV formula prefixes (`=`, `+`, `-`, `@`). |
| `MH-045` | **`guide/page.tsx` & `README.md` Document Unbuilt Features (RAG, Drizzle, Meilisearch, Graveyard)** | Technical debt | `apps/web/src/app/guide/page.tsx`, `README.md` | Documentation describes Drizzle ORM, Meilisearch, Cloudinary, GPT Auto-Tag Agent, Tool Graveyard, and BullMQ health checks that do not exist in the codebase. |
