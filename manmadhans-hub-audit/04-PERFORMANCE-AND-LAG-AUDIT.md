# 04 — Performance & Lag Audit

> [!NOTE]
> **Measurement Transparency:** Because `node_modules`, `.env*`, and a running server/database are absent in this read-only audit environment, **live Lighthouse/Core Web Vitals (LCP, INP, CLS, FCP, TTFB) and SQL `EXPLAIN ANALYZE` timings could not be measured**. All items below clearly distinguish **Confirmed Code-Level Performance Defects** from **Runtime Performance Hypotheses**.

---

## 1. Frontend Performance Audit

### Confirmed Code-Level Defects Causing Lag & Slow Loads

1. **Full-App SSR Blocking (`BootProvider.tsx:13-19`):**
   - `AppProviders.tsx:14` wraps the entire application in `<BootProvider>`.
   - `BootProvider` returns a full-screen `#060806` splash containing `<img src="/favicon.ico" />` until `useEffect(() => setMounted(true))` executes.
   - **Impact:** Zero real page HTML/content paints during SSR or initial JS download/parse. **Hypothesized Core Web Vitals impact:** severely degrades **FCP** and **LCP** (especially combined with 7.35 MiB images and JS bundle hydration).

2. **Multi-Megabyte Unoptimized Assets (`apps/web/public/`):**
   - `logo.png`: **7,709,479 bytes (~7.35 MiB)** loaded in `Navbar.tsx:89` (`<img src="/logo.png">` — bypasses Next.js image optimization) and `Home.tsx:1300`.
   - `favicon.ico` & `icon-512x512.png`: **490,536 bytes (~479 KB) each**; `favicon.ico` is loaded synchronously inside `BootProvider.tsx:16` and `preloader.tsx:67`.
   - **Impact:** Saturates bandwidth on initial load and mobile networks; triggers massive image decode cost for a 32px–80px icon.

3. **Render-Blocking External Font `@import`s (`globals.css:1-2`):**
   - `globals.css` imports Fontshare (`general-sans`) and Google Fonts (`Poppins`, `Cinzel`, `Inter`, `Playfair Display`) via CSS `@import url(...)` *in addition to* `next/font/google` (`Geist`, `JetBrains_Mono`, `Poppins`) in `layout.tsx:2-22`.
   - **Impact:** CSS `@import` blocks stylesheet parsing/rendering and downloads duplicate font weights (200–900).

4. **10 Hz `getComputedStyle()` Polling + Uncapped WebGL Loop (`Background3D.tsx:233-271`):**
   - `setInterval(..., 100)` calls `getComputedStyle(document.documentElement).getPropertyValue(...)` 3 times every 100ms (30 forced style lookups/sec) and mutates Three.js materials continuously even when the theme has not changed.
   - `requestAnimationFrame` renders 800 particles, 200 lines, 3 torus rings (90 segments), 2 icosahedrons, 9 floating panels+edges, and a 220x220 grid with `antialias: true` and `pixelRatio` up to 2, without pausing when `document.hidden` or `prefers-reduced-motion` is active.
   - Memory leak: `spriteMat.map` (`CanvasTexture`) and 3 `TorusGeometry` instances are not disposed on unmount (`L337-360`).

5. **Uncancelled `requestAnimationFrame` & 1,200/sec Style Reads (`CTASection.tsx:53-65`):**
   - `animate()` loops indefinitely via `requestAnimationFrame(animate)` with no `cancelAnimationFrame` in cleanup, and `draw()` calls `getComputedStyle` 20 times per frame.

6. **Keystroke-Triggered API & Socket Re-subscription Loop (`SecuritySettings.tsx:41-104`):**
   - `useEffect` lists `[email, username]` in dependencies while calling `setUsername(data.username)` and `setEmail(data.email)` inside `fetchUser()`. Typing a single character in the Profile inputs triggers 2 HTTP requests (`/auth/me`, `/admin/audit-logs`), tears down/re-attaches `socket.on('audit_log_update')`, and overwrites user keystrokes.

7. **Keystroke-Triggered Unbounded Search & Socket Churn (`CompareTools.tsx:73, 89-92, 221`):**
   - `GET /api/v1/tools?all=true&search=${search}` fires on **every single keystroke** with zero debounce.
   - Simultaneously, the Socket room `useEffect` has `[isSyncMode, searchQuery]` dependencies (`L221`), emitting `leave_compare_room` + `join_compare_room` on every character typed!

8. **Repeated Unpaginated `all=true` Fetching + Main-Thread `localStorage` Serialization:**
   - `OfflineProvider.tsx:65` pulls `/api/v1/tools?all=true` (all 1,271+ rows) 2s after **every** page load, including public `/`.
   - `WorkspacePages.tsx` repeats `loadAdminTools` (`/api/v1/tools?all=true`) + `/api/v1/user-tools?all=true` across 7 sub-views (`SearchAITools`, `ExploreCategories`, `CategoryToolsView`, `SavedTools`, `MyCollections`, `ExploreTools`, `DailyAITools`).
   - `AIToolsRegistry.tsx:81`, `MyRegistry.tsx:81`, and `WorkspacePages.tsx` synchronously `JSON.stringify` entire tool arrays into `localStorage` (`offline_registry_data`), blocking the main thread (poor **INP**).

9. **Unvirtualized 1,271+ Card Lists & Heavy Framer Motion Overhead:**
   - `AIToolsRegistry.tsx:310`, `MyRegistry.tsx:310`, `CategoryToolsView` (`WorkspacePages.tsx:1664`), and `ToolManagement.tsx:404-500` (which mounts both desktop `<tr>` and mobile `<div>` simultaneously in the DOM) render huge unvirtualized lists.
   - `WorkspacePages.tsx:783` wraps the entire `SearchAITools` view in `<motion.div layout>`, forcing expensive Framer Motion layout recalculations across hundreds of nodes.
   - `Home.tsx:353-390` (`TiltCard`) triggers React state updates on every `onMouseMove`; `AppLockOverlay.tsx:82-98` reads `localStorage` twice on every `mousemove`/`scroll` pixel without throttling.
   - `Overview.tsx:337-347` & `Analytics.tsx:220-225` run 1-second `setInterval` ticks updating `currentTime` at the root component level, re-rendering entire SVG charts every second.
   - `BulkImportTools.tsx:363` runs `JSON.parse` synchronously inside textarea `onChange`.

10. **Blocking Splash Screens & Uncleaned Timers/AudioContexts:**
    - `DesktopBootingScreen` / `MobileBootingScreen` (10s), `IOSBootloader` (11.3s), and `windows-setup/WindowsHelloScreen` (18.5s) block viewport interaction if rendered.
    - `HubGames.tsx:13-34` leaks a new `AudioContext` on every sound effect (`playBeep`); `DesktopBootingScreen`/`MobileBootingScreen` never close their `AudioContext`.
    - `Preloader.tsx:16-17` clears `localStorage` and `sessionStorage`, wiping cached offline data and forcing fresh network fetches on every load.

---

## 2. Backend & Real-Time Performance Audit

### Confirmed Code-Level Defects

1. **Telemetry & DB Storm in Socket.IO (`apps/api/src/index.ts:181-191, 344-350` & `lib/realtime.ts:229-254`):**
   - Every new WebSocket connection immediately executes **4 DB round-trips** (`fetchRealStats` = 3 subqueries, `fetchActivities`, `fetchSystemTelemetry`, `fetchAnalyticsStats` = 7 subqueries + `UNION ALL` `GROUP BY`), even for unauthenticated landing-page visitors!
   - Worker 1 runs `triggerRealTimeUpdate()` every **12 seconds**, firing **6 concurrent `Promise.all` DB queries** (consuming up to 6 pool connections simultaneously out of `pg.Pool`'s default `max: 10`) and broadcasting `stats_update`, `analytics_update`, `users_update`, `admins_update`, `system_telemetry` to **every connected socket** even when no admin is viewing the dashboard!
   - On top of that, `lib/realtime.ts:31-33,148,190` injects `Math.random()` jitter on every 12s tick, forcing frontend dashboards to re-render with fake fluctuating numbers.

2. **Clustered In-Memory Cache & Session Fragmentation (`lib/cache.ts`, `index.ts:58,129`):**
   - In `production`, `index.ts:58` forks `os.cpus().length` workers, each with its own isolated `MicroCache` (2-second TTL) and `activeSessions` `Map`.
   - `tools.ts`, `user-tools.ts`, `categories.ts`, and `admin.ts` mutations never invalidate `globalCache`, and 2s TTL provides almost zero cache hit ratio under normal traffic.

3. **Sequential N+1 Queries in Bulk Import & Snapshot Restore:**
   - `POST /api/v1/tools/bulk` (`tools.ts:97-246`) runs **5 sequential SQL queries per tool** (`SELECT categories`, `SELECT ai_tools`, `INSERT/UPDATE ai_tools`, `SELECT user_tools`, `INSERT/UPDATE user_tools`) inside a loop—importing 1,500 tools executes **~7,500 sequential round-trips**!
   - `POST /api/v1/admin/backups/:id/restore` (`admin.ts:433-503`) runs 1 `INSERT` per row sequentially inside a loop (thousands of queries for 1,271+ tools), risking request timeouts and connection lockouts.

4. **Large Uncompressed/Unpaginated Payloads:**
   - `GET /api/v1/tools?all=true` and `GET /api/v1/user-tools?all=true` bypass `LIMIT 30` and serialize the entire table on every request.
   - `POST /api/v1/admin/backups` (`admin.ts:357-376`) reads all rows of `users`, `ai_tools`, and `user_tools` into Node heap, `JSON.stringify`s them, and writes the entire JSON blob into `system_snapshots.payload`.

5. **No Pool Tuning & Long Connect Timeout (`lib/db.ts:10-16`):**
   - `lib/db.ts` configures `connectionTimeoutMillis: 30000` (30s hang when DB is down/paused!) and leaves `max` at `pg`'s default `10` (note `config/database.ts` specifies `max: 20, idleTimeoutMillis: 30000, connectionTimeoutMillis: 2000` but is **never imported**!). In cluster mode with 8 CPUs, 8 workers x 10 connections = 80 max connections, easily exhausting serverless Postgres (e.g., Neon) connection limits.

---

## 3. Database Performance Hypotheses (Static Code Evidence)

Because we cannot query `pg_indexes` or `EXPLAIN ANALYZE` without a live database, the following are **Code-Based Performance Hypotheses** inferred from SQL queries in `apps/api/src/routes/`:

- **Missing Trigram/GIN Indexes for `ILIKE '%...%'` Searches:** `tools.ts:41,49` and `user-tools.ts:41,49` execute leading-wildcard `ILIKE` filters (`name ILIKE '%...' OR description ILIKE '%...'`, `platform_type ILIKE '%...'`), which force full sequential scans on PostgreSQL unless `pg_trgm` GIN indexes exist.
- **Correlated Subquery in `categories.ts:19`:** `SELECT DISTINCT ON (c.name) c.*, (SELECT COUNT(*) FROM ai_tools t WHERE t.category_id = c.id OR t.category_name = c.name)` runs an `OR`-joined subquery per category across 53+ categories instead of a single indexed `LEFT JOIN` + `GROUP BY`.
- **Unbounded `SELECT COUNT(*)` on Every Paginated Request:** `tools.ts:62` and `user-tools.ts:62` re-run `COUNT(*)` even when `all=true`.
- **Full-Table `UNION ALL` Aggregation Every 12 Seconds (`realtime.ts:130-141`):** Scans both `ai_tools` and `user_tools` in full every 12 seconds just to build 4 `searchTrends` percentages.
