import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../server/config.js';
import { transaction } from '../server/db/database.js';
import { hashPassword } from '../server/services/auth.js';

const config = loadConfig();
const db = new DatabaseSync(config.dbPath);
try {
  const admin = db.prepare("SELECT id, email FROM users WHERE role='admin'").get();
  if (!admin) throw new Error('Missing admin');
  const password = randomBytes(24).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const hash = await hashPassword(password, salt);
  transaction(db, () => {
    db.prepare('UPDATE users SET salt=?, password_hash=? WHERE id=?').run(salt, hash, admin.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(admin.id);
  });
  console.log('ADMIN_EMAIL=' + admin.email);
  console.log('ADMIN_PASSWORD=' + password);
} finally {
  db.close();
}
