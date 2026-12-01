import { Router } from 'express';
import { query } from '../lib/db.js';
import { triggerRealTimeUpdate } from '../lib/realtime.js';
import { io } from '../lib/socket.js';
import { authorize, AuthenticatedUser } from '../middleware/auth.js';
import { globalCache } from '../lib/cache.js';

const router = Router();

function toJsonStringArray(val: unknown): string {
  if (Array.isArray(val)) return JSON.stringify(val);
  if (typeof val === 'string') {
    return JSON.stringify(
      val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }
  return JSON.stringify([]);
}

router.get('/', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = 30;
  const offset = (page - 1) * limit;
  const { category, platform, pricing, search, all, featured } = req.query;

  const cacheKey = `user-tools-${page}-${category || ''}-${platform || ''}-${pricing || ''}-${featured || ''}-${search || ''}-${all || ''}`;
  const cachedData = globalCache.get(cacheKey);
  if (cachedData) {
    return res.json(cachedData);
  }

  try {
    const selectCols =
      'id, created_by, name, slug, short_description, description, url, logo_url, category_id, category_name, category_icon, sub_category, micro_category, pricing_model, pricing_details, developer_name, model_version, platform_type, launch_date, tool_status, is_featured, rating, source, is_active, is_archived, created_at, tags';
    let whereClause = ' WHERE is_archived = false';
    const params: any[] = [];

    if (category && category !== 'all') {
      params.push(category);
      whereClause += ` AND (category_name = $${params.length} OR category_id = $${params.length})`;
    }

    if (platform && platform !== 'all') {
      params.push(`%${platform}%`);
      whereClause += ` AND platform_type ILIKE $${params.length}`;
    }

    if (pricing && pricing !== 'all') {
      params.push(String(pricing).toLowerCase());
      whereClause += ` AND LOWER(COALESCE(pricing_model, 'free')) = $${params.length}`;
    }

    if (featured === 'true') {
      whereClause += ' AND is_featured = true';
    }

    if (search) {
      params.push(`%${search}%`);
      whereClause += ` AND (name ILIKE $${params.length} OR description ILIKE $${params.length} OR url ILIKE $${params.length})`;
    }

    const countResult = await query(`SELECT COUNT(*) FROM user_tools${whereClause}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    let queryStr = `SELECT ${selectCols} FROM user_tools${whereClause} ORDER BY name ASC`;
    const listParams = [...params];
    if (all !== 'true') {
      queryStr += ` LIMIT $${listParams.length + 1} OFFSET $${listParams.length + 2}`;
      listParams.push(limit, offset);
    }

    const result = await query(queryStr, listParams);
    const responsePayload = {
      tools: result.rows,
      pagination: {
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
        currentPage: page,
      },
    };

    globalCache.set(cacheKey, responsePayload, 2000);
    res.json(responsePayload);
  } catch (err) {
    console.error('Fetch User Tools Error:', err);
    res.status(500).json({ message: 'User neural catalog synchronization failure.' });
  }
});

router.post('/', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const body = req.body || {};

  const name = body.name;
  const category_name = body.category_name;
  const category_id = body.category_id;

  if (!name || !category_name) {
    return res.status(400).json({ message: 'Asset Name and Sector are required for registration.' });
  }

  try {
    let resolvedCategoryId = category_id || '';
    let resolvedCategoryName = category_name;
    let resolvedCategoryIcon = body.category_icon || '📦';

    const catRes = await query('SELECT * FROM categories WHERE name = $1 OR id = $2', [
      category_name,
      category_id || '',
    ]);
    if (catRes.rows.length > 0) {
      resolvedCategoryId = catRes.rows[0].id;
      resolvedCategoryName = catRes.rows[0].name;
      resolvedCategoryIcon = catRes.rows[0].icon;
    }

    const isOwner = authUser.role === 'owner';
    const isFeatured = isOwner
      ? body.is_featured === true || body.is_featured === 'true' || body.featured === true
      : false;
    const finalToolStatus = isOwner ? body.tool_status || 'active' : 'pending';
    const parsedRating = parseFloat(body.rating) || 0;
    const resolvedUrl = body.url || body.website_url || '';
    const resolvedPricing = body.pricing_model || body.pricing_type || 'Free';
    const resolvedModel = body.model_version || body.ai_model_used || '';
    const rawPlatform = body.platform_type || body.platform_support || 'Web';
    const resolvedPlatform = Array.isArray(rawPlatform) ? rawPlatform.join(', ') : rawPlatform;

    const insertRes = await query(
      `INSERT INTO user_tools (
        created_by, name, slug, short_description, description, use_case,
        key_features, search_keywords, url, logo_url,
        category_id, category_name, category_icon, sub_category, micro_category,
        pricing_model, pricing_details,
        developer_name, model_version, platform_type, launch_date,
        tool_status, is_featured, integrations, rating, tags, source
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10,
        $11, $12, $13, $14, $15,
        $16, $17, $18,
        $19, $20, $21, $22,
        $23, $24, $25, $26, $27
      ) RETURNING id`,
      [
        authUser.id,
        name,
        body.slug || '',
        body.short_description || '',
        body.description || '',
        body.use_case || '',
        toJsonStringArray(body.key_features),
        toJsonStringArray(body.search_keywords),
        resolvedUrl,
        body.logo_url || null,
        resolvedCategoryId,
        resolvedCategoryName,
        resolvedCategoryIcon,
        body.sub_category || null,
        body.micro_category || null,
        resolvedPricing,
        body.pricing_details || resolvedPricing,
        body.developer_name || '',
        resolvedModel,
        resolvedPlatform,
        body.launch_date || '',
        finalToolStatus,
        isFeatured,
        toJsonStringArray(body.integrations),
        parsedRating,
        toJsonStringArray(body.tags),
        body.source || 'user',
      ]
    );

    const insertedId = insertRes.rows[0].id;
    globalCache.deleteByPrefix('user-tools-');

    if (!isOwner && io) {
      io.to('role:owner').emit('tool_submitted_for_review', {
        id: insertedId,
        name,
        user: authUser.username,
      });
      io.to('role:owner').emit('notification', {
        title: 'Tool Uploaded',
        desc: `${name} has been submitted for review.`,
        type: 'zap',
        roles: ['owner'],
      });
    }

    triggerRealTimeUpdate().catch(() => {});
    res.status(201).json({ success: true, id: insertedId, message: 'User intelligence asset registered.' });
  } catch (err) {
    console.error('Add User Tool Error:', err);
    res.status(500).json({ message: 'Failed to integrate user neural node.' });
  }
});

router.get('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query('SELECT * FROM user_tools WHERE id = $1 AND is_archived = false', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'User intelligence asset not found.' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Fetch User Tool ID Error:', err);
    res.status(500).json({ message: 'User intelligence node mapping failed.' });
  }
});

router.patch('/:id', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const { id } = req.params;
  const body = req.body || {};

  try {
    const existingRes = await query('SELECT id, created_by FROM user_tools WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ message: 'User intelligence asset not found.' });
    }

    const existing = existingRes.rows[0];
    if (authUser.role !== 'owner' && existing.created_by !== authUser.id) {
      return res.status(403).json({ message: 'You can only modify tools you submitted.' });
    }

    let resolvedCategoryId = body.category_id;
    let resolvedCategoryName = body.category_name;
    let resolvedCategoryIcon = body.category_icon;

    if (body.category_name || body.category_id) {
      const catRes = await query('SELECT * FROM categories WHERE name = $1 OR id = $2', [
        body.category_name || '',
        body.category_id || '',
      ]);
      if (catRes.rows.length > 0) {
        resolvedCategoryId = catRes.rows[0].id;
        resolvedCategoryName = catRes.rows[0].name;
        resolvedCategoryIcon = catRes.rows[0].icon;
      }
    }

    const updateFields: string[] = [];
    const params: any[] = [];
    const addField = (col: string, val: any) => {
      if (val !== undefined) {
        params.push(val);
        updateFields.push(`${col} = $${params.length}`);
      }
    };

    addField('name', body.name);
    addField('slug', body.slug);
    addField('short_description', body.short_description);
    addField('description', body.description);
    addField('use_case', body.use_case);
    addField('url', body.url !== undefined ? body.url : body.website_url);
    addField('logo_url', body.logo_url);
    addField('category_id', resolvedCategoryId);
    addField('category_name', resolvedCategoryName);
    addField('category_icon', resolvedCategoryIcon);
    addField('sub_category', body.sub_category);
    addField('micro_category', body.micro_category);
    addField('pricing_model', body.pricing_model !== undefined ? body.pricing_model : body.pricing_type);
    addField('pricing_details', body.pricing_details);
    addField('developer_name', body.developer_name);
    addField('model_version', body.model_version !== undefined ? body.model_version : body.ai_model_used);

    const rawPlatform = body.platform_type !== undefined ? body.platform_type : body.platform_support;
    if (rawPlatform !== undefined) {
      addField('platform_type', Array.isArray(rawPlatform) ? rawPlatform.join(', ') : rawPlatform);
    }

    addField('launch_date', body.launch_date);

    // Only owners may approve/feature/archive
    if (authUser.role === 'owner') {
      addField('tool_status', body.tool_status);
      addField('is_archived', body.is_archived);
      addField('is_active', body.is_active);
      const rawFeatured = body.is_featured !== undefined ? body.is_featured : body.featured;
      if (rawFeatured !== undefined) {
        addField('is_featured', rawFeatured === true || rawFeatured === 'true' || rawFeatured === 'Yes');
      }
    }

    if (body.key_features !== undefined) addField('key_features', toJsonStringArray(body.key_features));
    if (body.search_keywords !== undefined) addField('search_keywords', toJsonStringArray(body.search_keywords));
    if (body.integrations !== undefined) addField('integrations', toJsonStringArray(body.integrations));
    if (body.tags !== undefined) addField('tags', toJsonStringArray(body.tags));
    if (body.rating !== undefined) addField('rating', parseFloat(body.rating) || 0);

    if (updateFields.length > 0) {
      params.push(id);
      await query(`UPDATE user_tools SET ${updateFields.join(', ')} WHERE id = $${params.length}`, params);
      globalCache.deleteByPrefix('user-tools-');
    }

    triggerRealTimeUpdate().catch(() => {});
    res.json({ success: true, message: 'User asset protocols updated.' });
  } catch (err) {
    console.error('PATCH User Asset Error:', err);
    res.status(500).json({ message: 'User protocol update failed.' });
  }
});

router.delete('/:id', authorize(['owner', 'member']), async (req, res) => {
  const authUser = (req as any).user as AuthenticatedUser;
  const { id } = req.params;

  try {
    const existingRes = await query('SELECT id, created_by FROM user_tools WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ message: 'User intelligence asset not found.' });
    }

    if (authUser.role !== 'owner' && existingRes.rows[0].created_by !== authUser.id) {
      return res.status(403).json({ message: 'You can only delete tools you submitted.' });
    }

    await query('DELETE FROM user_tools WHERE id = $1', [id]);
    globalCache.deleteByPrefix('user-tools-');
    triggerRealTimeUpdate().catch(() => {});
    res.json({ success: true, message: 'User asset permanently terminated from registry.' });
  } catch {
    res.status(500).json({ message: 'Termination protocol failed.' });
  }
});

export default router;
