# 02 — Repository & Architecture Inventory

**Repository:** `https://github.com/MK-1603/manmadhans-hub`  
**Branch:** `main` | **Commit SHA:** `064051fb23e8aedf335d4f43d111db1206d9fabf`

---

## 1. Monorepo Structure

Root workspace uses **npm workspaces** (`npm@11.12.1` declared, `v10.8.2` installed locally; Node `v20.18.0`) + **Turborepo** (`^2.9.12`).

| Workspace / Path | Role | Tech Stack | Source Volume |
|---|---|---|---|
| `apps/web` | Frontend Portal & Dashboard PWA | Next.js `16.2.6`, React `19.2.4`, Tailwind CSS `v4`, Framer Motion `12.38.0`, Three.js `0.184.0`, Socket.IO Client `4.8.3`, `@base-ui/react`, `lucide-react` | 99 files (`30,249` lines) |
| `apps/api` | Express API & Socket.IO Server | Node.js ESM (`tsx`), Express `^4.21.2`, `pg` `^8.13.1`, Socket.IO `^4.8.1` (`@socket.io/sticky`, `@socket.io/cluster-adapter`), `jsonwebtoken`, `bcrypt`, `passport-google-oauth20`, `web-push`, `helmet` | 31 files (`4,158` lines) |
| `packages/eslint-config` | Shared ESLint Flat Configs | ESLint 9, `typescript-eslint`, `eslint-plugin-only-warn` | 5 files |
| `packages/typescript-config` | Shared TSConfigs (Unused by apps) | TypeScript 5.9.2 base/nextjs/react-library JSONs | 4 files |
| Root Files | Spec docs, seed schema JSON, stray scripts | `AI_Tools_Schema_Fixed.json` (5.37 MB), 3 spec `.md` files (~338 KB total) | 10+ files |

---

## 2. Frontend Application Inventory (`apps/web`)

### Pages & Routes (`apps/web/src/app/`)
| Route | File | Rendering / Purpose |
|---|---|---|
| `/` | `app/page.tsx` | Public landing page (`Home.tsx`) |
| `/login` | `app/login/page.tsx` | Renders `Home.tsx` (duplicate entry) |
| `/dashboard` | `app/dashboard/page.tsx` | Main authenticated portal (`SuperAdminDashboard.tsx`) |
| `/explore` | `app/explore/page.tsx` | Public/client-side category & tool explorer |
| `/guide` | `app/guide/page.tsx` | Static 18-section User Station Guide (describes planned V1 spec features) |
| `/account-not-found` | `app/account-not-found/page.tsx` | 403 unauthorized Google account notice |
| `/error/403` | `app/error/403/page.tsx` | 403 error page |
| `/error/404` | `app/error/404/page.tsx` | 404 error page (duplicates `app/not-found.tsx`) |
| `/error/offline` | `app/error/offline/page.tsx` | Offline fallback error page |
| `/manifest.webmanifest` | `app/manifest.ts` | Next.js dynamic PWA Web App Manifest |

### Component Modules (`apps/web/src/components/`)
- **Providers & Chrome (`providers/`, `layout/`):** `AppProviders.tsx`, `OfflineProvider.tsx`, `BootProvider.tsx`, `Navbar.tsx`, `Footer.tsx` (0 bytes), `Toast.tsx` (unused).
- **Auth (`auth/`):** `LoginModal.tsx` (1,814 lines — email check, passkey login, recovery, reset, profile onboarding, Google OAuth + dev mock).
- **Landing & Boot Screens (`pages/`, `sections/home/`):** `Home.tsx` (1,386 lines), `DesktopBootingScreen.tsx`, `MobileBootingScreen.tsx`, `IOSBootloader.tsx`, `WelcomePwaScreen.tsx`, `windows-hello/WindowsHelloScreen.tsx`, `windows-setup/WindowsHelloScreen.tsx`, plus 13 `sections/home/*` modules (12 unused on `/`).
- **Dashboard (`dashboard/` — 32 files):** `SuperAdminDashboard.tsx`, `Overview.tsx`, `Analytics.tsx`, `SystemStatus.tsx`, `AuditLog.tsx`, `SecurityLog.tsx`, `BackupRecovery.tsx`, `FeatureFlags.tsx`, `AppLockOverlay.tsx`, `AppSettings.tsx`, `PlatformSettings.tsx`, `SecuritySettings.tsx`, `WorkspacePages.tsx` (3,089 lines: `SearchAITools`, `ExploreCategories`, `CategoryToolsView`, `SavedTools`, `MyCollections`, `ExploreTools`, `DailyAITools`), `AIToolsRegistry.tsx`, `MyRegistry.tsx`, `ToolDetails.tsx`, `ToolManagement.tsx`, `CompareTools.tsx`, `AddTools.tsx`, `AddToolModal.tsx`, `EditToolModal.tsx`, `BulkImportTools.tsx`, `CategoryManagement.tsx`, `IdentityManagement.tsx`, `EditIdentityView.tsx`, `InvitationCenter.tsx`, `Profile.tsx`, `NotificationCenter.tsx`, `NotepadWidget.tsx`, `HubGames.tsx`, `ManmadhanMovie.tsx`, `UploadHistory.tsx`, `AboutApp.tsx`, `ToastContext.tsx`, `ConfirmModal.tsx`, `CustomDropdown.tsx`.
- **Workspace & UI (`workspace/`, `ui/`):** `SandboxViewer.tsx`, `background-3d.tsx`, `preloader.tsx`, `custom-cursor.tsx`, `cursor/*`, `button*.tsx`, `premium-card.tsx`, `theme-toggle.tsx`, `AnimatedSection.tsx`, `ErrorPage.tsx`.

---

## 3. Backend Application Inventory (`apps/api`)

### Core Modules
- **Cluster & Gateway (`src/index.ts`):** Node `cluster` primary + `@socket.io/sticky` round-robin load balancer; worker processes run HTTP server (`app.ts`) + Socket.IO server (`lib/socket.ts`) + `@socket.io/cluster-adapter`. Worker 1 runs a 12-second `setTimeout` telemetry loop (`startStatsEmitter`).
- **Express App (`src/app.ts`):** `trust proxy: 1`, `cors`, `helmet` (CSP & COOP disabled), `compression`, `express.json()`, `express.urlencoded()`, `passport.initialize()`, custom console request logger, health routes (`/`, `/api/v1`, `/api/v1/health`), legacy `/login` redirect, 404 handler, `errorHandler`.
- **Database (`src/lib/db.ts`, `src/config/database.ts`):** `pg.Pool` with `connectionTimeoutMillis: 30000` (note `config/database.ts` is unused!). `prisma/schema.prisma` is empty (no models).
- **Cache (`src/lib/cache.ts`):** In-memory `MicroCache` (`Map` with 2-second TTL per worker process; no Redis integration despite `ioredis` in `package.json`).
- **Middleware (`src/middleware/`):** `authorize(roles)` & `getCallerName(req)` (`auth.ts`), `errorHandler` & `notFoundHandler` (`errorHandler.ts`).
- **Logging (`src/lib/logger.ts`):** Auto-creates `security_logs`, `audit_logs`, `system_snapshots` on import and emits Socket.IO log events.

### API Route Subsystems (`src/routes/index.ts` mounted at `/api/v1`)
1. `/api/v1/auth` (`routes/auth.ts`) — 8 endpoints (login, check-email, auto-recover, reset-password, create-user, update-profile, me, google POST/GET/callback).
2. `/api/v1/admin` (`routes/admin.ts`) — 11 endpoints (security-logs, audit-logs, invite, approve-tool/:id, check-availability, identities CRUD, backups CRUD/restore/download).
3. `/api/v1/tools` (`routes/tools.ts`) — 6 endpoints (list/search, bulk import, create, gateway/proxy, get/:id, patch/:id, delete/:id — 7 handlers total).
4. `/api/v1/user-tools` (`routes/user-tools.ts`) — 5 endpoints (list/search, create, get/:id, patch/:id, delete/:id).
5. `/api/v1/categories` (`routes/categories.ts`) — 4 endpoints (list with counts, create, patch/:id, delete/:id).
6. `/api/v1/engine/compare` (`routes/compare.ts`) — 1 endpoint (`POST /`).
7. `/api/v1/push` (`routes/push.ts`) — 4 endpoints (vapid-public-key, subscribe, unsubscribe, send).

---

## 4. Database Tables & WebSocket Events

### PostgreSQL Tables Referenced in Code
- **Core:** `users`, `ai_tools`, `user_tools`, `categories`
- **Logging & Snapshots (DDL in `lib/logger.ts`):** `security_logs`, `audit_logs`, `system_snapshots`
- **Queried Without Repo DDL:** `activity_logs`, `ai_sessions`, `push_subscriptions` (plus `sectors` in `scratch/check_sectors.js`)

### Socket.IO Events
- **Server -> Client:** `stats_update`, `activity_update`, `system_telemetry`, `analytics_update`, `users_update`, `admins_update`, `sessions_update`, `all_sessions_update`, `force_logout`, `notification`, `security_log_update`, `audit_log_update`, `backup_update`, `backup_purge`, `refresh_matrix`, `tool_submitted_for_review`, `compare_slot_changed`, `compare_verdict_triggered`, `compare_verdict_completed`.
- **Client -> Server:** `request_stats`, `request_all_sessions`, `request_my_sessions`, `request_activities`, `request_telemetry`, `request_analytics`, `client_security_alert`, `client_audit_log`, `register_session`, `revoke_session`, `password_changed`, `client_trigger_notification`, `join_compare_room`, `leave_compare_room`, `compare_slot_changed`, `compare_verdict_triggered`, `compare_verdict_completed`, `ping_heartbeat`, plus broken client emit `ping` (`Profile.tsx:72`) and `trigger_sync` (`SystemStatus.tsx:107`).
- **Inter-Worker (`serverSideEmit`):** `add_session_sync`, `remove_session_sync`, `force_logout_sync`.

---

## 5. External Integrations & Deployment State

- **External APIs/Services Used in Code:** Google OAuth 2.0 (`googleapis.com/oauth2/v3/userinfo` & Passport strategy), Web Push (VAPID via `web-push`), `ipapi.co/json/` (client geolocation in `SuperAdminDashboard.tsx:489`), `www.google.com/s2/favicons` & `icon.horse/icon/` (favicons), `grainy-gradients.vercel.app/noise.svg` (`ErrorPage.tsx:33`), `wa.me` (`InvitationCenter.tsx:504`), YouTube embed (`ManmadhanMovie.tsx:93`).
- **Deployment Assumptions Observed:** Frontend metadata references `https://manmadhans-hub-web.vercel.app` (`layout.tsx:31`, `app.ts:35`); no `vercel.json`, `render.yaml`, `Dockerfile`, or GitHub Actions CI/CD pipelines are committed in the repository.
