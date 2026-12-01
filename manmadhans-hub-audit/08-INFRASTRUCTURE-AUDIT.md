# 08 — Infrastructure & Deployment Audit

---

## 1. Environment & Secrets Configuration

- **Current Workspace State:** No `.env`, `.env.local`, or `.env.example` files exist in the repository.
- **Undocumented / Fragmented Environment Variables:**
  - `apps/api`: `PORT`, `VERSION`, `NODE_ENV`, `DATABASE_URL`, `SESSION_SECRET`, `CORS_ORIGIN`, `API_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL`.
  - `apps/web`: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`.
- **Turborepo `turbo.json` Mismatch (`turbo.json:9-15`):**
  - Lists `NEXTAUTH_URL` and `NEXTAUTH_SECRET` (unused — NextAuth is not installed or used), while **omitting** all backend env vars (`DATABASE_URL`, `SESSION_SECRET`, `CORS_ORIGIN`, `API_URL`, `VAPID_*`, `GOOGLE_*`) from `build.env` / `inputs`.
- **Startup Fragility:**
  - `apps/api/src/routes/push.ts:9-13` calls `webpush.setVapidDetails(..., process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!)` unconditionally at module import time. If either env var is missing, the entire Express + Socket.IO server crashes immediately on boot.
  - `apps/api/src/routes/auth.ts:13-17` exits the process (`process.exit(1)`) if `SESSION_SECRET` is missing, whereas `middleware/auth.ts:4` and `routes/admin.ts:12` silently fall back to `'fallback_secret'`.
  - `apps/api/src/index.ts:5` & `app.ts:5` load `../.env` with `override: true`, while `lib/db.ts:4`, `config/constants.ts:2`, `config/passport.ts:6` call `dotenv.config()` (cwd `.env`), risking inconsistent env loading depending on working directory and import order.

---

## 2. Backend Hosting, Clustering & Socket.IO Compatibility

- **Cluster + Sticky Sessions Conflict (`apps/api/src/index.ts:43-142`):**
  - In `production`, `index.ts:58` forks `os.cpus().length` workers using Node `cluster`, `@socket.io/sticky` (`setupMaster` / `setupWorker`), and `@socket.io/cluster-adapter` (`createAdapter`).
  - **Hosting Risks:**
    1. **Single-Host Assumption:** `@socket.io/cluster-adapter` only syncs within one OS host via IPC, NOT across multiple containers/instances (`ioredis` & `bullmq` are in `package.json` but unused!).
    2. **Memory & DB Pool Amplification:** On a multi-core cloud VM (or container reporting host vCPUs, e.g., 32–64 vCPUs on Render/Railway/Fly), `os.cpus().length` spawns dozens of Node workers, each opening its own `pg.Pool` (`max: 10` -> 320–640 DB connections!) and running `ensureLogTablesExist()`.
    3. **Per-Worker Memory State:** `activeSessions` (`index.ts:129`), `globalCache` (`lib/cache.ts`), and `memorySubscriptions` (`push.ts:16`) live in worker memory. If a worker crashes and restarts (`index.ts:104-107`), its `activeSessions` are lost and never re-hydrated; `serverSideEmit` only syncs with workers alive at broadcast time.
    4. **Single-Worker Telemetry Timer (`index.ts:366`):** Only `cluster.worker.id === 1` runs `startStatsEmitter()`. If Worker 1 crashes and restarts (receiving a new worker `id` > 1), `startStatsEmitter()` **stops permanently** until the master process restarts!
    5. **No Graceful Drain:** `shutdown()` (`index.ts:109-115`) calls `httpServer.close()` and `process.exit(0)` immediately without waiting for active requests, workers, or DB pools to drain.

- **WebSocket Transport Setting (`apps/web/src/lib/socket.ts:10`):**
  - Forces `transports: ['websocket']` only (disables HTTP long-polling fallback), breaking clients behind strict corporate proxies/firewalls that block WebSocket upgrade.

---

## 3. Frontend Hosting (Vercel) & PWA Infrastructure

- **Missing Deployment & CI/CD Configs:**
  - Zero `vercel.json`, `render.yaml`, `Dockerfile`, or `.github/workflows/*.yml` files exist in the repository.
  - `package.json:9` declares `"check-types": "turbo run check-types"`, which silently does nothing because neither `apps/api/package.json` nor `apps/web/package.json` defines a `check-types` script.
  - `packages/eslint-config/base.js:25-27` enables `eslint-plugin-only-warn`, masking all lint errors as warnings in CI/local runs.
- **Next.js Config (`apps/web/next.config.ts`):**
  - Only configures `transpilePackages: ["lucide-react"]`. Does **not** configure `images.remotePatterns` or `images` optimization settings, nor security headers (`X-Frame-Options`, `CSP`, `Permissions-Policy`, `Referrer-Policy`).
- **Service Worker (`apps/web/public/sw.js`) Bugs:**
  - `SHELL_ASSETS` (`L10-18`) requests `'/manifest.json'` — **404 Not Found** (`manifest.ts` serves `/manifest.webmanifest`), causing `cache.addAll()` to reject on install (caught by `.catch` with warning, risking incomplete shell caching).
  - `API_CACHE` (`L61-64`) intercepts `url.pathname.startsWith('/api/')` — because the backend API lives on a separate origin/port (`NEXT_PUBLIC_API_URL`, e.g., `:4000` or Render URL), `/api/` path matching caches same-origin requests only if proxied, or if ever proxied, caches **authenticated `Bearer` responses across user logouts**!
  - `sw.js` hardcodes `CACHE_VERSION = 'v1'` with no build hash/invalidation strategy; `_next/static/` uses cache-first without purge bounds.
- **CORS & Redirect Mismatches (`apps/api/src/app.ts`):**
  - `app.ts:28-35` always injects `'http://localhost:3000'` into `allowedOrigins` even in production, and hardcodes `'https://manmadhans-hub-web.vercel.app'`.
  - `app.ts:109-111` redirects `/login` to `${CLIENT_URL}/auth/denied` and `app.ts:116` redirects non-API 404s to `${CLIENT_URL}/not-found-matrix` — **neither route exists in `apps/web/src/app/`**!

---

## 4. Logging, Monitoring & Health Checks

- **Logging:** Uses raw `console.log` with ANSI color codes (`index.ts:27-33`, `app.ts:58-72`) instead of structured JSON logging (`morgan` is imported in `app.ts:9` and never used). Log queries run on every request with no request IDs or log levels.
- **Health Check (`GET /api/v1/health`, `app.ts:91-103`):** Checks `SELECT 1`, returns `ws: 'active'` unconditionally, and returns `{ status: 'offline' }` (503) on DB failure. Does not report worker ID, pool stats, or Redis/VAPID readiness.
- **Monitoring:** No APM, error tracking (e.g. Sentry), Prometheus metrics, or automated DB backup cron/retention exists.
