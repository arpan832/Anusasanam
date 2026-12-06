import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RegainEngine, ValidationError } from './engine.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const dataDir = process.env.ANUSASANAM_DATA_DIR
  ? path.resolve(process.env.ANUSASANAM_DATA_DIR)
  : path.join(rootDir, 'data');
const dbPath = process.env.ANUSASANAM_DB_PATH
  ? path.resolve(process.env.ANUSASANAM_DB_PATH)
  : path.join(dataDir, 'anusasanam.db');
const migrationsDir = path.join(rootDir, 'src-tauri', 'migrations');
const host = process.env.ANUSASANAM_API_HOST || '0.0.0.0';
const port = Number(process.env.ANUSASANAM_API_PORT || 4174);
const viteFallbackPort = process.env.ANUSASANAM_VITE_PORT ? Number(process.env.ANUSASANAM_VITE_PORT) : null;

const engine = new RegainEngine(dbPath, migrationsDir);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 15 * 1024 * 1024) {
        reject(new ValidationError('Request body too large (max 15 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch {
        reject(new ValidationError('Invalid JSON request payload.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, headOnly = false): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(headOnly ? undefined : payload);
}

function serveFile(res: http.ServerResponse, filePath: string, headOnly: boolean, immutable: boolean): void {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (headOnly) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

function proxyToVite(req: http.IncomingMessage, res: http.ServerResponse, targetPort: number): void {
  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: targetPort,
      path: req.url || '/',
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${targetPort}` },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on('error', () => {
    sendJson(res, 503, {
      ok: false,
      error: 'Frontend build (dist/) is missing and Vite dev server is unavailable. Run `npm run build`.',
    });
  });
  req.pipe(proxyReq);
}

function serveFrontend(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
  const headOnly = req.method === 'HEAD';
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { ok: false, error: 'Malformed request path.' }, headOnly);
    return;
  }

  const indexFile = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexFile)) {
    if (viteFallbackPort) {
      proxyToVite(req, res, viteFallbackPort);
      return;
    }
    sendJson(
      res,
      503,
      { ok: false, error: 'Frontend bundle not found at dist/index.html. Run `npm run build` first.' },
      headOnly,
    );
    return;
  }

  const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const resolved = path.resolve(distDir, relPath);
  const insideDist = resolved === distDir || resolved.startsWith(distDir + path.sep);

  if (!insideDist) {
    sendJson(res, 403, { ok: false, error: 'Forbidden path.' }, headOnly);
    return;
  }

  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    const isHashedAsset = relPath.startsWith('assets/');
    serveFile(res, resolved, headOnly, isHashedAsset);
    return;
  }

  if (relPath.startsWith('assets/') || path.extname(relPath) !== '') {
    sendJson(res, 404, { ok: false, error: `Asset not found: ${decodedPath}` }, headOnly);
    return;
  }

  serveFile(res, indexFile, headOnly, false);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/health') {
      return sendJson(
        res,
        200,
        { ok: true, runtime: 'web_preview', db_path: dbPath },
        req.method === 'HEAD',
      );
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/invoke/')) {
      const command = decodeURIComponent(url.pathname.slice('/api/invoke/'.length));
      const payload = await readJsonBody(req);
      const data = await engine.invoke(command, payload);
      return sendJson(res, 200, { ok: true, data });
    }
    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: `Unknown API route: ${req.method} ${url.pathname}` });
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveFrontend(req, res, url.pathname);
    }
    sendJson(res, 405, { ok: false, error: `Method not allowed: ${req.method}` });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const status = err instanceof ValidationError ? err.statusCode : 500;
    sendJson(res, status, { ok: false, error: message });
  }
});

server.listen(port, host, () => {
  const hasDist = fs.existsSync(path.join(distDir, 'index.html'));
  console.log(
    `[anusasanam-api] Listening on http://${host}:${port} (db: ${dbPath}, ui: ${hasDist ? 'dist/' : 'vite-fallback'})`,
  );
});

const shutdown = () => {
  server.close(() => {
    engine.close();
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
