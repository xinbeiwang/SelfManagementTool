import { validateData } from '../frontend/src/validate.js';
import { createSupabase } from './supabase.mjs';

const defaultMaxBody = 96 * 1024 * 1024;
const privateHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
export const invalid = (message, status = 400) => Object.assign(new Error(message), { publicStatus: status });
export const json = (value, status = 200) => Response.json(value, { status, headers: privateHeaders });

async function readJson(request, maxBody) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw invalid('需要 JSON 格式', 415);
  }
  if (Number(request.headers.get('content-length')) > maxBody) throw invalid('单次保存的数据过大', 413);
  const chunks = [];
  let size = 0;
  if (request.body) {
    for await (const chunk of request.body) {
      size += chunk.length;
      if (size > maxBody) throw invalid('单次保存的数据过大', 413);
      chunks.push(chunk);
    }
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw invalid('无法读取保存的数据'); }
}

export function createHttpApi(env, { netlify = false, maxBody = defaultMaxBody } = {}) {
  const { SUPABASE_URL: url, APP_ALLOWED_HOST: host } = env;
  const key = env.SUPABASE_SECRET_KEY || (!netlify && env.SUPABASE_SERVICE_ROLE_KEY);
  if (Boolean(url) !== Boolean(key) || netlify && !url) {
    throw new Error('Set SUPABASE_URL and a server-side SUPABASE_SECRET_KEY');
  }
  const storage = url && createSupabase(url, key);
  const allowedHosts = new Set([host, 'localhost', '127.0.0.1', '[::1]'].filter(Boolean).map(value => value.toLowerCase()));

  return async (request, path = new URL(request.url).pathname) => {
    try {
      if (storage) {
        const requestUrl = new URL(request.url);
        const origin = request.headers.get('origin');
        const fetchSite = request.headers.get('sec-fetch-site');
        if ((!netlify && !allowedHosts.has(requestUrl.hostname)) || origin && (!URL.canParse(origin) ||
          (netlify ? new URL(origin).origin !== requestUrl.origin : new URL(origin).host !== requestUrl.host)) ||
          ['cross-site', 'same-site'].includes(fetchSite)) throw invalid('此地址无法访问私有数据', 403);
      }
      if (path === '/api/status' && request.method === 'GET') {
        return json(netlify ? { mode: 'cloud', directUploads: true } : { mode: storage ? 'cloud' : 'local' });
      }
      if (!storage) return json({ error: '未启用云端存储' }, 404);
      if (path === '/api/data') {
        if (request.method === 'GET') return json(await storage.load());
        if (netlify && request.method === 'POST') {
          return json(await storage.prepareUpload(await readJson(request, maxBody)));
        }
        if (request.method === 'PUT') {
          const { data, revision, uploads } = await readJson(request, maxBody) ?? {};
          if (!Number.isSafeInteger(revision) || revision < 0 || !validateData(data, { cloudImages: true }) ||
            uploads !== undefined && (!netlify || !Array.isArray(uploads))) throw invalid('记录格式无效');
          return json(await storage.save(data, revision, uploads));
        }
      }
      const match = /^\/api\/images\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(path);
      if (match && request.method === 'GET') {
        const photo = await storage.photo(match[1]);
        const contentType = photo.headers.get('content-type');
        if (!/^image\/(png|jpeg|webp|gif|avif)$/i.test(contentType ?? '')) throw invalid('无法预览此图片格式', 415);
        return new Response(photo.body, { headers: {
          ...privateHeaders, 'Content-Type': contentType, 'Content-Security-Policy': "default-src 'none'; sandbox",
        } });
      }
      return json({ error: '请求的页面不存在' }, 404);
    } catch (issue) {
      if (!issue.publicStatus) console.error('Journal API: upstream request failed');
      return json({ error: issue.publicStatus ? issue.message : '无法连接存储，请稍后重试' }, issue.publicStatus ?? 502);
    }
  };
}
