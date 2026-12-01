# 12 — Dependency Audit

**Package Manager:** `npm@11.12.1` declared (`package.json:19`); local runtime Node `v20.18.0`, npm `v10.8.2`.  
**Lockfile:** `package-lock.json` (`lockfileVersion: 3`, `1,055` entries).  
**Install Status:** `node_modules` is not currently installed in root, `apps/api`, or `apps/web`.

---

## 1. Known Vulnerabilities & Dependabot Advisories

Live `npm audit` could not complete in the restricted network environment; however, **8 remote Dependabot branches** already exist on `origin`, identifying direct and transitive packages flagged for security/patch updates:

| Package | Current Locked Version | Dependabot Target Version | Scope / Type | Source Branch |
|---|---|---|---|---|
| `next` | `16.2.6` | `16.4.5` | `apps/web` (Direct Prod) | `dependabot/npm_and_yarn/apps/web/next-16.4.5` |
| `express` | `4.22.2` | `4.22.3` | `apps/api` (Direct Prod) | `dependabot/npm_and_yarn/multi-bbf9670a95` |
| `qs` | `6.15.2` | `6.16.2` | Transitive (`express`) | `dependabot/npm_and_yarn/multi-bbf9670a95` |
| `body-parser` | `1.20.5` / `2.2.2` | `1.20.9` / `2.4.0` | Transitive (`express`) | `dependabot/npm_and_yarn/multi-ad9b34e941` |
| `shadcn` / `zod` | `4.10.0` / `4.4.3` | `4.23.0` / `4.6.7` | `apps/web` (Direct / Transitive) | `dependabot/npm_and_yarn/multi-0978eced99` |
| `hono` | `4.12.22` | `4.13.21` | Transitive (tooling) | `dependabot/npm_and_yarn/hono-4.13.21` |
| `@modelcontextprotocol/sdk` | `1.29.0` | `1.32.2` | Transitive (tooling) | `dependabot/npm_and_yarn/modelcontextprotocol/sdk-1.32.2` |
| `fast-uri` | `3.1.2` | `3.1.9` | Transitive | `dependabot/npm_and_yarn/fast-uri-3.1.9` |
| `postcss-selector-parser` | `7.1.1` | `7.2.1` | Transitive (`tailwindcss` / `postcss`) | `dependabot/npm_and_yarn/postcss-selector-parser-7.2.1` |

---

## 2. Unused Dependencies (Bloat & Attack Surface)

Static import scanning across `apps/api/src` and `apps/web/src` verified **7 unused direct production dependencies** in `apps/api/package.json` plus 1 imported-but-uncalled package:

| Package (`apps/api/package.json`) | Declared Version | Status | Impact |
|---|---|---|---|
| `langchain` | `^1.4.2` | **UNUSED** | Massive transitive tree (including `@langchain/*`, `zod`, etc.) never imported. |
| `@langchain/core` | `^1.1.48` | **UNUSED** | Never imported. |
| `@langchain/openai` | `^1.4.7` | **UNUSED** | Never imported. |
| `@prisma/client` | `^7.8.0` | **UNUSED** | Never imported (`prisma/schema.prisma` is empty). |
| `@prisma/adapter-pg` | `^7.8.0` | **UNUSED** | Never imported. |
| `bullmq` | `^5.77.2` | **UNUSED** | No queues/workers implemented in `apps/api/src`. |
| `ioredis` | `^5.10.1` | **UNUSED** | No Redis client used anywhere. |
| `morgan` | `^1.10.0` | **IMPORTED, NEVER CALLED** | Imported at `apps/api/src/app.ts:9` and ignored. |
| `prisma`, `nodemon`, `ts-node` (devDeps) | `^7.8.0`, `^3.1.9`, `^10.9.2` | **UNUSED** | `tsx` is used for dev; `prisma` schema is empty. |

---

## 3. Version Mismatches & Workspace Config Conflicts

1. **Major Type/Runtime Mismatch (`apps/api/package.json:27,45`):**
   - `express` is `^4.21.2` (locked `4.22.2`), while `@types/express` is `^5.0.0` (locked `5.0.6`). Express v5 types diverge on `req.params` (`string | string[]`), `RequestHandler` return types, and middleware signatures.
2. **Node `@types/node` Mismatch:**
   - Root `engines.node` is `>=18`, `apps/api` declares `@types/node: ^22.13.4`, and `apps/web` declares `@types/node: ^20` (both resolve to locked `22.19.19`).
3. **ESLint Workspace Wiring Defect (`apps/web/package.json` vs `eslint.config.mjs`):**
   - `apps/web/eslint.config.mjs:1` imports `@repo/eslint-config/next-js`, which is **omitted** from `apps/web/package.json` `devDependencies` (instead it lists `eslint-config-next: 16.2.6` which is unused).
   - `packages/eslint-config/base.js:25-27` includes `eslint-plugin-only-warn`, downgrading all ESLint errors to warnings.
   - `packages/eslint-config/next.js` and `react-internal.js` spread `...baseConfig` and then re-apply `js.configs.recommended`, `eslintConfigPrettier`, and `...tseslint.configs.recommended` redundantly.
4. **Unused `@repo/typescript-config` & Missing `check-types` Scripts:**
   - Neither `apps/api/tsconfig.json` nor `apps/web/tsconfig.json` extends `@repo/typescript-config/*`, and neither defines a `check-types` script for `turbo run check-types`.
5. **Runtime `packageManager` Drift:**
   - Root `package.json:19` pins `"packageManager": "npm@11.12.1"` while local environment runs `npm@10.8.2` (Turborepo / Corepack may warn or fail if strict `packageManager` enforcement is enabled).
