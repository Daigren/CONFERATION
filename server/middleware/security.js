import multer from 'multer';
import { HttpError, ValidationError } from '../errors.js';

export function securityHeaders(config) {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    if (config.corsOrigin) {
      const origin = req.headers.origin;
      if (origin && origin === config.corsOrigin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      }
      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
    }

    next();
  };
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof ValidationError) {
    return res.status(err.statusCode || 400).json({
      message: err.message,
      fields: err.fields ?? {},
    });
  }

  if (err instanceof HttpError) {
    return res.status(err.statusCode).json({
      message: err.message,
    });
  }

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const slotId = err.field?.startsWith('file:') ? err.field.slice(5) : undefined;
      return res.status(413).json({
        message: 'Размер файла превышает 20 МБ',
        fields: slotId ? { [slotId]: 'Размер файла превышает 20 МБ' } : {},
      });
    }
    return res.status(400).json({
      message: 'Ошибка загрузки файла',
      fields: {},
    });
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Некорректный формат JSON' });
  }

  console.error('[server error]', err);
  return res.status(500).json({ message: 'Внутренняя ошибка сервера' });
}
