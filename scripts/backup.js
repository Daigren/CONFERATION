import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../server/config.js';
import { createDatabaseBackup, initDatabase } from '../server/db/database.js';

async function main() {
  const config = loadConfig();
  if (!fs.existsSync(config.dbPath)) {
    console.error(`База данных не найдена: ${config.dbPath}`);
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.resolve(process.cwd(), process.env.BACKUP_DIR || './backups');
  const destPath = path.join(backupDir, `conferation-${stamp}.sqlite`);

  const db = initDatabase(config);
  try {
    await createDatabaseBackup(db, destPath);
    console.log(`Резервная копия БД создана: ${destPath}`);
    console.log(`Не забудьте также заархивировать директорию файлов: ${config.uploadsDir}`);
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('Ошибка резервного копирования:', err);
  process.exit(1);
});
