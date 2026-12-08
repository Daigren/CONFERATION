import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { attachSession } from './middleware/auth.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { errorHandler, securityHeaders } from './middleware/security.js';
import { createApplicationsRouter } from './routes/applications.js';
import { createAuthRouter } from './routes/auth.js';
import { createConferencesRouter } from './routes/conferences.js';
import { createFilesRouter } from './routes/files.js';
import { createHealthRouter } from './routes/health.js';
import { createStateRouter } from './routes/state.js';
import { createEventHub } from './services/state.js';

export function createApp({ db, config }) {
  const app = express();
  const eventHub = createEventHub();

  app.disable('x-powered-by');
  if (config.trustProxy) {
    app.set('trust proxy', 1);
  }

  const authLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    enabled: config.rateLimitEnabled,
  });

  app.use(securityHeaders(config));
  app.use(express.json({ limit: '2mb' }));
  app.use(attachSession(db));

  app.use('/api/health', createHealthRouter(db, config));
  app.use('/api/auth', createAuthRouter(db, config, authLimiter));
  app.use('/api', createStateRouter(db, config, eventHub));
  app.use('/api/conferences', createConferencesRouter(db, eventHub));
  app.use('/api', createApplicationsRouter(db, config, eventHub));
  app.use('/api/files', createFilesRouter(db, config));

  app.use('/api', (_req, res) => {
    res.status(404).json({ message: 'Маршрут API не найден' });
  });

  const indexHtmlPath = path.join(config.distDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    const assetsDir = path.join(config.distDir, 'assets');
    if (fs.existsSync(assetsDir)) {
      app.use('/assets', express.static(assetsDir, { maxAge: '1y', immutable: true }));
    }
    app.use(
      express.static(config.distDir, {
        index: false,
        maxAge: '1h',
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(indexHtmlPath);
    });
  }

  app.use(errorHandler);

  return { app, eventHub };
}
