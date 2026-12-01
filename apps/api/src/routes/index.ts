import { Router } from 'express';
import authRouter from './auth.js';
import adminRouter from './admin.js';
import toolsRouter from './tools.js';
import userToolsRouter from './user-tools.js';
import categoriesRouter from './categories.js';
import compareRouter from './compare.js';
import pushRouter from './push.js';
import workspaceRouter from './workspace.js';

const router = Router();

router.use('/auth', authRouter);
router.use('/admin', adminRouter);
router.use('/tools', toolsRouter);
router.use('/user-tools', userToolsRouter);
router.use('/categories', categoriesRouter);
router.use('/engine/compare', compareRouter);
router.use('/push', pushRouter);
router.use('/workspace', workspaceRouter);

router.get('/', (_req, res) => {
  res.json({ message: 'Welcome to ManMadhan Hub API v1' });
});

export default router;
