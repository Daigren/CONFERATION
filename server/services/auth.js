import { transaction } from '../db/database.js';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { ROLE } from '../constants.js';
import { ValidationError } from '../errors.js';

const scryptAsync = promisify(crypto.scrypt);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

export async function hashPassword(password, salt) {
  const derived = await scryptAsync(password, salt, 64);
  return Buffer.from(derived).toString('hex');
}

export async function verifyPassword(password, salt, expectedHashHex) {
  const actualHex = await hashPassword(password, salt);
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function toUserDto(row) {
  if (!row) return null;
  return {
    id: row.id,
    fio: row.fio,
    email: row.email,
    phone: row.phone,
    organization: row.organization,
    role: row.role,
    createdAt: row.created_at ?? row.createdAt,
  };
}

export async function createUser(db, { fio, email, password, phone = '', organization = '', role = ROLE.USER }) {
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = await hashPassword(password, salt);
  const user = {
    id: uid(),
    fio: fio.trim(),
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
    organization: organization.trim(),
    role,
    created_at: now(),
  };

  db.prepare(
    `INSERT INTO users (id, fio, email, phone, organization, role, salt, password_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(user.id, user.fio, user.email, user.phone, user.organization, user.role, salt, passwordHash, user.created_at);

  return toUserDto(user);
}

export async function registerUser(db, input) {
  const fio = String(input?.fio ?? '').trim().replace(/\s+/g, ' ');
  const email = String(input?.email ?? '').trim().toLowerCase();
  const phone = String(input?.phone ?? '').trim();
  const organization = String(input?.organization ?? '').trim();
  const password = String(input?.password ?? '');
  const passwordConfirm = String(input?.passwordConfirm ?? '');

  const errors = {};
  if (fio.split(' ').filter(Boolean).length < 2) errors.fio = 'Укажите как минимум фамилию и имя';
  if (!EMAIL_RE.test(email)) errors.email = 'Некорректный адрес электронной почты';
  else if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    errors.email = 'Пользователь с таким адресом уже зарегистрирован';
  }
  if (!/^[+\d][\d\s()-]{5,}$/.test(phone)) errors.phone = 'Укажите контактный телефон';
  if (password.length < 6) errors.password = 'Пароль должен содержать не менее 6 символов';
  if (password !== passwordConfirm) errors.passwordConfirm = 'Пароли не совпадают';

  if (Object.keys(errors).length > 0) {
    throw new ValidationError('Проверьте правильность заполнения формы', errors);
  }

  return createUser(db, { fio, email, phone, organization, password, role: ROLE.USER });
}

export async function loginUser(db, emailInput, passwordInput, sessionTtlDays = 7) {
  const email = String(emailInput ?? '').trim().toLowerCase();
  const password = String(passwordInput ?? '');

  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!row || !(await verifyPassword(password, row.salt, row.password_hash)) ||
      !db.prepare('SELECT 1 FROM users WHERE id=? AND email=? AND password_hash=?').get(row.id, email, row.password_hash)) {
    throw new ValidationError('Неверный адрес электронной почты или пароль', {}, 401);
  }

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const createdAt = now();
  const expiresAt = new Date(Date.now() + sessionTtlDays * 24 * 60 * 60 * 1000).toISOString();

  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    tokenHash,
    row.id,
    createdAt,
    expiresAt,
  );

  return { user: toUserDto(row), token, expiresAt };
}

export function getUserBySessionToken(db, token) {
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash);

  if (!row) return null;
  if (row.session_expires_at <= now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  return toUserDto(row);
}

export function deleteSessionByToken(db, token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
}

export function purgeExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
}

export async function updateAdminAccount(db, id, token, input) {
  const email = String(input.email ?? '').trim().toLowerCase();
  const { currentPassword, newPassword = '', confirmPassword = '' } = input;
  const admin = db.prepare("SELECT * FROM users WHERE id=? AND role='admin'").get(id);
  if (!admin || typeof currentPassword !== 'string' ||
      !(await verifyPassword(currentPassword, admin.salt, admin.password_hash))) {
    throw new ValidationError('Неверный текущий пароль');
  }
  if (!EMAIL_RE.test(email) || email.length > 254) throw new ValidationError('Укажите корректный адрес электронной почты');
  if (typeof newPassword !== 'string' || newPassword !== confirmPassword) {
    throw new ValidationError('Новые пароли не совпадают');
  }
  if (newPassword && newPassword.trim().length < 16) {
    throw new ValidationError('Новый пароль должен содержать не менее 16 символов');
  }
  if (newPassword === currentPassword) throw new ValidationError('Новый пароль совпадает с текущим');
  if (!newPassword && email === admin.email) throw new ValidationError('Измените логин или пароль');

  const salt = newPassword ? crypto.randomBytes(16).toString('hex') : admin.salt;
  const hash = newPassword ? await hashPassword(newPassword, salt) : admin.password_hash;
  transaction(db, () => {
    if (getUserBySessionToken(db, token)?.id !== id) {
      throw new ValidationError('Сеанс истёк. Войдите заново.', {}, 401);
    }
    if (db.prepare('SELECT 1 FROM users WHERE email=? AND id<>?').get(email, id)) {
      throw new ValidationError('Этот адрес уже занят');
    }
    db.prepare('UPDATE users SET email=?, salt=?, password_hash=? WHERE id=?').run(email, salt, hash, id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  });
}
