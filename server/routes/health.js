import fs from 'node:fs';
import { Router } from 'express';

export function createHealthRouter(db, config) {
  const router = Router();

  router.get('/', (_req, res) => {
    try {
      db.prepare('SELECT 1 AS ok').get();
      fs.accessSync(config.uploadsDir, fs.constants.R_OK | fs.constants.W_OK);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        status: 'ok',
        db: 'ok',
        storage: 'ok',
        uptimeSec: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        status: 'error',
        message: err.message,
      });
    }
  });

  return router;
}
