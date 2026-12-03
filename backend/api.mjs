import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { validateData } from '../frontend/src/validate.js';
import { createSupabase } from './supabase.mjs';

const maxBody = 96 * 1024 * 1024;
const invalid = (message, status = 400) => Object.assign(new Error(message), { publicStatus: status });

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    request.resume();
    throw invalid('需要 JSON 格式', 415);
  }
  if (Number(request.headers['content-length']) > maxBody) {
    request.resume();
    throw invalid('单次保存的数据过大', 413);
  }
  const chunks = [];
  let size = 0;
  let oversized = false;
  await new Promise((resolve, reject) => {
    request.on('data', chunk => {
      size += chunk.length;
      if (size > maxBody) {
        if (!oversized) {
          oversized = true;
          reject(invalid('单次保存的数据过大', 413));
          chunks.length = 0;
        }
      } else if (!oversized) chunks.push(chunk);
    });
    request.once('end', resolve);
    request.once('error', reject);
  });
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw invalid('无法读取保存的数据'); }
}

export function createApi(env) {
  const { SUPABASE_URL: url, APP_ALLOWED_HOST: host } = env;
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (Boolean(url) !== Boolean(key)) throw new Error('Set SUPABASE_URL and a server-side SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY');
  const storage = url && createSupabase(url, key);
  const allowedHosts = new Set([host, 'localhost', '127.0.0.1', '[::1]'].filter(Boolean).map(value => value.toLowerCase()));
  function send(response, status, value) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(value));
  }
  return (request, response) => {
    const path = request.url?.split('?')[0];
    if (!path?.startsWith('/api/')) return false;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    async function handle() {
      if (storage) {
        let requestHost;
        let origin;
        try {
          requestHost = new URL('http://' + request.headers.host);
          origin = request.headers.origin ? new URL(request.headers.origin) : null;
        } catch { throw invalid('请求地址无效', 403); }
        if (!allowedHosts.has(requestHost.hostname) || origin && origin.host !== requestHost.host ||
          ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) throw invalid('此地址无法访问私有数据', 403);
      }
      if (path === '/api/status' && request.method === 'GET') return send(response, 200, { mode: storage ? 'cloud' : 'local' });
      if (!storage) return send(response, 404, { error: '未启用云端存储' });
      if (path === '/api/data' && request.method === 'GET') return send(response, 200, await storage.load());
      if (path === '/api/data' && request.method === 'PUT') {
        const { data, revision } = (await readJson(request)) ?? {};
        if (!Number.isSafeInteger(revision) || revision < 0 || !validateData(data, { cloudImages: true })) throw invalid('记录格式无效');
        return send(response, 200, await storage.save(data, revision));
      }
      const match = /^\/api\/images\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(path);
      if (match && request.method === 'GET') {
        const photo = await storage.photo(match[1]);
        const contentType = photo.headers.get('content-type');
        if (!/^image\/(png|jpeg|webp|gif|avif)$/i.test(contentType ?? '')) throw invalid('无法预览此图片格式', 415);
        response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        response.writeHead(200, { 'Content-Type': contentType });
        await pipeline(Readable.fromWeb(photo.body), response);
        return;
      }
      return send(response, 404, { error: '请求的页面不存在' });
    }
    void handle().catch(issue => {
      if (!issue.publicStatus) console.error('Journal API:', issue.message);
      if (!response.headersSent) send(response, issue.publicStatus ?? 502, {
        error: issue.publicStatus ? issue.message : '无法连接存储，请稍后重试',
      });
      else response.destroy();
    });
    return true;
  };
}
