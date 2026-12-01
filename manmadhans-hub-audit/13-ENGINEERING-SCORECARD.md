# 13 — Engineering Scorecard (Before Remediation Baseline)

**Baseline Commit SHA:** `064051fb23e8aedf335d4f43d111db1206d9fabf`  
**Scoring Principle:** Weighted strictly out of 100 based on verified code/config evidence. Unverified runtime areas are not awarded optimistic scores.

| Category | Weight | Score (/100) | Weighted Points | Primary Evidence & Justification |
|---|---:|---:|---:|---|
| **Security** | 20 | **20 / 100** | **4.0** | P0 account takeover (`/auto-recover`), unauthenticated Socket.IO (session dump, force-logout, forged logs, global push spam), disabled `postMessage` origin check, SSRF + XSS proxy (`/gateway/proxy` + `allow-same-origin`), `CompareTools` Socket XSS, `user_tools` IDOR, `'fallback_secret'` JWT, `100y` tokens, `bcrypt(5)` default password. |
| **Performance** | 20 | **28 / 100** | **5.6** | `BootProvider` blocks 100% SSR; 7.35 MiB `logo.png`; render-blocking `@import` fonts; 10 Hz `getComputedStyle` polling + WebGL leaks; uncancelled RAF (`CTASection`); keystroke API loop (`SecuritySettings`); repeated `?all=true` 1,271-row fetches + synchronous `localStorage` JSON writes; 12s Socket DB storm. |
| **Functional Reliability** | 15 | **32 / 100** | **4.8** | `Preloader` calls `localStorage.clear()`; `analytics`/`identities` dashboard tabs render blank screens; `user_tools` breaks in `ToolDetails`/`CompareTools`; `AIToolsRegistry`/`MyRegistry` role filters fail; `BulkImportTools`/`AddTools` schema mismatch; `Profile` ping & `SystemStatus` sync dead; many features `localStorage`-only. |
| **Backend Architecture** | 10 | **45 / 100** | **4.5** | Clean Express route separation and parameterized SQL queries are positives, **but** undermined by per-worker state fragmentation (`activeSessions`, `MicroCache`), unauthenticated Socket.IO, non-atomic `pool.query` restore transaction, `push.ts` startup crash, `pool.query` N+1 loops, and dead `config/database.ts`. |
| **Database** | 10 | **30 / 100** | **3.0** | Empty `prisma/schema.prisma`, zero DDL migrations for 7 of 10 tables, `sub_category`/`micro_category` drift across `ai_tools`/`user_tools`/`admin.ts`, missing `SERIAL` sequence reset after restore, `ssl: { rejectUnauthorized: false }`, no index definitions, and backup payload leaking `users.passkey`. |
| **Frontend Engineering** | 10 | **42 / 100** | **4.2** | Visually cohesive Tailwind v4 + Framer Motion UI is a strength, **but** giant monolithic files (`WorkspacePages.tsx` 3,089L, `LoginModal.tsx` 1,814L), leftover `throw new Error` EOF stubs, broken `Navbar` theme sync, duplicate `Toast`/cursor providers, hydration mismatches, and a11y/mobile parity gaps (`AppSettings` mobile save missing). |
| **Infrastructure** | 5 | **35 / 100** | **1.75** | `turbo.json` configured, **but** no `.env.example`, no CI/CD, no `vercel.json`/`render.yaml`/`Dockerfile`, `turbo.json` lists unused `NEXTAUTH_*` while omitting backend vars, `sw.js` references missing `/manifest.json`, cluster mode assumes single host, and `check-types` script is missing in apps. |
| **Code Quality** | 5 | **40 / 100** | **2.0** | TypeScript strict mode enabled in apps, **but** `eslint-plugin-only-warn` suppresses all lint errors, `@types/express` v5 mismatches `express` v4, 14+ stray/broken migration scripts committed (`update_*.js` syntax errors), 7 unused heavy API deps, and duplicated component logic. |
| **Testing** | 5 | **0 / 100** | **0.0** | Zero unit, integration, security, or E2E test files in the entire repository; no test runner configured; `node_modules` absent so runtime checks could not execute. |
| **TOTAL** | **100** | — | **29.85 / 100** | — |

*Exact Weighted Sum Verification:*
`4.0 + 5.6 + 4.8 + 4.5 + 3.0 + 4.2 + 1.75 + 2.0 + 0.0 = 29.85 / 100` (rounded: **30 / 100**).

---

## Top Remediation Leverage

Fixing **P0 items (`MH-001` through `MH-013`)** plus **P1 performance & schema alignment (`MH-017`–`MH-026`)** is projected to address the highest-severity exploit paths, eliminate the primary causes of UI lag, and establish baseline test/CI verification without altering the protected UI design.
