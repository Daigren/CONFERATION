import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { buildStateForUser } from '../services/state.js';

export function createStateRouter(db, config, eventHub) {
  const router = Router();

  router.get('/state', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildStateForUser(db, req.user, config));
  });

  router.get('/events', requireAuth, (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const unsubscribe = eventHub.subscribe(res);
    req.on('close', unsubscribe);
  });

  return router;
}
