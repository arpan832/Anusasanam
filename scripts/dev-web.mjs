import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const apiPort = Number(process.env.ANUSASANAM_API_PORT || 4174);

const api = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
  cwd: rootDir,
  stdio: 'inherit',
  env: { ...process.env, ANUSASANAM_API_PORT: String(apiPort), ANUSASANAM_VITE_PORT: '5173' },
});

function waitForHealth(retries = 40) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const check = () => {
      attempts += 1;
      const req = http.get(`http://127.0.0.1:${apiPort}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve();
        else if (attempts < retries) setTimeout(check, 150);
        else reject(new Error('API health check failed'));
      });
      req.on('error', () => {
        if (attempts < retries) setTimeout(check, 150);
        else reject(new Error('API did not start in time'));
      });
    };
    check();
  });
}

let vite;
const cleanup = (code = 0) => {
  if (vite && !vite.killed) vite.kill('SIGTERM');
  if (!api.killed) api.kill('SIGTERM');
  process.exit(code);
};

process.on('SIGTERM', () => cleanup(0));
process.on('SIGINT', () => cleanup(0));

api.on('exit', (code) => {
  if (code && code !== 0) {
    console.error(`[dev-web] API server exited with code ${code}`);
    cleanup(code);
  }
});

await waitForHealth();

vite = spawn(
  path.join(rootDir, 'node_modules', '.bin', 'vite'),
  ['--host', '0.0.0.0', '--port', '5173', '--strictPort'],
  {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, ANUSASANAM_API_PORT: String(apiPort) },
  },
);

vite.on('exit', (code) => cleanup(code ?? 0));
