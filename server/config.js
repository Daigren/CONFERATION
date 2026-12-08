import fs from 'node:fs';
import path from 'node:path';
import { MAX_FILE_SIZE } from './constants.js';

let envLoaded = false;

function loadDotEnvOnce() {
  if (envLoaded) return;
  envLoaded = true;
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }
}

export function loadConfig(overrides = {}) {
  loadDotEnvOnce();

  const dataDir = path.resolve(process.cwd(), overrides.dataDir ?? process.env.DATA_DIR ?? './data');
  const dbPath = path.resolve(dataDir, overrides.dbFile ?? process.env.DB_FILE ?? 'conferation.sqlite');
  const uploadsDir = path.join(dataDir, 'uploads');
  const tmpDir = path.join(dataDir, 'tmp');

  return {
    nodeEnv: overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development',
    port: Number(overrides.port ?? process.env.PORT ?? 3000),
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    dataDir,
    dbPath,
    uploadsDir,
    tmpDir,
    distDir: path.resolve(process.cwd(), overrides.distDir ?? process.env.DIST_DIR ?? './dist'),
    trustProxy: overrides.trustProxy ?? (process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1'),
    cookieSecure: overrides.cookieSecure ?? process.env.COOKIE_SECURE ?? 'auto',
    sessionTtlDays: Number(overrides.sessionTtlDays ?? process.env.SESSION_TTL_DAYS ?? 7),
    seedDemoData: overrides.seedDemoData ?? process.env.SEED_DEMO_DATA !== 'false',
    adminEmail: overrides.adminEmail ?? process.env.ADMIN_EMAIL ?? '',
    adminPassword: overrides.adminPassword ?? process.env.ADMIN_PASSWORD ?? '',
    adminFio: overrides.adminFio ?? process.env.ADMIN_FIO ?? 'Администратор системы',
    corsOrigin: overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? '',
    rateLimitEnabled: overrides.rateLimitEnabled ?? process.env.RATE_LIMIT !== 'false',
    maxFileSize: overrides.maxFileSize ?? MAX_FILE_SIZE,
  };
}
