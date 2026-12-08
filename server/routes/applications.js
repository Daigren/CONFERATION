import { Router } from 'express';
import multer from 'multer';
import { ROLE } from '../constants.js';
import { ValidationError } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  listApplications,
  markCommentsRead,
  resubmitApplication,
  reviewApplication,
  submitApplication,
} from '../services/applications.js';
import { cleanupTempFiles } from '../services/files.js';

function parseValues(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') throw new ValidationError('Некорректный формат данных формы');
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ValidationError('Некорректный формат данных формы');
    }
    return parsed;
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError('Некорректный JSON в полях заявки');
  }
}

function extractFilesBySlot(files = []) {
  const map = {};
  for (const file of files) {
    if (file.fieldname.startsWith('file:')) {
      const slotId = file.fieldname.slice(5);
      if (slotId) map[slotId] = file;
    }
  }
  return map;
}

export function createApplicationsRouter(db, config, eventHub) {
  const router = Router();
  const upload = multer({
    dest: config.tmpDir,
    defParamCharset: 'utf8',
    limits: {
      fileSize: config.maxFileSize,
      files: 25,
      fieldSize: 2 * 1024 * 1024,
    },
  });

  router.get('/applications', requireAuth, (req, res) => {
    const applications =
      req.user.role === ROLE.ADMIN
        ? listApplications(db)
        : listApplications(db, { userId: req.user.id });
    res.json({ applications });
  });

  router.post('/applications', requireRole(ROLE.USER), upload.any(), async (req, res) => {
    try {
      const values = parseValues(req.body?.values);
      const newFiles = extractFilesBySlot(req.files);
      const application = await submitApplication(db, config, {
        userId: req.user.id,
        conferenceId: req.body?.conferenceId,
        roleId: req.body?.roleId,
        values,
        newFiles,
      });
      eventHub.broadcast('sync');
      res.status(201).json({ application });
    } finally {
      await cleanupTempFiles(req.files);
    }
  });

  router.put('/applications/:id', requireRole(ROLE.USER), upload.any(), async (req, res) => {
    try {
      const values = parseValues(req.body?.values);
      const newFiles = extractFilesBySlot(req.files);
      const application = await resubmitApplication(db, config, {
        applicationId: req.params.id,
        userId: req.user.id,
        values,
        newFiles,
      });
      eventHub.broadcast('sync');
      res.json({ application });
    } finally {
      await cleanupTempFiles(req.files);
    }
  });

  router.post('/applications/:id/review', requireRole(ROLE.ADMIN), (req, res) => {
    const application = reviewApplication(db, {
      applicationId: req.params.id,
      adminId: req.user.id,
      decision: req.body?.decision,
      text: req.body?.text,
    });
    eventHub.broadcast('sync');
    res.json({ application });
  });

  router.post('/comments/read', requireRole(ROLE.USER), (req, res) => {
    const applicationIds = Array.isArray(req.body?.applicationIds) ? req.body.applicationIds : null;
    markCommentsRead(db, { userId: req.user.id, applicationIds });
    eventHub.broadcast('sync');
    res.json({ ok: true });
  });

  return router;
}
