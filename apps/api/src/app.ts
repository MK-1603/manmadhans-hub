import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import routes from './routes/index.js';
import { errorHandler } from './middleware/errorHandler.js';
import { VERSION, IS_PRODUCTION, getCorsOrigins, getClientUrl } from './config/env.js';
import { query } from './lib/db.js';
import passport from './config/passport.js';

const app: Application = express();
app.set('trust proxy', 1);

const allowedOrigins = getCorsOrigins();
const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser / same-origin requests without Origin header
    if (!origin) return callback(null, true);
    const normalized = origin.replace(/\/$/, '');
    if (allowedOrigins.includes(normalized)) {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization'],
};

app.use(cors(corsOptions));
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: IS_PRODUCTION ? undefined : false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  })
);
app.use(compression());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(passport.initialize());

// Request Pipeline Logger
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (IS_PRODUCTION && res.statusCode < 400) return;
    console.log(
      `${new Date().toISOString()} | ${req.method.padEnd(7)} | ${res.statusCode} | ${req.originalUrl} | ${duration}ms`
    );
  });
  next();
});

// Root Health Check
app.get('/', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'operational',
    service: "ManMadhan's Hub API",
  });
});

app.get(`/api/${VERSION}`, (_req: Request, res: Response) => {
  res.json({
    message: "Welcome to ManMadhan's Hub API",
    version: VERSION,
    status: 'operational',
  });
});

app.get(`/api/${VERSION}/health`, async (_req: Request, res: Response) => {
  try {
    await query('SELECT 1');
    res.status(200).json({
      status: 'online',
      db: 'connected',
      ws: 'active',
      uptime: Math.floor(process.uptime()),
    });
  } catch {
    res.status(503).json({ status: 'offline', db: 'disconnected' });
  }
});

// API Routes
app.use(`/api/${VERSION}`, routes);

// Legacy Redirects
app.get('/login', (_req, res) => {
  const clientUrl = getClientUrl();
  if (clientUrl) {
    return res.redirect(`${clientUrl}/login`);
  }
  return res.status(404).json({ message: 'Client URL not configured.' });
});

// 404 Handler
app.use((req: Request, res: Response) => {
  const clientUrl = getClientUrl();
  if (req.method === 'GET' && !req.path.startsWith('/api/') && clientUrl) {
    return res.redirect(`${clientUrl}/error/404`);
  }
  res.status(404).json({
    message: 'Node not found in the matrix.',
    path: req.url,
    method: req.method,
  });
});

// Global Error Handler
app.use(errorHandler);

export default app;
