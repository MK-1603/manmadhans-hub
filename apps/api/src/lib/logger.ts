import { query } from './db.js';
import { io } from './socket.js';

let tablesInitialized = false;

/**
 * Idempotently ensure required tables, columns, and performance indexes exist.
 * Invoked explicitly during worker bootstrap rather than as a module-import side effect.
 */
export async function ensureSystemTables() {
  if (tablesInitialized) return;
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        username VARCHAR(255) UNIQUE NOT NULL,
        passkey TEXT NOT NULL,
        role VARCHAR(32) NOT NULL DEFAULT 'member',
        must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
        token_version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;`);

    await query(`
      CREATE TABLE IF NOT EXISTS categories (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT DEFAULT '',
        icon VARCHAR(64) DEFAULT '📦'
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS ai_tools (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        slug VARCHAR(255),
        short_description TEXT DEFAULT '',
        description TEXT DEFAULT '',
        use_case TEXT DEFAULT '',
        key_features JSONB DEFAULT '[]'::jsonb,
        search_keywords JSONB DEFAULT '[]'::jsonb,
        url TEXT DEFAULT '',
        logo_url TEXT,
        category_id VARCHAR(255),
        category_name VARCHAR(255),
        category_icon VARCHAR(64),
        sub_category VARCHAR(255),
        micro_category VARCHAR(255),
        pricing_model VARCHAR(64) DEFAULT 'Free',
        pricing_details TEXT DEFAULT 'Free',
        developer_name VARCHAR(255),
        model_version VARCHAR(255),
        platform_type VARCHAR(255) DEFAULT 'Web',
        launch_date VARCHAR(64),
        tool_status VARCHAR(64) DEFAULT 'active',
        is_featured BOOLEAN DEFAULT FALSE,
        integrations JSONB DEFAULT '[]'::jsonb,
        rating NUMERIC DEFAULT 4.5,
        tags JSONB DEFAULT '[]'::jsonb,
        source VARCHAR(64) DEFAULT 'manual',
        is_active BOOLEAN DEFAULT TRUE,
        is_archived BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query(`ALTER TABLE ai_tools ADD COLUMN IF NOT EXISTS sub_category VARCHAR(255);`);
    await query(`ALTER TABLE ai_tools ADD COLUMN IF NOT EXISTS micro_category VARCHAR(255);`);

    await query(`
      CREATE TABLE IF NOT EXISTS user_tools (
        id SERIAL PRIMARY KEY,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        name VARCHAR(255) NOT NULL,
        slug VARCHAR(255),
        short_description TEXT DEFAULT '',
        description TEXT DEFAULT '',
        use_case TEXT DEFAULT '',
        key_features JSONB DEFAULT '[]'::jsonb,
        search_keywords JSONB DEFAULT '[]'::jsonb,
        url TEXT DEFAULT '',
        logo_url TEXT,
        category_id VARCHAR(255),
        category_name VARCHAR(255),
        category_icon VARCHAR(64),
        sub_category VARCHAR(255),
        micro_category VARCHAR(255),
        pricing_model VARCHAR(64) DEFAULT 'Free',
        pricing_details TEXT DEFAULT 'Free',
        developer_name VARCHAR(255),
        model_version VARCHAR(255),
        platform_type VARCHAR(255) DEFAULT 'Web',
        launch_date VARCHAR(64),
        tool_status VARCHAR(64) DEFAULT 'pending',
        is_featured BOOLEAN DEFAULT FALSE,
        integrations JSONB DEFAULT '[]'::jsonb,
        rating NUMERIC DEFAULT 4.5,
        tags JSONB DEFAULT '[]'::jsonb,
        source VARCHAR(64) DEFAULT 'user',
        is_active BOOLEAN DEFAULT TRUE,
        is_archived BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query(`ALTER TABLE user_tools ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;`);
    await query(`ALTER TABLE user_tools ADD COLUMN IF NOT EXISTS sub_category VARCHAR(255);`);
    await query(`ALTER TABLE user_tools ADD COLUMN IF NOT EXISTS micro_category VARCHAR(255);`);

    await query(`
      CREATE TABLE IF NOT EXISTS security_logs (
        id SERIAL PRIMARY KEY,
        event TEXT NOT NULL,
        severity VARCHAR(50) NOT NULL,
        source TEXT NOT NULL,
        user_name VARCHAR(255) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        admin_name VARCHAR(255) NOT NULL,
        action TEXT NOT NULL,
        target VARCHAR(255) NOT NULL,
        details TEXT NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS system_snapshots (
        id SERIAL PRIMARY KEY,
        backup_id VARCHAR(50) NOT NULL UNIQUE,
        type VARCHAR(50) DEFAULT 'Full System',
        size VARCHAR(50) DEFAULT '1.2 MB',
        status VARCHAR(50) DEFAULT 'Completed',
        payload JSONB,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await query(`ALTER TABLE system_snapshots ADD COLUMN IF NOT EXISTS payload JSONB;`);

    await query(`
      CREATE TABLE IF NOT EXISTS activity_logs (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        type VARCHAR(64) DEFAULT 'system',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS ai_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        status VARCHAR(32) DEFAULT 'active',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        subscription_json TEXT NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS invitations (
        id SERIAL PRIMARY KEY,
        token_hash VARCHAR(64) NOT NULL UNIQUE,
        email VARCHAR(255) NOT NULL,
        username VARCHAR(255) NOT NULL,
        role VARCHAR(32) NOT NULL DEFAULT 'member',
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        used_at TIMESTAMP WITH TIME ZONE,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS user_saved_tools (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        tool_id INTEGER NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, tool_id)
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS user_collections (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        tool_ids JSONB DEFAULT '[]'::jsonb,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS platform_settings (
        key VARCHAR(128) PRIMARY KEY,
        value JSONB NOT NULL,
        updated_by VARCHAR(255),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Performance indexes
    await query(`CREATE INDEX IF NOT EXISTS idx_ai_tools_archived_name ON ai_tools (is_archived, name);`);
    await query(`CREATE INDEX IF NOT EXISTS idx_ai_tools_category ON ai_tools (category_id, category_name);`);
    await query(`CREATE INDEX IF NOT EXISTS idx_ai_tools_slug ON ai_tools (slug);`);
    await query(`CREATE INDEX IF NOT EXISTS idx_user_tools_archived_name ON user_tools (is_archived, name);`);
    await query(`CREATE INDEX IF NOT EXISTS idx_user_tools_created_by ON user_tools (created_by);`);
    await query(`CREATE INDEX IF NOT EXISTS idx_security_logs_created_at ON security_logs (created_at DESC);`);
    await query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);`);
    await query(`CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);`);

    tablesInitialized = true;
    console.log('Database tables and indexes verified.');
  } catch (err) {
    console.error('Error ensuring system tables exist:', err);
  }
}

export const logSecurityEvent = async (
  event: string,
  severity: 'Low' | 'Medium' | 'High' | 'Critical',
  source: string,
  userName: string
) => {
  try {
    const res = await query(
      'INSERT INTO security_logs (event, severity, source, user_name) VALUES ($1, $2, $3, $4) RETURNING *',
      [event, severity, source, userName]
    );

    const row = res.rows?.[0];
    if (!row) return null;

    const logEntry = {
      id: `SEC-${row.id}`,
      event: row.event,
      severity: row.severity,
      source: row.source,
      time: 'Just now',
      user: row.user_name,
    };

    if (io) {
      io.to('role:owner').emit('security_log_update', logEntry);
    }
    return logEntry;
  } catch (err) {
    console.error('Failed to log security event:', err);
    return null;
  }
};

export const logAuditEvent = async (
  adminName: string,
  action: string,
  target: string,
  details: string
) => {
  try {
    const res = await query(
      'INSERT INTO audit_logs (admin_name, action, target, details) VALUES ($1, $2, $3, $4) RETURNING *',
      [adminName, action, target, details]
    );

    const row = res.rows?.[0];
    if (!row) return null;

    const logEntry = {
      id: `ADT-${row.id}`,
      admin: row.admin_name,
      action: row.action,
      target: row.target,
      time: 'Just now',
      details: row.details,
    };

    if (io) {
      io.to('role:owner').emit('audit_log_update', logEntry);
    }
    return logEntry;
  } catch (err) {
    console.error('Failed to log audit event:', err);
    return null;
  }
};
