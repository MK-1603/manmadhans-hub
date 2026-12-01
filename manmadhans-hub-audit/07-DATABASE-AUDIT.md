# 07 — Database Architecture & Integrity Audit

> [!IMPORTANT]
> **Critical Finding:** There are **no database schema definition files or migration history** in the repository. `apps/api/prisma/schema.prisma` contains only the empty `prisma init` boilerplate (`13` lines, zero models), while the backend executes raw SQL via `pg.Pool`. Three tables queried by the runtime (`activity_logs`, `ai_sessions`, `push_subscriptions`) have **no `CREATE TABLE` DDL anywhere in the repository**.

---

## 1. Database Connection & Configuration

- **Active Pool (`apps/api/src/lib/db.ts:10-16`):**
  - Uses `pg.Pool` with `connectionString: process.env.DATABASE_URL`, `connectionTimeoutMillis: 30000`, and `ssl: (connectionString?.includes('sslmode=') || connectionString?.includes('neon.tech')) ? { rejectUnauthorized: false } : false`.
  - **Issues:**
    1. `rejectUnauthorized: false` disables TLS certificate verification.
    2. `30000ms` connection timeout stalls API workers for 30s when DB is unreachable.
    3. `max` pool size is left at `pg` default (`10` per cluster worker) — with `N` CPU workers in production (`index.ts:58`), total connections reach `10 * N`, risking connection exhaustion on managed/serverless Postgres (e.g., Neon).
- **Dead Config (`apps/api/src/config/database.ts`):** Defines `dbConfig` (`max: 20, idleTimeoutMillis: 30000, connectionTimeoutMillis: 2000`) with placeholder URL `'postgresql://localhost:5432/mydb'` and is **never imported anywhere**.
- **Unused Prisma Stack:** `@prisma/client`, `@prisma/adapter-pg`, and `prisma` (`^7.8.0`) are installed in `apps/api/package.json` with `prisma.config.ts` and empty `prisma/schema.prisma`, but completely unused.

---

## 2. Inferred Table Inventory (Derived from Backend SQL)

| Table | DDL in Repo? | Primary Writers / Readers | Observed Columns (Inferred from SQL) |
|---|---|---|---|
| `users` | **No** | `auth.ts`, `admin.ts`, `passport.ts`, `realtime.ts`, `seed-users.ts`, `seed-new.ts` | `id`, `email`, `username`, `passkey`, `role`, `must_change_password`, `created_at` |
| `categories` | **No** | `categories.ts`, `tools.ts`, `user-tools.ts`, `compare.ts`, `seed-all-data.ts` | `id`, `name`, `description`, `icon` |
| `ai_tools` | **No** (`ALTER` only in `import-fixed-schema.ts:19-20`) | `tools.ts`, `admin.ts`, `compare.ts`, `categories.ts`, `realtime.ts` | `id`, `name`, `slug`, `short_description`, `description`, `use_case`, `key_features`, `search_keywords`, `url`, `logo_url`, `category_id`, `category_name`, `category_icon`, `sub_category`, `micro_category`, `pricing_model`, `pricing_details`, `developer_name`, `model_version`, `platform_type`, `launch_date`, `tool_status`, `is_featured`, `integrations`, `rating`, `tags`, `source`, `is_active`, `is_archived`, `created_at` |
| `user_tools` | **No** | `user-tools.ts`, `tools.ts` (dual-write), `admin.ts`, `realtime.ts` | Same as `ai_tools` **except `sub_category` & `micro_category` are missing in `user-tools.ts` and `admin.ts`!** No `owner_id`/`user_id` column. |
| `security_logs` | **Yes** (`lib/logger.ts:8-15`) | `lib/logger.ts`, `admin.ts`, `realtime.ts` | `id SERIAL PK`, `event TEXT`, `severity VARCHAR(50)`, `source TEXT`, `user_name VARCHAR(255)`, `created_at TIMESTAMPTZ` |
| `audit_logs` | **Yes** (`lib/logger.ts:19-26`) | `lib/logger.ts`, `admin.ts`, `realtime.ts` | `id SERIAL PK`, `admin_name VARCHAR(255)`, `action TEXT`, `target VARCHAR(255)`, `details TEXT`, `created_at TIMESTAMPTZ` |
| `system_snapshots` | **Yes** (`lib/logger.ts:30-38`) | `lib/logger.ts`, `admin.ts` | `id SERIAL PK`, `backup_id VARCHAR(50) UNIQUE`, `type VARCHAR(50)`, `size VARCHAR(50)`, `status VARCHAR(50)`, `payload JSONB`, `created_at TIMESTAMPTZ` |
| `activity_logs` | **No** | `lib/realtime.ts:48,97` | `id`, `title`, `type`, `created_at` (Note: nothing in `apps/api` inserts into `activity_logs`!) |
| `ai_sessions` | **No** | `lib/realtime.ts:12,102` | `status` (Note: nothing in `apps/api` inserts/updates `ai_sessions`!) |
| `push_subscriptions` | **No** | `routes/push.ts` | `username`, `endpoint` (needs `UNIQUE` constraint for `ON CONFLICT (endpoint)`), `subscription_json` |

---

## 3. Critical Schema Mismatches & Integrity Risks

1. **Non-Atomic Transaction Bug in Snapshot Restore (`admin.ts:424-509`):**
   - `admin.ts` calls `await query('BEGIN')`, `await query('TRUNCATE TABLE ... RESTART IDENTITY CASCADE')`, hundreds/thousands of `INSERT`s, and `await query('COMMIT')`.
   - Because `query()` delegates each call to `pool.query(...)`, PostgreSQL pool checkout can assign **different connections** to `BEGIN`, `TRUNCATE`, `INSERT`, and `COMMIT`! Under concurrent load or multiple queries, `TRUNCATE` can auto-commit outside the intended transaction while `COMMIT`/`ROLLBACK` fails or runs on an idle connection, risking **catastrophic data loss**.
2. **`sub_category` / `micro_category` Drift Between `ai_tools` and `user_tools`:**
   - `import-fixed-schema.ts:19-20` runs `ALTER TABLE ai_tools ADD COLUMN IF NOT EXISTS sub_category / micro_category` ONLY on `ai_tools`.
   - `tools.ts:199,331,492` attempts to write `sub_category` and `micro_category` into **`user_tools`** during manual add, bulk import, and patch sync — which **will throw SQL error `column "sub_category" of relation "user_tools" does not exist`** unless those columns were manually added outside the repo!
   - Conversely, `admin.ts:160,445,476` (`approve-tool` and `backups/restore`) omits `sub_category` and `micro_category` for both `ai_tools` and `user_tools`, silently dropping them on approval and backup restoration!
3. **Frontend vs. Seed vs. DB Column Mismatches:**
   - `AI_Tools_Schema_Fixed.json` (1,536 tools, 39 keys) and `ai_tools_all_1271.json` (1,271 tools, 31 keys) use `website_url`, `pricing_type`, `ai_model_used`, `platform_support`, `featured`.
   - `seed-all-data.ts` and `import-fixed-schema.ts` translate those to DB columns `url`, `pricing_model`, `model_version`, `platform_type`, `is_featured` — **but** `BulkImportTools.tsx`, `AddTools.tsx`, and `ToolManagement.tsx` send the raw JSON keys directly to `POST /api/v1/tools/bulk` and `PATCH /api/v1/tools/:id`, which only read `url`, `pricing_model`, `model_version`, `platform_type`, `is_featured`.
   - `import-fixed-schema.ts:24` and `seed-new.ts:65` hardcode `d:\manmadhans-hub\AI_Tools_Schema_Fixed.json` (wrong path for `d:\ManMadhan\manmadhans-hub\`), causing script failure if executed.
4. **No Foreign Key / Ownership Integrity:**
   - `user_tools` has no `user_id`/`owner_id` FK to `users(id)`.
   - `ai_tools` and `user_tools` duplicate data via dual-writes (`tools.ts:326`) rather than sharing a single table or FK relation, causing ID collisions and sync drift.
   - `ai_tools.category_id` has no enforced FK in migrations, so `categories.ts:19` uses `t.category_id = c.id OR t.category_name = c.name`.
5. **DDL Side-Effect on Import (`lib/logger.ts:52`):**
   - `ensureLogTablesExist()` runs asynchronously on module import across every cluster worker simultaneously, creating race conditions on `CREATE TABLE IF NOT EXISTS` and `ALTER TABLE`.
6. **Insecure Snapshot Backups (`admin.ts:357,544-560`):**
   - Stores raw `users` rows including `passkey` bcrypt hashes in `system_snapshots.payload` JSONB and exposes them via `/backups/:id/download`.
   - **Restore (`admin.ts:436`)** restores `users` with explicit `id`s and runs `RESTART IDENTITY`, **never resetting `SERIAL` sequences** (`setval(pg_get_serial_sequence(...))`) after restoring explicit `id`s — causing subsequent `INSERT`s to fail with duplicate primary key `23505`!
7. **Missing Indexes (Performance Hypothesis):**
   - No `CREATE INDEX` statements exist anywhere in the repo (not even on `ai_tools(is_archived, name)`, `ai_tools(category_id)`, `ai_tools(category_name)`, `ai_tools(slug)`, `users(email)`, `users(username)`, `security_logs(created_at DESC)`, `audit_logs(created_at DESC)`, or `pg_trgm` GIN indexes for `ILIKE '%...%'` search).
