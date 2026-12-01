import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import './config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { Pool } = pg;
const requiresSsl = Boolean(process.env.DATABASE_URL?.includes('sslmode=') || process.env.DATABASE_URL?.includes('neon.tech'));
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: requiresSsl ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : false,
});

async function run() {
  try {
    console.log('=== STARTING FIXED SCHEMA IMPORT ===');
    await pool.query(`ALTER TABLE ai_tools ADD COLUMN IF NOT EXISTS sub_category VARCHAR(255);`);
    await pool.query(`ALTER TABLE ai_tools ADD COLUMN IF NOT EXISTS micro_category VARCHAR(255);`);
    await pool.query(`ALTER TABLE user_tools ADD COLUMN IF NOT EXISTS sub_category VARCHAR(255);`);
    await pool.query(`ALTER TABLE user_tools ADD COLUMN IF NOT EXISTS micro_category VARCHAR(255);`);

    const jsonPath = process.env.TOOLS_SEED_PATH || path.resolve(__dirname, '../../../AI_Tools_Schema_Fixed.json');
    if (!fs.existsSync(jsonPath)) {
      throw new Error(`Seed JSON not found at ${jsonPath}`);
    }

    const toolsData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    console.log(`Loaded ${toolsData.length} tools.`);

    const categoriesMap = new Map<string, { id: string; name: string }>();
    for (const tool of toolsData) {
      if (tool.category_id && tool.category_name && !categoriesMap.has(tool.category_id)) {
        categoriesMap.set(tool.category_id, { id: tool.category_id, name: tool.category_name });
      }
    }

    await pool.query('TRUNCATE TABLE ai_tools RESTART IDENTITY CASCADE;');
    await pool.query('TRUNCATE TABLE categories RESTART IDENTITY CASCADE;');

    for (const cat of categoriesMap.values()) {
      await pool.query(
        `INSERT INTO categories (id, name, description, icon) 
         VALUES ($1, $2, $3, $4) 
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
        [cat.id, cat.name, cat.name, '📦']
      );
    }

    const columns = [
      'name', 'slug', 'short_description', 'description', 'use_case',
      'key_features', 'search_keywords', 'url', 'logo_url',
      'category_id', 'category_name', 'category_icon',
      'sub_category', 'micro_category',
      'pricing_model', 'pricing_details',
      'developer_name', 'model_version', 'platform_type', 'launch_date',
      'tool_status', 'is_featured', 'integrations', 'rating', 'tags', 'source'
    ];

    const chunkSize = 100;
    for (let index = 0; index < toolsData.length; index += chunkSize) {
      const chunk = toolsData.slice(index, index + chunkSize);
      const valueRows: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      for (const tool of chunk) {
        const platformType = Array.isArray(tool.platform_support)
          ? tool.platform_support.join(', ')
          : tool.platform_support || 'Web';

        const rowValues = [
          tool.name || 'Unnamed Tool',
          tool.slug || '',
          tool.short_description || '',
          tool.description || '',
          tool.use_case || '',
          JSON.stringify(tool.key_features || []),
          JSON.stringify(tool.search_keywords || []),
          tool.website_url || tool.url || '',
          tool.logo_url || null,
          tool.category_id || '',
          tool.category_name || '',
          '📦',
          tool.sub_category || '',
          tool.micro_category || '',
          tool.pricing_type || tool.pricing_model || 'Free',
          tool.pricing_details || 'Free',
          tool.developer_name || '',
          tool.ai_model_used || tool.model_version || '',
          platformType,
          tool.launch_date || '',
          tool.tool_status || 'active',
          tool.featured === true || tool.featured === 'true',
          JSON.stringify(tool.integrations || []),
          parseFloat(tool.rating) || 4.5,
          JSON.stringify(tool.tags || []),
          'fixed_schema',
        ];

        const rowParams: string[] = [];
        for (const v of rowValues) {
          rowParams.push(`$${paramIndex++}`);
          values.push(v);
        }
        valueRows.push(`(${rowParams.join(', ')})`);
      }

      await pool.query(`INSERT INTO ai_tools (${columns.join(', ')}) VALUES ${valueRows.join(', ')}`, values);
    }

    console.log('=== SEEDING COMPLETED SUCCESSFULLY ===');
  } catch (err) {
    console.error('ERROR during import:', err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

run();
