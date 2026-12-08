import { Router } from 'express';
import { ROLE } from '../constants.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  deleteConference,
  listConferences,
  saveConference,
  setConferenceActive,
} from '../services/conferences.js';

export function createConferencesRouter(db, eventHub) {
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    if (req.user.role === ROLE.ADMIN) {
      return res.json({ conferences: listConferences(db) });
    }
    const appConfIds = db
      .prepare('SELECT DISTINCT conference_id FROM applications WHERE user_id = ?')
      .all(req.user.id)
      .map((r) => r.conference_id);
    return res.json({
      conferences: listConferences(db, { activeOnly: true, includeIds: appConfIds }),
    });
  });

  router.post('/', requireRole(ROLE.ADMIN), (req, res) => {
    const conference = saveConference(db, req.body);
    eventHub.broadcast('sync');
    res.status(201).json({ conference });
  });

  router.put('/:id', requireRole(ROLE.ADMIN), (req, res) => {
    const conference = saveConference(db, { ...req.body, id: req.params.id });
    eventHub.broadcast('sync');
    res.json({ conference });
  });

  router.patch('/:id/active', requireRole(ROLE.ADMIN), (req, res) => {
    const conference = setConferenceActive(db, req.params.id, Boolean(req.body?.active));
    eventHub.broadcast('sync');
    res.json({ conference });
  });

  router.delete('/:id', requireRole(ROLE.ADMIN), (req, res) => {
    deleteConference(db, req.params.id);
    eventHub.broadcast('sync');
    res.json({ ok: true });
  });

  return router;
}
