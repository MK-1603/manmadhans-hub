import { Router } from 'express';
import { query } from '../lib/db.js';
import { authorize } from '../middleware/auth.js';
import { globalCache } from '../lib/cache.js';

const router = Router();

router.get('/', async (_req, res) => {
  try {
    const cacheKey = 'categories-all';
    const cachedData = globalCache.get(cacheKey);
    if (cachedData) {
      return res.json(cachedData);
    }

    const result = await query(`
      SELECT c.id, c.name, c.description, c.icon,
             CAST(COUNT(t.id) AS INT) AS "toolsCount"
      FROM categories c
      LEFT JOIN ai_tools t
        ON t.is_archived = false
        AND (t.category_id = c.id OR (t.category_id IS NULL AND t.category_name = c.name))
      GROUP BY c.id, c.name, c.description, c.icon
      ORDER BY c.name ASC
    `);

    globalCache.set(cacheKey, result.rows, 5000);
    res.json(result.rows);
  } catch (err) {
    console.error('Fetch Categories Error:', err);
    res.status(500).json({ message: 'Neural taxonomy synchronization failure.' });
  }
});

router.post('/', authorize(['owner']), async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description : '';
  const icon = typeof req.body?.icon === 'string' && req.body.icon.trim() ? req.body.icon.trim() : '📦';

  if (!name) return res.status(400).json({ message: 'Category Name is required.' });

  try {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `cat-${Date.now()}`;

    await query(
      'INSERT INTO categories (id, name, description, icon) VALUES ($1, $2, $3, $4)',
      [id, name, description, icon]
    );
    globalCache.delete('categories-all');
    res.status(201).json({ success: true, id, message: 'New category integrated into matrix.' });
  } catch (err: any) {
    if (err?.code === '23505') {
      return res.status(409).json({ message: 'A category with this identifier already exists.' });
    }
    console.error('Add Category Error:', err);
    res.status(500).json({ message: 'Failed to integrate new category.' });
  }
});

router.patch('/:id', authorize(['owner']), async (req, res) => {
  const { id } = req.params;
  const { name, description, icon } = req.body || {};

  try {
    const updateRes = await query(
      `UPDATE categories SET 
       name = COALESCE($1, name),
       description = COALESCE($2, description),
       icon = COALESCE($3, icon)
       WHERE id = $4`,
      [name ?? null, description ?? null, icon ?? null, id]
    );
    if (updateRes.rowCount === 0) {
      return res.status(404).json({ message: 'Category not found.' });
    }
    globalCache.delete('categories-all');
    res.json({ success: true, message: 'Category protocols updated.' });
  } catch {
    res.status(500).json({ message: 'Protocol update failed.' });
  }
});

router.delete('/:id', authorize(['owner']), async (req, res) => {
  const { id } = req.params;
  try {
    const delRes = await query('DELETE FROM categories WHERE id = $1', [id]);
    if (delRes.rowCount === 0) {
      return res.status(404).json({ message: 'Category not found.' });
    }
    globalCache.delete('categories-all');
    res.json({ success: true, message: 'Category permanently terminated.' });
  } catch {
    res.status(500).json({ message: 'Termination protocol failed.' });
  }
});

export default router;
