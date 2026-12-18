import { ROLE } from '../constants.js';
import { Router } from 'express';
import { clearSessionCookie, setSessionCookie, requireRole } from '../middleware/auth.js';
import { updateAdminAccount, deleteSessionByToken, loginUser, registerUser } from '../services/auth.js';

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

  router.put('/account', requireRole(ROLE.ADMIN), authLimiter, async (req, res) => {
    await updateAdminAccount(db, req.user.id, req.sessionToken, req.body ?? {});
    clearSessionCookie(req, res, config);
    res.json({ ok: true });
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
