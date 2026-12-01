import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { query, withTransaction } from '../lib/db.js';
import { triggerRealTimeUpdate } from '../lib/realtime.js';
import { io } from '../lib/socket.js';
import { authorize } from '../middleware/auth.js';
import { globalCache } from '../lib/cache.js';
import { validateExternalProxyUrl } from '../lib/ssrf.js';

const router = Router();

const proxyLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 60,
  message: { error: 'Too many proxy preview requests, please try again shortly.' },
  standardHeaders: true,
  legacyHeaders: false,
});

function toJsonArrayString(val: unknown): string {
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

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

router.get('/', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = 30;
  const offset = (page - 1) * limit;
  const { category, platform, pricing, search, all, featured } = req.query;

  const cacheKey = `tools-${page}-${category || ''}-${platform || ''}-${pricing || ''}-${featured || ''}-${search || ''}-${all || ''}`;
  const cachedData = globalCache.get(cacheKey);
  if (cachedData) {
    return res.json(cachedData);
  }

  try {
    const selectCols =
      'id, name, slug, short_description, description, url, logo_url, category_id, category_name, category_icon, sub_category, micro_category, pricing_model, pricing_details, developer_name, model_version, platform_type, launch_date, tool_status, is_featured, rating, source, is_active, is_archived, created_at, tags';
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
      const pLower = String(pricing).toLowerCase();
      if (pLower === 'paid') {
        whereClause += ` AND LOWER(COALESCE(pricing_model, 'free')) IN ('paid', 'premium', 'enterprise')`;
      } else {
        params.push(pLower);
        whereClause += ` AND LOWER(COALESCE(pricing_model, 'free')) = $${params.length}`;
      }
    }

    if (featured === 'true') {
      whereClause += ' AND is_featured = true';
    }

    if (search) {
      params.push(`%${search}%`);
      whereClause += ` AND (name ILIKE $${params.length} OR description ILIKE $${params.length} OR url ILIKE $${params.length})`;
    }

    const countResult = await query(`SELECT COUNT(*) FROM ai_tools${whereClause}`, params);
    const total = parseInt(countResult.rows[0].count, 10);

    let queryStr = `SELECT ${selectCols} FROM ai_tools${whereClause} ORDER BY name ASC`;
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

    globalCache.set(cacheKey, responsePayload, 5000);
    res.json(responsePayload);
  } catch (err) {
    console.error('Fetch Tools Error:', err);
    res.status(500).json({ message: 'Neural catalog synchronization failure.' });
  }
});

// Bulk integrate intelligence assets (allows up to 50MB specifically on this endpoint)
router.post('/bulk', express.json({ limit: '50mb' }), authorize(['owner']), async (req, res) => {
  const { tools } = req.body || {};
  if (!Array.isArray(tools)) {
    return res.status(400).json({ message: 'Payload must contain a tools array.' });
  }

  const results = {
    success: 0,
    failed: 0,
    errors: [] as string[],
  };

  try {
    // Pre-fetch categories once instead of querying per tool
    const allCats = await query('SELECT id, name, icon FROM categories');
    const catById = new Map<string, any>();
    const catByName = new Map<string, any>();
    for (const c of allCats.rows) {
      catById.set(String(c.id).toLowerCase(), c);
      catByName.set(String(c.name).toLowerCase(), c);
    }

    await withTransaction(async (client) => {
      for (const tool of tools) {
        const name = tool?.name;
        const category_name = tool?.category_name;
        const category_id = tool?.category_id;

        if (!name || !category_name) {
          results.failed++;
          results.errors.push(`Tool "${name || 'Unnamed'}" missing Name or Sector (category_name).`);
          continue;
        }

        const catMatch =
          (category_id && catById.get(String(category_id).toLowerCase())) ||
          catByName.get(String(category_name).toLowerCase());

        const resolvedCategoryId = catMatch?.id || category_id || '';
        const resolvedCategoryName = catMatch?.name || category_name;
        const resolvedCategoryIcon = catMatch?.icon || tool.category_icon || '📦';

        const resolvedUrl = tool.url || tool.website_url || '';
        const resolvedPricing = tool.pricing_model || tool.pricing_type || 'Free';
        const resolvedModel = tool.model_version || tool.ai_model_used || '';
        const rawPlatform = tool.platform_type || tool.platform_support || 'Web';
        const resolvedPlatform = Array.isArray(rawPlatform) ? rawPlatform.join(', ') : rawPlatform;
        const rawFeatured = tool.is_featured !== undefined ? tool.is_featured : tool.featured;
        const isFeatured = rawFeatured === true || rawFeatured === 'true' || rawFeatured === 'Yes';
        const parsedRating = parseFloat(tool.rating) || 0;

        const rowValues = [
          name,
          tool.slug || '',
          tool.short_description || '',
          tool.description || '',
          tool.use_case || '',
          toJsonArrayString(tool.key_features),
          toJsonArrayString(tool.search_keywords),
          resolvedUrl,
          tool.logo_url || null,
          resolvedCategoryId,
          resolvedCategoryName,
          resolvedCategoryIcon,
          tool.sub_category || null,
          tool.micro_category || null,
          resolvedPricing,
          tool.pricing_details || resolvedPricing,
          tool.developer_name || '',
          resolvedModel,
          resolvedPlatform,
          tool.launch_date || '',
          tool.tool_status || 'active',
          isFeatured,
          toJsonArrayString(tool.integrations),
          parsedRating,
          toJsonArrayString(tool.tags),
          tool.source || 'manual',
        ];

        const upsertIntoTable = async (tableName: 'ai_tools' | 'user_tools') => {
          const checkRes = await client.query(
            `SELECT id FROM ${tableName} WHERE name = $1 OR ($2 != '' AND slug = $2)`,
            [name, tool.slug || '']
          );
          if (checkRes.rows.length > 0) {
            await client.query(
              `UPDATE ${tableName} SET
                name = $1, slug = $2, short_description = $3, description = $4, use_case = $5,
                key_features = $6, search_keywords = $7, url = $8, logo_url = $9,
                category_id = $10, category_name = $11, category_icon = $12, sub_category = $13, micro_category = $14,
                pricing_model = $15, pricing_details = $16,
                developer_name = $17, model_version = $18, platform_type = $19, launch_date = $20,
                tool_status = $21, is_featured = $22, integrations = $23, rating = $24, tags = $25, source = $26
              WHERE id = $27`,
              [...rowValues, checkRes.rows[0].id]
            );
          } else {
            await client.query(
              `INSERT INTO ${tableName} (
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
              rowValues
            );
          }
        };

        await upsertIntoTable('ai_tools');
        await upsertIntoTable('user_tools');
        results.success++;
      }
    });
  } catch (err: any) {
    console.error('Bulk Import Error:', err);
    return res.status(500).json({ message: 'Bulk import failed.', results });
  }

  globalCache.deleteByPrefix('tools-');
  globalCache.deleteByPrefix('user-tools-');
  globalCache.delete('categories-all');

  triggerRealTimeUpdate().catch(() => {});

  if (io && results.success > 0) {
    io.to('role:owner').emit('notification', {
      title: 'Bulk Import Completed',
      desc: `Successfully integrated ${results.success} assets.`,
      type: 'database',
      roles: ['owner'],
    });
    io.to('authenticated').emit('refresh_matrix');
  }

  res.json({
    success: true,
    message: `Processed bulk upload: ${results.success} integrated, ${results.failed} failed.`,
    results,
  });
});

// Add a new neural catalog asset manually
router.post('/', authorize(['owner']), async (req, res) => {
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

    const rawFeatured = body.is_featured !== undefined ? body.is_featured : body.featured;
    const isFeatured = rawFeatured === true || rawFeatured === 'true' || rawFeatured === 'Yes';
    const parsedRating = parseFloat(body.rating) || 0;
    const resolvedUrl = body.url || body.website_url || '';
    const resolvedPricing = body.pricing_model || body.pricing_type || 'Free';
    const resolvedModel = body.model_version || body.ai_model_used || '';
    const rawPlatform = body.platform_type || body.platform_support || 'Web';
    const resolvedPlatform = Array.isArray(rawPlatform) ? rawPlatform.join(', ') : rawPlatform;

    const params = [
      name,
      body.slug || '',
      body.short_description || '',
      body.description || '',
      body.use_case || '',
      toJsonArrayString(body.key_features),
      toJsonArrayString(body.search_keywords),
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
      body.tool_status || 'active',
      isFeatured,
      toJsonArrayString(body.integrations),
      parsedRating,
      toJsonArrayString(body.tags),
      body.source || 'manual',
    ];

    await withTransaction(async (client) => {
      const cols = `name, slug, short_description, description, use_case,
        key_features, search_keywords, url, logo_url,
        category_id, category_name, category_icon, sub_category, micro_category,
        pricing_model, pricing_details,
        developer_name, model_version, platform_type, launch_date,
        tool_status, is_featured, integrations, rating, tags, source`;
      const placeholders = params.map((_, idx) => `$${idx + 1}`).join(', ');
      await client.query(`INSERT INTO ai_tools (${cols}) VALUES (${placeholders})`, params);
      await client.query(`INSERT INTO user_tools (${cols}) VALUES (${placeholders})`, params);
    });

    globalCache.deleteByPrefix('tools-');
    globalCache.deleteByPrefix('user-tools-');
    globalCache.delete('categories-all');

    triggerRealTimeUpdate().catch(() => {});

    if (io) {
      io.to('authenticated').emit('notification', {
        title: 'New Tool Added',
        desc: `Asset "${name}" integrated successfully.`,
        type: 'zap',
        roles: ['owner', 'member'],
      });
      io.to('authenticated').emit('refresh_matrix');
    }

    res.status(201).json({ success: true, message: 'Intelligence asset integrated into matrix.' });
  } catch (err) {
    console.error('Add Tool Error:', err);
    res.status(500).json({ message: 'Failed to integrate neural node.' });
  }
});

// Hardened Gateway Proxy with SSRF IP validation and CSP sandbox isolation
router.get('/gateway/proxy', proxyLimiter, async (req, res) => {
  const targetUrlRaw = req.query.url as string;
  if (!targetUrlRaw) {
    return res.status(400).send('Target URL parameter is required.');
  }

  let validatedUrl: URL;
  try {
    validatedUrl = await validateExternalProxyUrl(targetUrlRaw);
  } catch (err: any) {
    return res.status(403).send(err?.message || 'Gateway Proxy Refused.');
  }

  try {
    const response = await fetch(validatedUrl.toString(), {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': 'ManMadhansHub-Preview/1.0',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      return res.status(403).send('Gateway Proxy Refused: Redirect responses are not permitted.');
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      return res.status(415).send('Gateway Proxy supports HTML previews only.');
    }

    let html = await response.text();
    if (html.length > 2 * 1024 * 1024) {
      html = html.slice(0, 2 * 1024 * 1024);
    }

    const safeBaseHref = escapeHtmlAttr(validatedUrl.toString());
    const baseTag = `<base href="${safeBaseHref}">`;
    if (/<head>/i.test(html)) {
      html = html.replace(/<head>/i, (match) => `${match}${baseTag}`);
    } else {
      html = baseTag + html;
    }

    res.removeHeader('X-Frame-Options');
    // Force opaque sandbox origin on the response so proxied scripts never share the API origin
    res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch {
    res.status(502).send('Preview link could not be loaded.');
  }
});

// Fetch a single tool by ID
router.get('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await query('SELECT * FROM ai_tools WHERE id = $1 AND is_archived = false', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Intelligence asset not found.' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Fetch Tool ID Error:', err);
    res.status(500).json({ message: 'Intelligence node mapping failed.' });
  }
});

// Update asset protocols
router.patch('/:id', authorize(['owner']), async (req, res) => {
  const { id } = req.params;
  const body = req.body || {};

  try {
    const oldToolRes = await query('SELECT name, slug FROM ai_tools WHERE id = $1', [id]);
    if (oldToolRes.rows.length === 0) {
      return res.status(404).json({ message: 'Intelligence asset not found.' });
    }
    const oldName = oldToolRes.rows[0]?.name;
    const oldSlug = oldToolRes.rows[0]?.slug;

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
    addField('tool_status', body.tool_status);
    addField('is_archived', body.is_archived);
    addField('is_active', body.is_active);

    const rawFeatured = body.is_featured !== undefined ? body.is_featured : body.featured;
    if (rawFeatured !== undefined) {
      addField('is_featured', rawFeatured === true || rawFeatured === 'true' || rawFeatured === 'Yes');
    }

    if (body.key_features !== undefined) addField('key_features', toJsonArrayString(body.key_features));
    if (body.search_keywords !== undefined) addField('search_keywords', toJsonArrayString(body.search_keywords));
    if (body.integrations !== undefined) addField('integrations', toJsonArrayString(body.integrations));
    if (body.tags !== undefined) addField('tags', toJsonArrayString(body.tags));
    if (body.rating !== undefined) addField('rating', parseFloat(body.rating) || 0);

    if (updateFields.length > 0) {
      params.push(id);
      await query(`UPDATE ai_tools SET ${updateFields.join(', ')} WHERE id = $${params.length}`, params);

      let targetId = null;
      if (oldSlug) {
        const targetRes = await query('SELECT id FROM user_tools WHERE slug = $1', [oldSlug]);
        if (targetRes.rows.length > 0) targetId = targetRes.rows[0].id;
      }
      if (!targetId && oldName) {
        const targetRes = await query('SELECT id FROM user_tools WHERE name = $1', [oldName]);
        if (targetRes.rows.length > 0) targetId = targetRes.rows[0].id;
      }
      if (targetId) {
        const targetParams = [...params];
        targetParams[targetParams.length - 1] = targetId;
        await query(`UPDATE user_tools SET ${updateFields.join(', ')} WHERE id = $${targetParams.length}`, targetParams);
      }
    }

    globalCache.deleteByPrefix('tools-');
    globalCache.deleteByPrefix('user-tools-');
    globalCache.delete('categories-all');

    triggerRealTimeUpdate().catch(() => {});
    res.json({ success: true, message: 'Asset protocols updated.' });
  } catch (err) {
    console.error('PATCH Asset Error:', err);
    res.status(500).json({ message: 'Protocol update failed.' });
  }
});

router.delete('/:id', authorize(['owner']), async (req, res) => {
  const { id } = req.params;
  try {
    const oldToolRes = await query('SELECT name, slug FROM ai_tools WHERE id = $1', [id]);
    if (oldToolRes.rows.length === 0) {
      return res.status(404).json({ message: 'Intelligence asset not found.' });
    }
    const oldName = oldToolRes.rows[0]?.name;
    const oldSlug = oldToolRes.rows[0]?.slug;

    await query('DELETE FROM ai_tools WHERE id = $1', [id]);
    if (oldSlug) {
      await query('DELETE FROM user_tools WHERE slug = $1', [oldSlug]);
    } else if (oldName) {
      await query('DELETE FROM user_tools WHERE name = $1', [oldName]);
    }

    globalCache.deleteByPrefix('tools-');
    globalCache.deleteByPrefix('user-tools-');
    globalCache.delete('categories-all');

    triggerRealTimeUpdate().catch(() => {});
    res.json({ success: true, message: 'Asset permanently terminated from registry.' });
  } catch {
    res.status(500).json({ message: 'Termination protocol failed.' });
  }
});

export default router;
