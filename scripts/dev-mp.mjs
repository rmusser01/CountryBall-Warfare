import { spawn } from 'node:child_process';

const wsPort = process.env.WS_PORT || process.env.PORT || '8787';
const children = [];
let shuttingDown = false;

function launch(cmd, args, extraEnv) {
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      shutdown(signal ? 1 : (code ?? 0));
    }
  });
  return child;
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(exitCode), 150).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

launch('npx', ['tsx', 'watch', 'server/index.ts'], { PORT: wsPort });
launch('npx', ['vite', '--host'], { WS_PORT: wsPort });
