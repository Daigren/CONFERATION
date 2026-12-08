import fs from 'node:fs';
import { Router } from 'express';
import { INLINE_SAFE_MIME, ROLE } from '../constants.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { verifyStoredFile } from '../services/files.js';

function encodeContentDisposition(disposition, filename) {
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function createFilesRouter(db, config) {
  const router = Router();

  router.get('/:id', requireAuth, async (req, res) => {
    const row = db
      .prepare(
        `SELECT f.*, a.user_id AS app_user_id
         FROM application_files f
         JOIN applications a ON a.id = f.application_id
         WHERE f.id = ?`,
      )
      .get(req.params.id);

    if (!row) throw new HttpError(404, 'Файл не найден в хранилище');
    if (req.user.role !== ROLE.ADMIN && row.app_user_id !== req.user.id) {
      throw new HttpError(403, 'Недостаточно прав доступа к файлу');
    }

    const fullPath = await verifyStoredFile(config.uploadsDir, row);
    const forceDownload = req.query.download === '1';
    const baseMime = row.mime_type.split(';')[0].trim().toLowerCase();
    const disposition = !forceDownload && INLINE_SAFE_MIME.has(baseMime) ? 'inline' : 'attachment';

    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(row.size));
    res.setHeader('Content-Disposition', encodeContentDisposition(disposition, row.original_name));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(fullPath);
      stream.on('error', reject);
      res.on('close', resolve);
      res.on('finish', resolve);
      stream.pipe(res);
    });
  });

  return router;
}
