import { SESSION_COOKIE_NAME } from '../constants.js';
import { HttpError } from '../errors.js';
import { getUserBySessionToken } from '../services/auth.js';

export function parseCookies(headerValue = '') {
  const cookies = {};
  if (!headerValue) return cookies;
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

export function shouldSetSecureCookie(req, config) {
  if (config.cookieSecure === 'true' || config.cookieSecure === true) return true;
  if (config.cookieSecure === 'false' || config.cookieSecure === false) return false;
  return Boolean(req.secure || req.get('x-forwarded-proto') === 'https');
}

export function setSessionCookie(req, res, config, token, expiresAt) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldSetSecureCookie(req, config),
    path: '/',
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(req, res, config) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldSetSecureCookie(req, config),
    path: '/',
  });
}

export function attachSession(db) {
  return (req, _res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    req.sessionToken = token || null;
    req.user = token ? getUserBySessionToken(db, token) : null;
    next();
  };
}

export function requireAuth(req, _res, next) {
  if (!req.user) {
    return next(new HttpError(401, 'Требуется авторизация'));
  }
  next();
}

export function requireRole(role) {
  return (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'Требуется авторизация'));
    if (req.user.role !== role) return next(new HttpError(403, 'Недостаточно прав доступа'));
    next();
  };
}
