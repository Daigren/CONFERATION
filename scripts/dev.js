import { spawn } from 'node:child_process';
import path from 'node:path';

const apiPort = process.env.API_PORT || '3001';
const isWindows = process.platform === 'win32';

const backend = spawn(process.execPath, ['--watch', 'server/index.js'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: apiPort, NODE_ENV: 'development' },
});

const viteBin = path.resolve(process.cwd(), 'node_modules/vite/bin/vite.js');
const frontend = spawn(process.execPath, [viteBin], {
  stdio: 'inherit',
  env: { ...process.env, API_PORT: apiPort },
});

let exiting = false;

function shutdown(code = 0) {
  if (exiting) return;
  exiting = true;
  if (!backend.killed) backend.kill(isWindows ? undefined : 'SIGTERM');
  if (!frontend.killed) frontend.kill(isWindows ? undefined : 'SIGTERM');
  setTimeout(() => process.exit(code), 300).unref?.();
}

backend.on('exit', (code) => {
  if (!exiting) shutdown(code ?? 1);
});

frontend.on('exit', (code) => {
  if (!exiting) shutdown(code ?? 1);
});

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
