import { Router, Request, Response, NextFunction } from 'express';
import { query } from '../lib/db.js';

const router = Router();

router.post('/', async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { toolIds } = req.body || {};

    if (!Array.isArray(toolIds) || toolIds.length < 2) {
      res.status(400).json({ error: 'Please provide at least 2 tool IDs for comparison.' });
      return;
    }

    const boundedIds = toolIds.slice(0, 6);
    const numericIds = boundedIds.map((id) => Number(id)).filter((n) => Number.isFinite(n));
    if (numericIds.length < 2) {
      res.status(400).json({ error: 'Please provide valid numeric tool IDs.' });
      return;
    }

    const placeholders = numericIds.map((_, i) => `$${i + 1}`).join(',');

    // Query both global ai_tools and user_tools so user-contributed tools compare cleanly
    const result = await query(
      `SELECT DISTINCT ON (t.name) t.*, COALESCE(c.name, t.category_name) AS category_name
       FROM (
         SELECT id, name, category_id, category_name, pricing_model, rating, platform_type FROM ai_tools WHERE id IN (${placeholders}) AND is_archived = false
         UNION ALL
         SELECT id, name, category_id, category_name, pricing_model, rating, platform_type FROM user_tools WHERE id IN (${placeholders}) AND is_archived = false
       ) t
       LEFT JOIN categories c ON t.category_id = c.id`,
      numericIds
    );

    const activeTools = result.rows;
    if (activeTools.length < 2) {
      res.status(404).json({ error: 'Could not find enough matching tools in the registry.' });
      return;
    }

    const sortedByRating = [...activeTools].sort((a, b) => {
      const ratingA = parseFloat(String(a.rating || '4.0'));
      const ratingB = parseFloat(String(b.rating || '4.0'));
      return ratingB - ratingA;
    });

    const leader = sortedByRating[0];
    const second = sortedByRating[1];
    const third = sortedByRating[2];

    const verdictData = {
      comparedNames: activeTools.map((t) => String(t.name)),
      taxonomy: String(leader.category_name || 'AI Matrix'),
      leader: {
        name: String(leader.name),
        rating: String(leader.rating || '4.5'),
        pricing: String(leader.pricing_model || 'Standard'),
      },
      runnerUp: {
        name: String(second.name),
        rating: String(second.rating || '4.0'),
        pricing: String(second.pricing_model || 'Standard'),
      },
      third: third
        ? {
            name: String(third.name),
            rating: String(third.rating || '4.0'),
            pricing: String(third.pricing_model || 'Standard'),
          }
        : null,
    };

    res.json({ verdictData, analyzedTools: activeTools.length });
  } catch (err) {
    console.error('Error generating global verdict:', err);
    next(err);
  }
});

export default router;
