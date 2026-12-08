import { Router } from 'express';
import { clearSessionCookie, setSessionCookie } from '../middleware/auth.js';
import { deleteSessionByToken, loginUser, registerUser } from '../services/auth.js';

export function createAuthRouter(db, config, authLimiter) {
  const router = Router();

  router.get('/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ user: req.user });
  });

  router.post('/register', authLimiter, async (req, res) => {
    const user = await registerUser(db, req.body);
    res.status(201).json({ user });
  });

  router.post('/login', authLimiter, async (req, res) => {
    const { email, password } = req.body ?? {};
    const { user, token, expiresAt } = await loginUser(db, email, password, config.sessionTtlDays);
    setSessionCookie(req, res, config, token, expiresAt);
    res.json({ user });
  });

  router.post('/logout', (req, res) => {
    if (req.sessionToken) {
      deleteSessionByToken(db, req.sessionToken);
    }
    clearSessionCookie(req, res, config);
    res.json({ ok: true });
  });

  return router;
}
