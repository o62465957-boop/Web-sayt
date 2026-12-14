import express, { type Express, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { authenticateTokenOrCookies, csrfProtection } from './auth.ts';
import authRoutes from './routes/auth.ts';
import usersRoutes from './routes/users.ts';
import financeRoutes from './routes/finance.ts';
import factoryRoutes from './routes/factory.ts';
import qualityRoutes from './routes/quality.ts';
import booksRoutes from './routes/books.ts';
import hrRoutes from './routes/hr.ts';
import lettersRoutes from './routes/letters.ts';
import tasksRoutes from './routes/tasks.ts';
import ideasRoutes from './routes/ideas.ts';
import notificationsRoutes from './routes/notifications.ts';
import exportsRoutes from './routes/exports.ts';
import filesRoutes from './routes/files.ts';
import auditRoutes from './routes/audit.ts';

export function createExpressApp(): Express {
  const app = express();
  const isProd = process.env['NODE_ENV'] === 'production';

  app.set('trust proxy', 1);

  // Security headers via Helmet
  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            useDefaults: false,
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:', 'blob:'],
              fontSrc: ["'self'", 'data:'],
              connectSrc: ["'self'", 'ws:', 'wss:'],
              frameSrc: ["'self'"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      frameguard: false, // Allows preview inside AI Studio iframe; Nginx sets frame rules in Docker prod
      hsts: isProd ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // Strict CORS allowlist
  const allowedOrigins = new Set(
    [
      process.env['APP_URL'],
      process.env['CORS_ORIGIN'],
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ].filter(Boolean) as string[],
  );

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let sameHost = false;
    if (origin && host) {
      try {
        sameHost = new URL(origin).host === host;
      } catch {
        sameHost = false;
      }
    }
    if (origin && (allowedOrigins.has(origin) || sameHost)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Step-Up-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '8mb' }));
  app.use(csrfProtection);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString(), timezone: 'Asia/Tashkent' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api', usersRoutes);
  app.use('/api', financeRoutes);
  app.use('/api/factory', factoryRoutes);
  app.use('/api/quality', qualityRoutes);
  app.use('/api/books', booksRoutes);
  app.use('/api/hr', hrRoutes);
  app.use('/api/letters', lettersRoutes);
  app.use('/api/tasks', tasksRoutes);
  app.use('/api/ideas', ideasRoutes);
  app.use('/api/notifications', notificationsRoutes);
  app.use('/api/export', exportsRoutes);
  app.use('/api/files', filesRoutes);
  app.use('/api/audit', auditRoutes);

  // Global search endpoint for Command Palette (Ctrl/Cmd+K)
  app.get('/api/search', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const cookieAccess = (req.cookies as Record<string, string> | undefined)?.['peak_access'];
    const user = await authenticateTokenOrCookies(bearer, cookieAccess);
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim().toLowerCase() : '';
    if (!q) {
      res.json({ results: [] });
      return;
    }

    const { db } = await import('../db/index.ts');
    const { batches, productionOrders, tasks, letters } = await import('../db/schema.ts');
    const { desc } = await import('drizzle-orm');

    const results: { module: string; id: number; title: string; subtitle: string }[] = [];

    if (user.modules.includes('factory')) {
      const orders = await db.select().from(productionOrders).orderBy(desc(productionOrders.id)).limit(40);
      for (const o of orders) {
        if (`${o.orderNo} ${o.productName}`.toLowerCase().includes(q)) {
          results.push({ module: 'factory', id: o.id, title: o.orderNo, subtitle: o.productName });
        }
      }
    }
    if (user.modules.includes('quality') || user.modules.includes('factory')) {
      const batchRows = await db.select().from(batches).orderBy(desc(batches.id)).limit(40);
      for (const b of batchRows) {
        if (`${b.batchCode} ${b.productName}`.toLowerCase().includes(q)) {
          results.push({ module: 'quality', id: b.id, title: b.batchCode, subtitle: b.productName });
        }
      }
    }
    if (user.modules.includes('tasks')) {
      const taskRows = await db.select().from(tasks).orderBy(desc(tasks.id)).limit(40);
      for (const tk of taskRows) {
        if (`${tk.title} ${tk.assigneeName}`.toLowerCase().includes(q)) {
          results.push({ module: 'tasks', id: tk.id, title: tk.title, subtitle: tk.assigneeName });
        }
      }
    }
    if (user.modules.includes('letters')) {
      const letterRows = await db.select().from(letters).orderBy(desc(letters.id)).limit(40);
      for (const l of letterRows) {
        if (
          (user.roleKey === 'ceo' || l.senderId === user.id || l.recipientDept === user.department || l.recipientDept === 'all') &&
          `${l.regNumber} ${l.subject}`.toLowerCase().includes(q)
        ) {
          results.push({ module: 'letters', id: l.id, title: l.regNumber, subtitle: l.subject });
        }
      }
    }

    res.json({ results: results.slice(0, 15) });
  });

  app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
