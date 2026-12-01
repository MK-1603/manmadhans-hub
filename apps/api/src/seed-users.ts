import pg from 'pg';
import bcrypt from 'bcrypt';
import './config/env.js';

const { Pool } = pg;
const requiresSsl = Boolean(process.env.DATABASE_URL?.includes('sslmode=') || process.env.DATABASE_URL?.includes('neon.tech'));
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: requiresSsl ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : false,
});

async function resetUsers() {
  const email = process.env.SEED_OWNER_EMAIL?.trim().toLowerCase();
  const username = process.env.SEED_OWNER_USERNAME?.trim() || 'Owner';
  const password = process.env.SEED_OWNER_PASSKEY;

  if (!email || !password) {
    console.error('Missing SEED_OWNER_EMAIL or SEED_OWNER_PASSKEY environment variables.');
    process.exit(1);
  }

  try {
    console.log('=== DATABASE OWNER SEED PROTOCOL INITIATED ===');
    const hashedPass = await bcrypt.hash(password, 12);

    const checkRes = await pool.query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (checkRes.rows.length > 0) {
      await pool.query(
        `UPDATE users 
         SET username = $1, passkey = $2, role = 'owner', must_change_password = true, token_version = COALESCE(token_version, 1) + 1
         WHERE id = $3`,
        [username, hashedPass, checkRes.rows[0].id]
      );
      console.log(`Updated owner account: ${username}`);
    } else {
      await pool.query(
        `INSERT INTO users (email, username, passkey, role, must_change_password) 
         VALUES ($1, $2, $3, 'owner', true)`,
        [email, username, hashedPass]
      );
      console.log(`Created owner account: ${username}`);
    }
  } catch (err) {
    console.error('User seed protocol failed:', err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

resetUsers();
