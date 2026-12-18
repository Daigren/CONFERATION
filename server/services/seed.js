import { ROLE } from '../constants.js';
import { createUser, verifyPassword } from './auth.js';

export async function ensureSeed(db, config) {
  const email = config.adminEmail.trim().toLowerCase();
  const password = config.adminPassword;
  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin'").get();
  if (admin) {
    if (email && email !== admin.email) throw new Error('ADMIN_EMAIL differs from existing admin');
    if (password && !(await verifyPassword(password, admin.salt, admin.password_hash))) {
      throw new Error('ADMIN_PASSWORD differs from existing admin');
    }
    if (!db.prepare('SELECT 1 FROM installation WHERE admin_id = ?').get(admin.id)) {
      throw new Error('Legacy database: review accounts before migration. See SERVER.md');
    }
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.trim().length < 16) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (16+ characters) for first startup');
  }
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) throw new Error('Existing database without admin');
  await createUser(db, { email, password, fio: config.adminFio, role: ROLE.ADMIN });
}
