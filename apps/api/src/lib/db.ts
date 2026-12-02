import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

<<<<<<< main
const connectionString = process.env.DATABASE_URL;
=======
/**
 * Normalize legacy libpq SSL modes ('prefer', 'require', 'verify-ca') to explicit
 * 'verify-full' unless 'uselibpqcompat=true' is set, matching pg v9+ security behavior
 * and silencing pg-connection-string deprecation warnings.
 */
export function normalizeDatabaseUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    const mode = parsed.searchParams.get('sslmode');
    if (
      mode &&
      ['prefer', 'require', 'verify-ca'].includes(mode.toLowerCase()) &&
      parsed.searchParams.get('uselibpqcompat') !== 'true'
    ) {
      parsed.searchParams.set('sslmode', 'verify-full');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

const connectionString = normalizeDatabaseUrl(process.env.DATABASE_URL);
const requiresSsl = Boolean(
  connectionString && (connectionString.includes('sslmode=') || connectionString.includes('neon.tech'))
);
const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false';
>>>>>>> local

const pool = new Pool({
  connectionString,
  connectionTimeoutMillis: 30000,
  ssl: (connectionString?.includes('sslmode=') || connectionString?.includes('neon.tech'))
    ? { rejectUnauthorized: false }
    : false,
});

// Network error codes that should be silently ignored (DB unreachable / Neon paused)
const SILENT_CODES = new Set(['ENOTFOUND', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET']);

export const query = async (text: string, params?: any[]) => {
  try {
    return await pool.query(text, params);
  } catch (err: any) {
    if (!SILENT_CODES.has(err?.code)) {
      // Only log genuine query errors, not transient network issues
      console.error('[DB Query Error]', err?.message || err);
    }
    throw err;
  }
};

export default pool;
