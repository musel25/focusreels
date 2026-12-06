import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(scriptDir, '..');
const rootDir = path.resolve(webDir, '../..');

function resolveBin(name) {
  const ext = process.platform === 'win32' ? '.cmd' : '';
  const candidates = [
    path.join(webDir, 'node_modules', '.bin', `${name}${ext}`),
    path.join(rootDir, 'node_modules', '.bin', `${name}${ext}`)
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return `${name}${ext}`;
}

const children = [
  spawn(resolveBin('tsx'), ['watch', 'server/entry.ts'], {
    cwd: webDir,
    stdio: 'inherit',
    detached: process.platform !== 'win32'
  }),
  spawn(resolveBin('vite'), [], {
    cwd: webDir,
    stdio: 'inherit',
    detached: process.platform !== 'win32'
  })
];

let shuttingDown = false;
let remaining = children.length;
let finalCode = 0;

function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform !== 'win32' && child.pid) {
      process.kill(-child.pid, 'SIGTERM');
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Process already exited.
  }
}

function shutdown(code) {
  if (!shuttingDown) {
    shuttingDown = true;
    finalCode = code;
    for (const child of children) {
      stopChild(child);
    }
    setTimeout(() => process.exit(finalCode), 3000).unref();
  }
  if (remaining <= 0) {
    process.exit(finalCode);
  }
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

for (const child of children) {
  child.on('error', (error) => {
    process.stderr.write(`Failed to start dev process: ${error.message}\n`);
    remaining -= 1;
    shutdown(1);
  });
  child.on('exit', (code, signal) => {
    remaining -= 1;
    const exitCode = code ?? (signal ? 1 : 0);
    if (!shuttingDown) {
      shutdown(exitCode);
    } else if (remaining <= 0) {
      process.exit(finalCode);
    }
  });
}
