import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const host = process.env.APP_HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const api = createApi(process.env);
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json',
};

try { await stat(join(root, 'index.html')); }
catch { throw new Error('Build the application first with npm run build'); }

createServer(async (request, response) => {
  if (api(request, response)) return;
  if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
  let file;
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/') file = join(root, 'index.html');
    else if (/^\/[\w.-]+$/.test(path) && contentTypes[extname(path)]) file = join(root, basename(path));
    else if (/^\/assets\/[\w.-]+$/.test(path) && contentTypes[extname(path)]) file = join(root, 'assets', basename(path));
    if (!file || !(await stat(file)).isFile()) { response.writeHead(404).end(); return; }
  } catch { response.writeHead(404).end(); return; }
  response.writeHead(200, {
    'Content-Type': contentTypes[extname(file)],
    'Cache-Control': file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (request.method === 'HEAD') response.end();
  else createReadStream(file).on('error', () => response.destroy()).pipe(response);
}).listen(port, host, () => console.log(`Diarily · http://${host}:${port}`));
