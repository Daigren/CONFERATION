import { ROLE } from '../constants.js';
import { createUser } from './auth.js';

export async function ensureSeed(db, config) {
  const email = config.adminEmail.trim().toLowerCase();
  const password = config.adminPassword;
  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin'").get();
  if (admin) {
    // Environment credentials are only used during initial setup.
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
