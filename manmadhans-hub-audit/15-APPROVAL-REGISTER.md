# 15 — Phase 2 Approval Gate Register

> [!IMPORTANT]
> **STOP & WAIT FOR EXPLICIT HUMAN APPROVAL.**  
> Per Phase 1 rules, **no code, schema, dependency, or config changes have been made**. Please review this register and specify which priority tiers (`P0`, `P1`, `P2`, `P3`) or specific Issue IDs (`MH-001`–`MH-045`) are authorized for Phase 3 remediation on a dedicated branch.

---

## P0 — Critical (Immediate Action Required)

| Issue ID | Title | Proposed Action | Target Module(s) |
|---|---|---|---|
| `MH-001` | Unauthenticated ATO via `POST /api/v1/auth/auto-recover` returning password in HTTP JSON | **Fix** | `apps/api/src/routes/auth.ts`, `LoginModal.tsx` |
| `MH-002` | Completely unauthenticated Socket.IO server (session dump, force-logout, log forgery, global push spam) | **Fix** | `apps/api/src/index.ts`, `lib/socket.ts`, `apps/web/src/lib/socket.ts` |
| `MH-003` | `LoginModal.tsx` disables `postMessage` origin & source validation for Google OAuth | **Fix** | `apps/web/src/components/auth/LoginModal.tsx`, `auth.ts` |
| `MH-004` | SSRF + HTML/XSS proxy (`/tools/gateway/proxy`) & `allow-scripts allow-same-origin` iframe | **Fix** | `apps/api/src/routes/tools.ts`, `SandboxViewer.tsx` |
| `MH-005` | Non-atomic DB restore using `pool.query('BEGIN')` across pooled connections + missing sequence reset | **Fix** | `apps/api/src/routes/admin.ts` |
| `MH-006` | `Preloader.tsx` runs `localStorage.clear()` and `sessionStorage.clear()` on mount | **Fix** | `apps/web/src/components/ui/preloader.tsx` |
| `MH-007` | `push.ts` crashes startup when VAPID unset; `middleware/auth.ts` & `admin.ts` fallback to `'fallback_secret'` | **Fix** | `apps/api/src/routes/push.ts`, `middleware/auth.ts`, `admin.ts` |
| `MH-008` | `SuperAdminDashboard.tsx` renders blank screen on `analytics` and `identities` tabs | **Fix** | `apps/web/src/components/dashboard/SuperAdminDashboard.tsx` |
| `MH-009` | Peer-to-peer XSS via `dangerouslySetInnerHTML` in `CompareTools.tsx` fed by Socket.IO | **Fix** | `apps/web/src/components/dashboard/CompareTools.tsx`, `routes/compare.ts` |
| `MH-010` | `user_tools` `PATCH` & `DELETE` lack ownership check (any `member` can alter/approve/delete any tool) | **Fix** | `apps/api/src/routes/user-tools.ts`, DB schema |
| `MH-011` | `BootProvider.tsx` blocks 100% SSR output + render-blocking CSS `@import` fonts in `globals.css` | **Optimize** | `BootProvider.tsx`, `globals.css` |
| `MH-012` | Oversized 7.35 MiB `logo.png` & 479 KB `favicon.ico` / `icon-512x512.png` assets | **Optimize** | `apps/web/public/*`, `Navbar.tsx` |
| `MH-013` | Leftover EOF `throw new Error` stubs & `SecuritySettings.tsx` keystroke-triggered API re-fetch loop | **Fix** | `WorkspacePages.tsx`, `CompareTools.tsx`, `SecuritySettings.tsx` |

---

## P1 — High

| Issue ID | Title | Proposed Action | Target Module(s) |
|---|---|---|---|
| `MH-014` | `100y` JWT lifetimes with no server-side revocation or `algorithm` pinning | **Fix** | `auth.ts`, `middleware/auth.ts` |
| `MH-015` | Hardcoded `'Welcome@123'` invite password (`bcrypt` cost 5) & fake expiry selector | **Fix** | `admin.ts`, `InvitationCenter.tsx` |
| `MH-016` | Pre-auth user/role enumeration (`/check-email`, `/check-availability`) & dev `mockEmail` bypass | **Fix** | `auth.ts`, `admin.ts`, `LoginModal.tsx` |
| `MH-017` | `Background3D` 10 Hz `getComputedStyle` polling + WebGL disposal leaks + `CTASection` uncancelled RAF | **Optimize** | `background-3d.tsx`, `CTASection.tsx` |
| `MH-018` | Repeated `?all=true` full-table fetches, unvirtualized 1,271+ lists, sync `localStorage` JSON, keystroke search | **Optimize** | `OfflineProvider.tsx`, `WorkspacePages.tsx`, `CompareTools.tsx`, `AIToolsRegistry.tsx`, `BulkImportTools.tsx` |
| `MH-019` | Socket.IO 12s DB storm (6 queries), 4 queries on connect, & fake `Math.random()` telemetry | **Optimize** | `apps/api/src/index.ts`, `lib/realtime.ts` |
| `MH-020` | Global `socket.off(event)` without handler reference strips sibling component listeners | **Fix** | `SuperAdminDashboard.tsx`, `Overview.tsx`, `Analytics.tsx`, `SystemStatus.tsx`, `AuditLog.tsx`, `BackupRecovery.tsx`, `IdentityManagement.tsx`, `WorkspacePages.tsx` |
| `MH-021` | Frontend-backend schema field mismatches (`website_url`, `pricing_type`, `ai_model_used`, `platform_support`, `featured`) | **Fix** | `BulkImportTools.tsx`, `AddTools.tsx`, `ToolManagement.tsx`, `AIToolsRegistry.tsx`, `tools.ts` |
| `MH-022` | Sequential N+1 bulk import SQL loop + Express 100 KB body limit rejecting advertised 50 MB imports | **Optimize** | `apps/api/src/routes/tools.ts`, `app.ts`, `BulkImportTools.tsx` |
| `MH-023` | `user_tools` broken in `ToolDetails` & `CompareTools`; `MyRegistry` capped at 30; broken role filters | **Fix** | `ToolDetails.tsx`, `CompareTools.tsx`, `compare.ts`, `MyRegistry.tsx`, `AIToolsRegistry.tsx` |
| `MH-024` | Case-sensitive `'Owner'`/`'Member'` vs `'owner'`/`'member'` role bypass & missing API role validation | **Fix** | `admin.ts`, `EditIdentityView.tsx`, `InvitationCenter.tsx`, `IdentityManagement.tsx` |
| `MH-025` | Unsanitized `javascript:` tool URLs in `<a href>` / `window.open` without `noopener` | **Fix** | `WorkspacePages.tsx`, `AIToolsRegistry.tsx`, `ToolManagement.tsx`, `AddTools.tsx`, `MyRegistry.tsx`, `ToolDetails.tsx`, `UploadHistory.tsx` |
| `MH-026` | Missing DB DDL/migrations (`prisma/schema.prisma` empty) & `sub_category`/`micro_category` drift | **Refactor** | `apps/api/prisma/schema.prisma` / SQL migrations, `tools.ts`, `user-tools.ts`, `admin.ts` |
| `MH-027` | Unauthenticated `/push/subscribe` & `/unsubscribe` + non-shared per-worker memory fallback | **Fix** | `apps/api/src/routes/push.ts` |
| `MH-028` | Plaintext App Lock PIN in `localStorage` & unsalted SHA-256 offline credential / `100y` JWT cache | **Fix** | `AppLockOverlay.tsx`, `AppSettings.tsx`, `offlineCache.ts`, `LoginModal.tsx` |
| `MH-029` | `ssl: { rejectUnauthorized: false }` & unbounded cluster `pg.Pool` connections | **Fix** | `apps/api/src/lib/db.ts`, `config/database.ts` |
| `MH-030` | Service Worker `/manifest.json` 404 & caching authenticated API responses | **Fix** | `apps/web/public/sw.js` |
| `MH-031` | Broken `AppSettings` mobile Save, `Profile` ping (`ping_heartbeat`), `SystemStatus` sync, & `AddTools` dup check | **Fix** | `AppSettings.tsx`, `Profile.tsx`, `SystemStatus.tsx`, `AddTools.tsx` |

---

## P2 — Medium

| Issue ID | Title | Proposed Action | Target Module(s) |
|---|---|---|---|
| `MH-032` | 7 unused API dependencies (`langchain`, `prisma`, `bullmq`, `ioredis`), unused `morgan`, & `@types/express` v5 mismatch | **Upgrade / Refactor** | `apps/api/package.json`, `app.ts` |
| `MH-033` | 8 Dependabot security/version updates (`next` 16.4.5, `express` 4.22.3, `qs`, `body-parser`, `hono`, `fast-uri`, `zod`/`shadcn`) | **Upgrade** | `package.json` / `package-lock.json` |
| `MH-034` | Backup snapshots store & download `users.passkey` hashes + ignore `type` scope | **Fix** | `apps/api/src/routes/admin.ts` |
| `MH-035` | `localhost:3000` always in CORS; broken `/auth/denied` & `/not-found-matrix` redirects; stale `turbo.json` env | **Fix** | `apps/api/src/app.ts`, `turbo.json` |
| `MH-036` | `SavedTools`, `Collections`, `FeatureFlags`, `PlatformSettings`, `Notepad`, `Games` `localStorage`-only / stubbed | **Refactor / Monitor** | `WorkspacePages.tsx`, `FeatureFlags.tsx`, `PlatformSettings.tsx`, `NotepadWidget.tsx`, `HubGames.tsx` |
| `MH-037` | SSR hydration mismatches, 1s dashboard re-renders, & `parseInt("1,234")` comma truncation | **Fix** | `Home.tsx`, `LoginModal.tsx`, `Overview.tsx`, `Analytics.tsx` |
| `MH-038` | A11y modal/keyboard/ARIA gaps, invalid nested `<button>`s, & light-theme text contrast defects | **Fix** | `LoginModal.tsx`, `NotepadWidget.tsx`, `ToastContext.tsx`, `ConfirmModal.tsx`, `CustomDropdown.tsx`, `AuditLog.tsx`, `SecurityLog.tsx` |
| `MH-039` | `GET /api/v1/tools` ignores `pricing`/`featured`, unencoded query params, & stale `globalCache` | **Fix** | `tools.ts`, `categories.ts`, `ToolManagement.tsx`, `CompareTools.tsx` |
| `MH-040` | Zero automated tests; `eslint-plugin-only-warn` hides errors; missing `check-types` scripts | **Upgrade / Fix** | `packages/eslint-config/base.js`, `apps/*/package.json`, new test suite |

---

## P3 — Low

| Issue ID | Title | Proposed Action | Target Module(s) |
|---|---|---|---|
| `MH-041` | Stray broken codemod/scratch scripts (`apps/web/update_*.js`, `replace-*.ts`) & hardcoded paths | **Refactor** | `apps/web/update_*.js`, `replace-*.ts`, `import-fixed-schema.ts` |
| `MH-042` | Empty `Footer.tsx`, unused `Toast.tsx`, duplicate `LoginModal` mount, missing `/playstore.png` | **Fix / Refactor** | `Footer.tsx`, `Toast.tsx`, `Navbar.tsx`, `Home.tsx`, `booting-screen/*` |
| `MH-043` | `HubGames.tsx` `AudioContext` leak, broken Snake high score, & `NeuralLinkMatch` mutation bug | **Fix** | `apps/web/src/components/dashboard/HubGames.tsx` |
| `MH-044` | External `ipapi.co` / `vercel.app/noise.svg` / unencoded favicon calls & CSV formula injection | **Fix** | `SuperAdminDashboard.tsx`, `ErrorPage.tsx`, `UploadHistory.tsx` |
| `MH-045` | `guide/page.tsx` & `README.md` describe unbuilt architecture (RAG, Drizzle, Meilisearch, Graveyard) | **No action / Monitor** | `apps/web/src/app/guide/page.tsx`, `README.md` *(defer until feature roadmap confirmed)* |

---

### Approval Prompt

Reply with your authorization decision:
- `Approve P0` (or `Approve P0 + P1`, `Approve All`, or specific IDs like `Approve MH-001, MH-002, ...`)
- Any scope exclusions or additional constraints before Phase 3 begins.
