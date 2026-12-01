import { Router } from 'express';
import { query } from '../lib/db.js';
import { authorize, AuthenticatedUser, getCallerName } from '../middleware/auth.js';
import { logAuditEvent } from '../lib/logger.js';

const router = Router();

// ---- Saved Tools (User-scoped DB persistence) ----
router.get('/saved-tools', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  try {
    const result = await query('SELECT tool_id FROM user_saved_tools WHERE user_id = $1 ORDER BY created_at DESC', [
      authUser.id,
    ]);
    res.json({ toolIds: result.rows.map((r) => r.tool_id) });
  } catch (err) {
    console.error('Get saved tools error:', err);
    res.status(500).json({ message: 'Failed to retrieve saved tools.' });
  }
});

router.post('/saved-tools/:toolId', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const toolId = Number(req.params.toolId);
  if (!Number.isFinite(toolId)) return res.status(400).json({ message: 'Invalid toolId' });

  try {
    await query('INSERT INTO user_saved_tools (user_id, tool_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      authUser.id,
      toolId,
    ]);
    res.json({ success: true });
  } catch (err) {
    console.error('Save tool error:', err);
    res.status(500).json({ message: 'Failed to save tool.' });
  }
});

router.delete('/saved-tools/:toolId', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const toolId = Number(req.params.toolId);
  if (!Number.isFinite(toolId)) return res.status(400).json({ message: 'Invalid toolId' });

  try {
    await query('DELETE FROM user_saved_tools WHERE user_id = $1 AND tool_id = $2', [authUser.id, toolId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Unsave tool error:', err);
    res.status(500).json({ message: 'Failed to remove saved tool.' });
  }
});

// ---- Personal Collections ----
router.get('/collections', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  try {
    const result = await query(
      'SELECT id, name, tool_ids AS "toolIds", created_at FROM user_collections WHERE user_id = $1 ORDER BY created_at DESC',
      [authUser.id]
    );
    res.json({ collections: result.rows });
  } catch (err) {
    console.error('Get collections error:', err);
    res.status(500).json({ message: 'Failed to retrieve collections.' });
  }
});

router.post('/collections', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const toolIds = Array.isArray(req.body?.toolIds) ? req.body.toolIds : [];
  if (!name) return res.status(400).json({ message: 'Collection name is required.' });

  try {
    const result = await query(
      'INSERT INTO user_collections (user_id, name, tool_ids) VALUES ($1, $2, $3) RETURNING id, name, tool_ids AS "toolIds", created_at',
      [authUser.id, name, JSON.stringify(toolIds)]
    );
    res.status(201).json({ collection: result.rows[0] });
  } catch (err) {
    console.error('Create collection error:', err);
    res.status(500).json({ message: 'Failed to create collection.' });
  }
});

router.patch('/collections/:id', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const { id } = req.params;
  const { name, toolIds } = req.body || {};

  try {
    const result = await query(
      `UPDATE user_collections 
       SET name = COALESCE($1, name), tool_ids = COALESCE($2, tool_ids) 
       WHERE id = $3 AND user_id = $4 
       RETURNING id, name, tool_ids AS "toolIds"`,
      [name ?? null, Array.isArray(toolIds) ? JSON.stringify(toolIds) : null, id, authUser.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ message: 'Collection not found.' });
    res.json({ collection: result.rows[0] });
  } catch (err) {
    console.error('Update collection error:', err);
    res.status(500).json({ message: 'Failed to update collection.' });
  }
});

router.delete('/collections/:id', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const { id } = req.params;
  try {
    const result = await query('DELETE FROM user_collections WHERE id = $1 AND user_id = $2', [id, authUser.id]);
    if (result.rowCount === 0) return res.status(404).json({ message: 'Collection not found.' });
    res.json({ success: true });
  } catch (err) {
    console.error('Delete collection error:', err);
    res.status(500).json({ message: 'Failed to delete collection.' });
  }
});

// ---- Persistent Platform Settings & Feature Flags ----
router.get('/settings/:key', authorize(['owner', 'member']), async (req, res) => {
  const key = String(req.params.key || '').trim();
  if (!['feature_flags', 'platform_config'].includes(key)) {
    return res.status(400).json({ message: 'Unsupported settings key.' });
  }
  try {
    const result = await query('SELECT value, updated_at FROM platform_settings WHERE key = $1', [key]);
    if (result.rows.length === 0) return res.json({ value: null });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Get platform setting error:', err);
    res.status(500).json({ message: 'Failed to retrieve setting.' });
  }
});

router.put('/settings/:key', authorize(['owner']), async (req, res) => {
  const key = String(req.params.key || '').trim();
  if (!['feature_flags', 'platform_config'].includes(key)) {
    return res.status(400).json({ message: 'Unsupported settings key.' });
  }
  const value = req.body?.value;
  if (value === undefined) return res.status(400).json({ message: 'Setting value is required.' });

  try {
    const caller = getCallerName(req);
    await query(
      `INSERT INTO platform_settings (key, value, updated_by, updated_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP`,
      [key, JSON.stringify(value), caller]
    );
    await logAuditEvent(caller, 'Updated Platform Settings', key, 'Configuration persisted to PostgreSQL.');
    res.json({ success: true });
  } catch (err) {
    console.error('Put platform setting error:', err);
    res.status(500).json({ message: 'Failed to save setting.' });
  }
});

export default router;
