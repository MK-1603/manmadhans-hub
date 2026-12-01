import pg, { PoolClient, QueryResult } from 'pg';
import '../config/env.js';

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;
const requiresSsl = Boolean(
  connectionString && (connectionString.includes('sslmode=') || connectionString.includes('neon.tech'))
);
const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false';

const pool = new Pool({
  connectionString,
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 5000,
  ssl: requiresSsl ? { rejectUnauthorized } : false,
});

const SILENT_CODES = new Set(['ENOTFOUND', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET']);

export const query = async (text: string, params?: any[]): Promise<QueryResult<any>> => {
  try {
    return await pool.query(text, params);
  } catch (err: any) {
    if (!SILENT_CODES.has(err?.code)) {
      console.error('[DB Query Error]', err?.message || err);
    }
    throw err;
  }
};

/**
 * Execute work inside a single dedicated PostgreSQL client transaction.
 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export default pool;
