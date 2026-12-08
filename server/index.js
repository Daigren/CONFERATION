import http from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { initDatabase } from './db/database.js';
import { purgeExpiredSessions } from './services/auth.js';
import { ensureSeed } from './services/seed.js';

async function main() {
  const config = loadConfig();
  const db = initDatabase(config);
  purgeExpiredSessions(db);
  await ensureSeed(db, config);

  const sessionCleanupTimer = setInterval(() => {
    try {
      purgeExpiredSessions(db);
    } catch (err) {
      console.error('[session cleanup error]', err);
    }
  }, 60 * 60 * 1000);
  sessionCleanupTimer.unref?.();

  const { app, eventHub } = createApp({ db, config });
  const server = http.createServer(app);

  // Allow generous timeout for slow 20MB uploads on slower connections
  server.requestTimeout = 5 * 60 * 1000;

  server.listen(config.port, config.host, () => {
    console.log(
      `[conferation] Server listening on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port} (${config.nodeEnv})`,
    );
    console.log(`[conferation] SQLite DB: ${config.dbPath}`);
    console.log(`[conferation] Uploads dir: ${config.uploadsDir}`);
  });

  function shutdown(signal) {
    console.log(`[conferation] Received ${signal}, shutting down...`);
    clearInterval(sessionCleanupTimer);
    eventHub.close();
    server.close(() => {
      try {
        db.close();
      } catch {
        // Ignore if already closed
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref?.();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[conferation] Fatal startup error:', err);
  process.exit(1);
});
