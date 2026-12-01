# 14 — Prioritized Upgrade & Remediation Plan

> [!IMPORTANT]
> **UI Preservation Mandate:** All remediation steps below strictly preserve the existing ManMadhan's Hub visual design, layout, typography, colors, animations, and navigation structure. No execution may start until explicit Phase 2 human approval is granted.

---

## Phase 3A — P0 Emergency Security, Crash & Data Integrity Fixes
1. **Disable / Replace `/api/v1/auth/auto-recover` (`MH-001`):** Remove plaintext `recoveryPassword` from HTTP responses; require verified out-of-band reset tokens or admin-initiated resets.
2. **Authenticate & Scope Socket.IO (`MH-002`, `MH-020`):** Enforce JWT handshake verification (`io.use`), join `role:owner` / `user:<id>` rooms, remove unauthenticated `client_security_alert` / `client_audit_log` / `client_trigger_notification`, verify ownership on `revoke_session`, and fix all `socket.off(event, handler)` calls.
3. **Lock Down `LoginModal.tsx` Google OAuth `postMessage` (`MH-003`):** Enforce `event.origin` & `event.source` checks; replace HTML `postMessage` token handoff where possible.
4. **Harden `/tools/gateway/proxy` & `SandboxViewer.tsx` (`MH-004`):** Require auth, validate DNS-resolved IPs (block IPv4/IPv6 loopback/private/link-local & redirects), escape `<base>`, and remove `allow-same-origin` when `allow-scripts` is set.
5. **Fix `CompareTools.tsx` XSS (`MH-009`):** Replace `dangerouslySetInnerHTML` + Socket HTML relay with structured JSON verdict rendered in safe React JSX.
6. **Fix Atomic DB Restore (`MH-005`) & `user_tools` IDOR (`MH-010`):** Use dedicated `pool.connect()` client for `BEGIN`/`TRUNCATE`/batched `INSERT`/`setval`/`COMMIT`; add `created_by` ownership & RBAC checks on `user_tools`.
7. **Fix Startup Crashes & JWT Secret Consistency (`MH-007`):** Guard `webpush.setVapidDetails` cleanly when VAPID env vars are unset; remove `'fallback_secret'` from `middleware/auth.ts` & `admin.ts`.
8. **Fix `Preloader.tsx` Storage Wipe (`MH-006`), Blank Dashboard Tabs (`MH-008`), & EOF/Loop Bugs (`MH-013`):** Remove `localStorage.clear()`, render `analytics` & `identities` tabs in `SuperAdminDashboard`, delete EOF `throw new Error` stubs, and fix `SecuritySettings` `[email, username]` loop.
9. **Fix Primary Lag Drivers (`MH-011`, `MH-012`):** Compress `logo.png` (7.35 MiB -> <30 KB) & `favicon.ico` (479 KB -> <15 KB); fix hydration mismatches (`Home.tsx`, `LoginModal.tsx`) so `BootProvider` no longer blocks SSR; remove blocking `@import` font URLs.

## Phase 3B — P1 Performance, Schema & Auth Hardening
1. **Auth & Token Hardening (`MH-014`, `MH-015`, `MH-016`, `MH-024`, `MH-027`, `MH-028`):** Reduce JWT TTL (e.g., `15m`–`24h` + refresh/token-version revocation), raise `bcrypt` cost >= 10, implement real expiring invite tokens, remove pre-auth role/user enumeration & dev `mockEmail` bypass, enforce lowercase `'owner'`/`'member'` enum, authenticate `/push/*`, and harden App Lock & offline auth TTL.
2. **Frontend & Backend Performance (`MH-017`, `MH-018`, `MH-019`, `MH-022`):** Remove 10 Hz `getComputedStyle` polling & dispose Three.js textures/geometries; cancel RAF in `CTASection`; share one paginated tools cache across `WorkspacePages`; debounce search (300ms); remove `Math.random()` telemetry & stop 12s global DB storms; batch bulk SQL imports.
3. **Database & API Contract Unification (`MH-021`, `MH-023`, `MH-026`, `MH-029`, `MH-030`, `MH-031`, `MH-039`):** Write canonical schema/migrations + indexes (`pg_trgm` GIN, B-tree indexes), unify `website_url`/`url` & `pricing_type`/`pricing_model` contracts, support `user_tools` in `ToolDetails`/`CompareTools`, fix `MyRegistry` pagination & role filters, fix `sw.js` `/manifest.webmanifest` & auth cache exclusion, fix `AppSettings` mobile Save, `Profile` heartbeat, and `SystemStatus` sync.

## Phase 3C — P2 Maintainability, Dependency & Testing Upgrades
1. **Dependencies & Tooling (`MH-032`, `MH-033`, `MH-040`):** Remove 7 unused API deps (`langchain`, `prisma`, `bullmq`, `ioredis`), align `@types/express` to `^4.17.21`, apply Dependabot security bumps (`next` 16.4.5, `express` 4.22.3, `qs`, `body-parser`, etc.), remove `eslint-plugin-only-warn`, add `check-types` scripts, and add Vitest/Supertest + Playwright test suites.
2. **Persistence & A11y Polish (`MH-034`–`MH-038`):** Redact `passkey` from backup downloads, restrict `localhost:3000` CORS to dev, persist `SavedTools`/`Collections`/`FeatureFlags` (or mark clearly), fix modal `role="dialog"` / keyboard nav / light-theme contrast.

## Phase 3D — P3 Cleanup
- Archive/remove stray `update_*.js` / `replace-*.ts` scripts (`MH-041`), clean up dead `Footer.tsx`/unused `Toast.tsx`/404 `/playstore.png` (`MH-042`), fix `HubGames` leaks (`MH-043`), remove `ipapi.co` / external `noise.svg` (`MH-044`), and align `guide/page.tsx` & `README.md` (`MH-045`).
