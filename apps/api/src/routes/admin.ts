import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { query, withTransaction } from '../lib/db.js';
import { triggerRealTimeUpdate } from '../lib/realtime.js';
import { getClientUrl } from '../config/env.js';
import { logAuditEvent, logSecurityEvent } from '../lib/logger.js';
import { authorize, getCallerName, invalidateUserAuthCache, AuthenticatedUser } from '../middleware/auth.js';
import { globalCache } from '../lib/cache.js';

const router = Router();

function formatRelativeTime(dateStr: string) {
  const now = new Date();
  const past = new Date(dateStr);
  const diffMs = now.getTime() - past.getTime();
  const diffMins = Math.floor(diffMs / 1000 / 60);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

function parseExpiryMs(expiry?: string): number {
  switch (expiry) {
    case '24h':
      return 24 * 60 * 60 * 1000;
    case '30d':
      return 30 * 24 * 60 * 60 * 1000;
    case '7d':
    default:
      return 7 * 24 * 60 * 60 * 1000;
  }
}

const TOOL_RESTORE_COLUMNS = [
  'id',
  'name',
  'slug',
  'short_description',
  'description',
  'use_case',
  'key_features',
  'search_keywords',
  'url',
  'logo_url',
  'category_id',
  'category_name',
  'category_icon',
  'sub_category',
  'micro_category',
  'pricing_model',
  'pricing_details',
  'developer_name',
  'model_version',
  'platform_type',
  'launch_date',
  'tool_status',
  'is_featured',
  'integrations',
  'rating',
  'tags',
  'source',
  'is_active',
  'is_archived',
  'created_at',
];

router.get('/security-logs', authorize(['owner']), async (_req, res) => {
  try {
    const cacheKey = 'admin-security-logs';
    const cachedData = globalCache.get(cacheKey);
    if (cachedData) return res.json(cachedData);

    const result = await query('SELECT * FROM security_logs ORDER BY created_at DESC LIMIT 50');
    const logs = result.rows.map((row) => ({
      id: `SEC-${row.id}`,
      event: row.event,
      severity: row.severity,
      source: row.source,
      time: formatRelativeTime(row.created_at),
      user: row.user_name && row.user_name.includes('@') ? row.user_name.split('@')[0] : row.user_name,
    }));
    globalCache.set(cacheKey, logs, 2000);
    res.json(logs);
  } catch (err) {
    console.error('Fetch Security Logs Error:', err);
    res.status(500).json({ message: 'Failed to retrieve security matrix.' });
  }
});

router.get('/audit-logs', authorize(['owner']), async (_req, res) => {
  try {
    const cacheKey = 'admin-audit-logs';
    const cachedData = globalCache.get(cacheKey);
    if (cachedData) return res.json(cachedData);

    const result = await query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50');
    const logs = result.rows.map((row) => ({
      id: `ADT-${row.id}`,
      admin: row.admin_name && row.admin_name.includes('@') ? row.admin_name.split('@')[0] : row.admin_name,
      action: row.action,
      target: row.target,
      time: formatRelativeTime(row.created_at),
      details: row.details,
    }));
    globalCache.set(cacheKey, logs, 2000);
    res.json(logs);
  } catch (err) {
    console.error('Fetch Audit Logs Error:', err);
    res.status(500).json({ message: 'Failed to retrieve audit matrix.' });
  }
});

router.post('/invite', authorize(['owner']), async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const role = typeof req.body?.role === 'string' ? req.body.role.trim().toLowerCase() : '';
  const expiry = typeof req.body?.expiry === 'string' ? req.body.expiry : '7d';
  const caller = (req as any).user as AuthenticatedUser;

  if (!email || !username || !role) {
    return res.status(400).json({ message: 'All parameters (Email, Name, Role) are required for identity propagation.' });
  }

  if (!['owner', 'member'].includes(role)) {
    return res.status(400).json({ message: 'Invalid role assignment. Must be owner or member.' });
  }

  try {
    const existingEmail = await query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (existingEmail.rows.length > 0) {
      return res.status(400).json({ message: 'A node with this email already exists in the matrix.' });
    }

    const existingUsername = await query('SELECT id FROM users WHERE LOWER(username) = $1', [username.toLowerCase()]);
    if (existingUsername.rows.length > 0) {
      return res.status(400).json({ message: 'A node with this username already exists in the matrix.' });
    }

    // Generate cryptographically random one-time temporary password (never hardcoded)
    const temporaryPassword = `MH@${crypto.randomBytes(8).toString('base64url')}`;
    const hashedPass = await bcrypt.hash(temporaryPassword, 12);

    const inviteToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
    const expiresAt = new Date(Date.now() + parseExpiryMs(expiry));

    await withTransaction(async (client) => {
      await client.query(
        'INSERT INTO users (email, username, passkey, role, must_change_password) VALUES ($1, $2, $3, $4, $5)',
        [email, username, hashedPass, role, true]
      );
      await client.query(
        'INSERT INTO invitations (token_hash, email, username, role, expires_at, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
        [tokenHash, email, username, role, expiresAt, caller.id]
      );
    });

    globalCache.delete('admin-identities');
    globalCache.delete('admin-audit-logs');
    await logAuditEvent(
      getCallerName(req),
      'Created User Invitation',
      username,
      `Role configured as ${role}. Expires ${expiresAt.toISOString()}.`
    );

    triggerRealTimeUpdate().catch(() => {});
    const { io } = await import('../lib/socket.js');
    if (io) io.to('authenticated').emit('refresh_matrix');

    const joinLink = getClientUrl() || '/';
    const invitationMessage = `ManMadhan's Hub Access Invitation

Your private account has been initialized.

Name: ${username}
Email: ${email}
Temporary Passkey: ${temporaryPassword}
Expires: ${expiresAt.toISOString()}

Please change your passkey immediately after signing in.
Access Hub: ${joinLink}`;

    res.json({
      success: true,
      message: 'Invitation generated successfully.',
      invitationMessage,
      link: joinLink,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    console.error('Invitation Error:', err);
    res.status(500).json({ message: 'Matrix synchronization failed. Could not create invitation.' });
  }
});

router.patch('/approve-tool/:id', authorize(['owner']), async (req, res) => {
  const toolId = req.params.id;
  try {
    const approvedName = await withTransaction(async (client) => {
      const toolRes = await client.query('SELECT * FROM user_tools WHERE id = $1', [toolId]);
      if (toolRes.rows.length === 0) {
        return null;
      }

      const tool = toolRes.rows[0];
      if (tool.tool_status === 'active') {
        throw Object.assign(new Error('Tool is already approved and active.'), { status: 400 });
      }

      await client.query('UPDATE user_tools SET tool_status = $1 WHERE id = $2', ['active', toolId]);
      await client.query(
        `INSERT INTO ai_tools (
          name, slug, short_description, description, use_case,
          key_features, search_keywords, url, logo_url,
          category_id, category_name, category_icon, sub_category, micro_category,
          pricing_model, pricing_details,
          developer_name, model_version, platform_type, launch_date,
          tool_status, is_featured, integrations, rating, tags, source
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13, $14,
          $15, $16, $17,
          $18, $19, $20, $21,
          $22, $23, $24, $25, $26
        )`,
        [
          tool.name,
          tool.slug,
          tool.short_description,
          tool.description,
          tool.use_case,
          JSON.stringify(tool.key_features || []),
          JSON.stringify(tool.search_keywords || []),
          tool.url,
          tool.logo_url,
          tool.category_id,
          tool.category_name,
          tool.category_icon,
          tool.sub_category || null,
          tool.micro_category || null,
          tool.pricing_model,
          tool.pricing_details,
          tool.developer_name,
          tool.model_version,
          tool.platform_type,
          tool.launch_date,
          'active',
          Boolean(tool.is_featured),
          JSON.stringify(tool.integrations || []),
          tool.rating ?? 4.5,
          JSON.stringify(tool.tags || []),
          tool.source,
        ]
      );
      return tool.name as string;
    });

    if (!approvedName) {
      return res.status(404).json({ message: 'Tool not found.' });
    }

    globalCache.deleteByPrefix('tools-');
    globalCache.deleteByPrefix('user-tools-');
    globalCache.delete('categories-all');

    await logAuditEvent(getCallerName(req), 'Approved Pending Tool', approvedName, 'Inserted into Global Registry.');
    const { io } = await import('../lib/socket.js');
    if (io) io.to('authenticated').emit('refresh_matrix');
    triggerRealTimeUpdate().catch(() => {});

    res.json({ success: true, message: 'Tool successfully approved and globally registered.' });
  } catch (err: any) {
    if (err?.status === 400) {
      return res.status(400).json({ message: err.message });
    }
    console.error('Approve Tool Error:', err);
    res.status(500).json({ message: 'Failed to approve tool.' });
  }
});

// Restricted to owner to prevent unauthenticated account enumeration
router.get('/check-availability', authorize(['owner']), async (req, res) => {
  const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  const username = typeof req.query.username === 'string' ? req.query.username.trim().toLowerCase() : '';
  try {
    let exists = false;
    if (email) {
      const check = await query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
      if (check.rows.length > 0) exists = true;
    }
    if (username) {
      const check = await query('SELECT id FROM users WHERE LOWER(username) = $1', [username]);
      if (check.rows.length > 0) exists = true;
    }
    res.json({ available: !exists });
  } catch {
    res.status(500).json({ message: 'Verification failed' });
  }
});

router.get('/identities', authorize(['owner']), async (_req, res) => {
  try {
    const cacheKey = 'admin-identities';
    const cachedData = globalCache.get(cacheKey);
    if (cachedData) return res.json(cachedData);

    const result = await query(
      'SELECT id, username AS name, email, LOWER(role) AS role, created_at AS "lastLogin", must_change_password AS pending FROM users ORDER BY created_at ASC'
    );

    let adminSeq = 1;
    let userSeq = 1;
    const mapped = result.rows.map((user) => {
      const isOwner = String(user.role || '').toLowerCase() === 'owner';
      const prefix = isOwner ? 'OID-' : 'MID-';
      const seqNum = isOwner ? adminSeq++ : userSeq++;
      return {
        ...user,
        role: isOwner ? 'owner' : 'member',
        display_id: `${prefix}${String(seqNum).padStart(3, '0')}`,
        status: user.pending ? 'Pending' : 'Active',
      };
    });

    mapped.sort((a, b) => new Date(b.lastLogin).getTime() - new Date(a.lastLogin).getTime());
    globalCache.set(cacheKey, mapped, 2000);
    res.json(mapped);
  } catch (err) {
    console.error('Fetch Identities Error:', err);
    res.status(500).json({ message: 'Failed to retrieve identity matrix.' });
  }
});

router.patch('/identities/:id', authorize(['owner']), async (req, res) => {
  const { id } = req.params;
  const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const role = typeof req.body?.role === 'string' ? req.body.role.trim().toLowerCase() : '';

  if (!username || !email || !role) {
    return res.status(400).json({ message: 'Username, email, and role are required.' });
  }

  if (!['owner', 'member'].includes(role)) {
    return res.status(400).json({ message: 'Invalid role. Must be owner or member.' });
  }

  try {
    const emailCheck = await query('SELECT id FROM users WHERE LOWER(email) = $1 AND id != $2', [email, id]);
    if (emailCheck.rows.length > 0) {
      return res.status(400).json({ message: 'Email is already in use by another node.' });
    }

    const usernameCheck = await query('SELECT id FROM users WHERE LOWER(username) = $1 AND id != $2', [username.toLowerCase(), id]);
    if (usernameCheck.rows.length > 0) {
      return res.status(400).json({ message: 'Username is already in use by another node.' });
    }

    const updateRes = await query(
      'UPDATE users SET username = $1, email = $2, role = $3, token_version = COALESCE(token_version, 1) + 1 WHERE id = $4 RETURNING id',
      [username, email, role, id]
    );
    if (updateRes.rows.length === 0) {
      return res.status(404).json({ message: 'Identity node not found.' });
    }

    invalidateUserAuthCache(Number(id));
    globalCache.delete('admin-identities');
    globalCache.delete('admin-audit-logs');

    await logAuditEvent(getCallerName(req), 'Updated Identity Node', username, `Role updated to ${role}, Email to ${email}`);
    triggerRealTimeUpdate().catch(() => {});

    const { io } = await import('../lib/socket.js');
    if (io) io.to('authenticated').emit('refresh_matrix');

    res.json({ success: true, message: 'Identity updated successfully.' });
  } catch (err) {
    console.error('Update Identity Error:', err);
    res.status(500).json({ message: 'Failed to update identity.' });
  }
});

// Owner-initiated secure passkey reset (replaces insecure self-service auto-recover)
router.post('/identities/:id/reset-password', authorize(['owner']), async (req, res) => {
  const { id } = req.params;
  try {
    const tempPasskey = `MH@${crypto.randomBytes(8).toString('base64url')}`;
    const hashedPass = await bcrypt.hash(tempPasskey, 12);

    const updated = await query(
      `UPDATE users 
       SET passkey = $1, must_change_password = TRUE, token_version = COALESCE(token_version, 1) + 1 
       WHERE id = $2 
       RETURNING id, username, email`,
      [hashedPass, id]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ message: 'Identity node not found.' });
    }

    invalidateUserAuthCache(Number(id));
    await logSecurityEvent('Admin Password Reset Issued', 'Medium', `IP: ${req.ip || 'Unknown'}`, updated.rows[0].username);
    await logAuditEvent(getCallerName(req), 'Reset Identity Passkey', updated.rows[0].username, 'Temporary passkey issued with forced reset.');

    res.json({
      success: true,
      temporaryPasskey: tempPasskey,
      username: updated.rows[0].username,
    });
  } catch (err) {
    console.error('Admin reset password error:', err);
    res.status(500).json({ message: 'Failed to reset passkey.' });
  }
});

router.delete('/identities/:id', authorize(['owner']), async (req, res) => {
  const { id } = req.params;
  try {
    const targetUser = await query('SELECT LOWER(role) AS role, username FROM users WHERE id = $1', [id]);
    if (targetUser.rows.length === 0) {
      return res.status(404).json({ message: 'Identity node not found.' });
    }
    if (targetUser.rows[0].role === 'owner') {
      return res.status(403).json({ message: 'Cannot purge an owner identity node.' });
    }

    await query('DELETE FROM users WHERE id = $1', [id]);
    invalidateUserAuthCache(Number(id));
    globalCache.delete('admin-identities');
    globalCache.delete('admin-audit-logs');

    await logAuditEvent(getCallerName(req), 'Purged Identity Node', targetUser.rows[0].username, 'Account permanently removed from identity matrix.');
    triggerRealTimeUpdate().catch(() => {});

    const { io } = await import('../lib/socket.js');
    if (io) io.to('authenticated').emit('refresh_matrix');

    res.json({ success: true, message: 'Identity node purged from matrix.' });
  } catch (err) {
    console.error('Delete Identity Error:', err);
    res.status(500).json({ message: 'Failed to purge identity node.' });
  }
});

router.get('/backups', authorize(['owner']), async (_req, res) => {
  try {
    const cacheKey = 'admin-backups';
    const cachedData = globalCache.get(cacheKey);
    if (cachedData) return res.json(cachedData);

    const result = await query('SELECT backup_id, type, size, status, created_at FROM system_snapshots ORDER BY created_at DESC');
    const backups = result.rows.map((row) => ({
      id: row.backup_id,
      date: new Date(row.created_at).toISOString().replace('T', ' ').substring(0, 16),
      size: row.size,
      type: row.type,
      status: row.status,
      encrypted: false,
    }));
    globalCache.set(cacheKey, backups, 2000);
    res.json(backups);
  } catch (err) {
    console.error('Fetch Backups Error:', err);
    res.status(500).json({ message: 'Failed to retrieve snapshot matrix.' });
  }
});

router.post('/backups', authorize(['owner']), async (req, res) => {
  const backupType = typeof req.body?.type === 'string' && req.body.type.trim() ? req.body.type.trim() : 'Full System';
  const backupId = `SNP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  try {
    const backupPayload: Record<string, any[]> = {};

    if (backupType === 'Database Only' || backupType === 'Full System') {
      const [usersResult, aiToolsResult, userToolsResult, categoriesResult] = await Promise.all([
        query('SELECT id, email, username, passkey, role, must_change_password, token_version, created_at FROM users'),
        query('SELECT * FROM ai_tools'),
        query('SELECT * FROM user_tools'),
        query('SELECT * FROM categories'),
      ]);
      backupPayload.users = usersResult.rows;
      backupPayload.ai_tools = aiToolsResult.rows;
      backupPayload.user_tools = userToolsResult.rows;
      backupPayload.categories = categoriesResult.rows;
    } else if (backupType === 'Tools Only') {
      const [aiToolsResult, userToolsResult] = await Promise.all([
        query('SELECT * FROM ai_tools'),
        query('SELECT * FROM user_tools'),
      ]);
      backupPayload.ai_tools = aiToolsResult.rows;
      backupPayload.user_tools = userToolsResult.rows;
    } else {
      // Delta Sync: recent 24h changes
      const [aiToolsResult, userToolsResult] = await Promise.all([
        query("SELECT * FROM ai_tools WHERE created_at >= NOW() - INTERVAL '24 hours'"),
        query("SELECT * FROM user_tools WHERE created_at >= NOW() - INTERVAL '24 hours'"),
      ]);
      backupPayload.ai_tools = aiToolsResult.rows;
      backupPayload.user_tools = userToolsResult.rows;
    }

    const payloadStr = JSON.stringify(backupPayload);
    const sizeKB = (Buffer.byteLength(payloadStr, 'utf8') / 1024).toFixed(1);
    const size = parseFloat(sizeKB) > 1024 ? `${(parseFloat(sizeKB) / 1024).toFixed(2)} MB` : `${sizeKB} KB`;

    const result = await query(
      'INSERT INTO system_snapshots (backup_id, type, size, status, payload) VALUES ($1, $2, $3, $4, $5) RETURNING backup_id, type, size, status, created_at',
      [backupId, backupType, size, 'Completed', payloadStr]
    );

    globalCache.delete('admin-backups');
    await logAuditEvent(getCallerName(req), 'Initialized Snapshot', backupId, `Created ${backupType} snapshot (${size}).`);

    const newBackup = {
      id: result.rows[0].backup_id,
      date: new Date(result.rows[0].created_at).toISOString().replace('T', ' ').substring(0, 16),
      size: result.rows[0].size,
      type: result.rows[0].type,
      status: result.rows[0].status,
      encrypted: false,
    };

    const { io } = await import('../lib/socket.js');
    if (io) io.to('role:owner').emit('backup_update', newBackup);

    res.json(newBackup);
  } catch (err) {
    console.error('Create Backup Error:', err);
    res.status(500).json({ message: 'Failed to initialize snapshot.' });
  }
});

// Atomic restore using a dedicated PoolClient transaction
router.post('/backups/:backup_id/restore', authorize(['owner']), async (req, res) => {
  const backup_id = req.params.backup_id as string;
  try {
    const result = await query('SELECT payload FROM system_snapshots WHERE backup_id = $1', [backup_id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Snapshot not found.' });
    }

    const snapshot = result.rows[0];
    if (!snapshot.payload) {
      return res.status(400).json({ message: 'Snapshot payload is empty or not formatted correctly.' });
    }

    const parsed = typeof snapshot.payload === 'string' ? JSON.parse(snapshot.payload) : snapshot.payload;
    const { users, ai_tools, user_tools, categories } = parsed;

    await withTransaction(async (client) => {
      if (Array.isArray(categories) && categories.length > 0) {
        await client.query('TRUNCATE TABLE categories RESTART IDENTITY CASCADE');
        for (const c of categories) {
          await client.query(
            'INSERT INTO categories (id, name, description, icon) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
            [c.id, c.name, c.description || '', c.icon || '📦']
          );
        }
      }

      if (Array.isArray(users) && users.length > 0) {
        await client.query('TRUNCATE TABLE users RESTART IDENTITY CASCADE');
        for (const u of users) {
          await client.query(
            `INSERT INTO users (id, email, username, passkey, role, must_change_password, token_version, created_at) 
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              u.id,
              String(u.email || '').toLowerCase(),
              u.username,
              u.passkey,
              String(u.role || '').toLowerCase() === 'owner' ? 'owner' : 'member',
              Boolean(u.must_change_password),
              Number(u.token_version || 1),
              u.created_at || new Date(),
            ]
          );
        }
        await client.query("SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1))");
      }

      const restoreToolTable = async (tableName: 'ai_tools' | 'user_tools', rows: any[]) => {
        await client.query(`TRUNCATE TABLE ${tableName} RESTART IDENTITY CASCADE`);
        if (rows.length === 0) return;

        const placeholders = TOOL_RESTORE_COLUMNS.map((_, idx) => `$${idx + 1}`).join(', ');
        const insertSql = `INSERT INTO ${tableName} (${TOOL_RESTORE_COLUMNS.join(', ')}) VALUES (${placeholders})`;

        for (const t of rows) {
          await client.query(insertSql, [
            t.id,
            t.name,
            t.slug,
            t.short_description,
            t.description,
            t.use_case,
            JSON.stringify(t.key_features || []),
            JSON.stringify(t.search_keywords || []),
            t.url,
            t.logo_url,
            t.category_id,
            t.category_name,
            t.category_icon,
            t.sub_category || null,
            t.micro_category || null,
            t.pricing_model,
            t.pricing_details,
            t.developer_name,
            t.model_version,
            t.platform_type,
            t.launch_date,
            t.tool_status,
            Boolean(t.is_featured),
            JSON.stringify(t.integrations || []),
            t.rating ?? 4.5,
            JSON.stringify(t.tags || []),
            t.source,
            t.is_active !== undefined ? Boolean(t.is_active) : true,
            t.is_archived !== undefined ? Boolean(t.is_archived) : false,
            t.created_at || new Date(),
          ]);
        }
        await client.query(`SELECT setval(pg_get_serial_sequence('${tableName}', 'id'), COALESCE((SELECT MAX(id) FROM ${tableName}), 1))`);
      };

      if (Array.isArray(ai_tools)) {
        await restoreToolTable('ai_tools', ai_tools);
      }
      if (Array.isArray(user_tools)) {
        await restoreToolTable('user_tools', user_tools);
      }
    });

    globalCache.clear();
    await logAuditEvent(getCallerName(req), 'Restored Snapshot', backup_id, 'Atomically restored database state from snapshot.');

    const { io } = await import('../lib/socket.js');
    if (io) io.to('authenticated').emit('refresh_matrix');
    triggerRealTimeUpdate().catch(() => {});

    res.json({ success: true, message: `System database restored successfully to snapshot ${backup_id}` });
  } catch (err) {
    console.error('Restore Snapshot Error:', err);
    res.status(500).json({ message: 'Restoration sequence failed.' });
  }
});

// Download redacted backup JSON (never exports passkey hashes)
router.get('/backups/:backup_id/download', authorize(['owner']), async (req, res) => {
  const { backup_id } = req.params;
  const { scope } = req.query;
  try {
    const result = await query('SELECT payload FROM system_snapshots WHERE backup_id = $1', [backup_id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Snapshot not found.' });
    }

    const row = result.rows[0];
    const payloadObj = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    const safeUsers = Array.isArray(payloadObj?.users)
      ? payloadObj.users.map(({ passkey: _redacted, ...rest }: any) => rest)
      : [];

    let filteredPayload: Record<string, any>;
    let filename: string;

    if (scope === 'users') {
      filteredPayload = { users: safeUsers };
      filename = `backup-${backup_id}-users.json`;
    } else if (scope === 'tools') {
      filteredPayload = {
        ai_tools: payloadObj.ai_tools || [],
        user_tools: payloadObj.user_tools || [],
      };
      filename = `backup-${backup_id}-tools.json`;
    } else {
      filteredPayload = {
        users: safeUsers,
        ai_tools: payloadObj.ai_tools || [],
        user_tools: payloadObj.user_tools || [],
        categories: payloadObj.categories || [],
      };
      filename = `backup-${backup_id}-all.json`;
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(JSON.stringify(filteredPayload, null, 2));
  } catch (err) {
    console.error('Download Backup Error:', err);
    res.status(500).json({ message: 'Failed to download backup snapshot.' });
  }
});

router.delete('/backups/:backup_id', authorize(['owner']), async (req, res) => {
  const backup_id = req.params.backup_id as string;
  try {
    const delRes = await query('DELETE FROM system_snapshots WHERE backup_id = $1', [backup_id]);
    if (delRes.rowCount === 0) {
      return res.status(404).json({ message: 'Snapshot not found.' });
    }

    globalCache.delete('admin-backups');
    await logAuditEvent(getCallerName(req), 'Purged Snapshot', backup_id, 'Snapshot record deleted.');

    const { io } = await import('../lib/socket.js');
    if (io) io.to('role:owner').emit('backup_purge', backup_id);

    res.json({ success: true, message: 'Snapshot purged from matrix.' });
  } catch (err) {
    console.error('Delete Backup Error:', err);
    res.status(500).json({ message: 'Failed to purge snapshot.' });
  }
});

export default router;
