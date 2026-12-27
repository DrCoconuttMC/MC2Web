// Development launcher: runs the multiplayer/dedicated server alongside Vite's
// dev server (which proxies /api and /ws to the backend).

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const BACKEND_PORT = process.env.PORT || process.env.MC2WEB_PORT || '8080';
const VITE_PORT = process.env.VITE_PORT || '5173';

const children = [];
let exiting = false;

function spawnChild(name, command, args, env) {
  const child = spawn(command, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
  children.push({ name, child });
  child.on('exit', (code, signal) => {
    if (exiting) return;
    if (signal) return;
    console.error(`[dev] ${name} exited with code ${code}`);
    shutdown(code || 1);
  });
  child.on('error', (err) => {
    if (exiting) return;
    console.error(`[dev] failed to start ${name}: ${err.message}`);
    shutdown(1);
  });
  return child;
}

function shutdown(code = 0) {
  if (exiting) return;
  exiting = true;
  for (const { child } of children) {
    if (child.exitCode === null && !child.killed) {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
  }
  const force = setTimeout(() => {
    for (const { child } of children) {
      if (child.exitCode === null) {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }
    }
    process.exit(code);
  }, 2500);
  force.unref?.();

  let remaining = children.length;
  if (remaining === 0) process.exit(code);
  const check = () => {
    remaining--;
    if (remaining <= 0) {
      clearTimeout(force);
      process.exit(code);
    }
  };
  for (const { child } of children) {
    if (child.exitCode !== null) check();
    else child.once('exit', check);
  }
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log(`[dev] Starting MC2Web backend on :${BACKEND_PORT} and Vite on :${VITE_PORT}`);
spawnChild(
  'server',
  process.execPath,
  [path.join(ROOT, 'server', 'index.js')],
  { PORT: BACKEND_PORT, HOST: process.env.HOST || '0.0.0.0' },
);

const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
spawnChild(
  'vite',
  process.execPath,
  [viteBin, '--host', '0.0.0.0', '--port', VITE_PORT, '--strictPort'],
  {},
);
