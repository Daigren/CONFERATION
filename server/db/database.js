import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

export function ensureDirectories(config) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.mkdirSync(config.tmpDir, { recursive: true });

  // Clean leftover temp uploads from crashed processes
  for (const entry of fs.readdirSync(config.tmpDir)) {
    fs.rmSync(path.join(config.tmpDir, entry), { force: true, recursive: true });
  }
}

export function initDatabase(config) {
  ensureDirectories(config);

  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);

  return db;
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection already aborted
    }
    throw err;
  }
}

export async function createDatabaseBackup(db, destinationPath) {
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  await backup(db, destinationPath);
  return destinationPath;
}
