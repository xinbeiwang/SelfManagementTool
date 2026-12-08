import { validateData } from '../frontend/src/validate.js';
import { createAccess, createLocalAccessStore, validPin } from './access.mjs';
import { createSupabase } from './supabase.mjs';
import { resolvePushConfig, reminderApi } from './reminders.mjs';

const defaultMaxBody = 96 * 1024 * 1024;
const privateHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const isUnlockPath = path => path === '/api/unlock' || path === '/_unlock';
export const invalid = (message, status = 400) => Object.assign(new Error(message), { publicStatus: status });
export function json(value, status = 200, extra) {
  const headers = new Headers(privateHeaders);
  for (const [name, value] of extra ?? []) headers.append(name, value);
  return Response.json(value, { status, headers });
}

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
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key, APP_ACCESS_PIN: pin, APP_ALLOWED_HOST: host } = env;
  const local = !netlify && !url && !key && env.JOURNAL_LOCAL_MODE === '1';
  const locked = () => json({ error: '请先解锁应用' }, 401);
  const methodNotAllowed = () => json({ error: '请使用 POST 请求' }, 405, new Headers({ Allow: 'POST' }));
  const environment = Object.fromEntries(Object.entries({ APP_ACCESS_PIN: pin, SUPABASE_URL: url, SUPABASE_SECRET_KEY: key })
    .map(([name, value]) => {
      const exists = typeof value === 'string';
      return [name, { exists, empty: exists ? value.trim() === '' : null, readSucceeded: exists }];
    }));
  const logUnlock = errorType => {
    if (netlify) {
      const entry = JSON.stringify({ environment, errorType });
      if (errorType) console.error(entry);
      else console.info(entry);
    }
  };
  let configError = !environment.APP_ACCESS_PIN.exists ? 'PIN_MISSING'
    : environment.APP_ACCESS_PIN.empty ? 'PIN_EMPTY'
    : !validPin(pin) ? 'PIN_INVALID_FORMAT'
    : !local && !url?.trim() ? 'SUPABASE_URL_MISSING'
    : !local && !key?.trim() ? 'SUPABASE_SECRET_KEY_MISSING'
    : null;
  let storage = null;
  if (!configError && !local) {
    try { storage = createSupabase(url, key); }
    catch { configError = 'SUPABASE_CONFIG_INVALID'; }
  }
  if (configError) {
    return async (request, path = new URL(request.url).pathname) => {
      if (!isUnlockPath(path)) return locked();
      if (request.method !== 'POST') return methodNotAllowed();
      logUnlock(configError);
      return json({ error: '暂时无法解锁，请检查服务配置' }, 503);
    };
  }
  const access = createAccess(pin, storage?.access ?? createLocalAccessStore(), key);
  const allowedHosts = new Set([host, 'localhost', '127.0.0.1', '[::1]'].filter(Boolean).map(value => value.toLowerCase()));
  let loggedUnlockConfig = false;

  return async (request, path = new URL(request.url).pathname, productionUrl) => {
    const unlock = isUnlockPath(path);
    try {
      const session = unlock ? null : await access.verify(request);
      if (!unlock && !session) return locked();
      const requestUrl = new URL(request.url);
      const origin = request.headers.get('origin');
      const fetchSite = request.headers.get('sec-fetch-site');
      if ((!netlify && !allowedHosts.has(requestUrl.hostname)) || origin && (!URL.canParse(origin) ||
        (netlify ? new URL(origin).origin !== requestUrl.origin : new URL(origin).host !== requestUrl.host)) ||
        ['cross-site', 'same-site'].includes(fetchSite)) throw invalid('此地址无法访问私有数据', 403);
      if (unlock) {
        if (request.method !== 'POST') return methodNotAllowed();
        if (!loggedUnlockConfig) { loggedUnlockConfig = true; logUnlock(null); }
        const { pin: input, remember = true } = await readJson(request, 8 * 1024) ?? {};
        if (typeof remember !== 'boolean') throw invalid('解锁设置无效');
        const result = await access.unlock(input, remember);
        if (result.status === 'invalid') throw invalid('PIN 或密码不正确，请重试', 401);
        if (result.status === 'limited') return json({ error: '尝试次数过多，请稍后再试' }, 429,
          new Headers({ 'Retry-After': String(result.retryAfter) }));
        return json({ expiresAt: result.expiresAt }, 200, new Headers({ 'Set-Cookie': result.cookie }));
      }
      if (path === '/api/status' && request.method === 'GET') {
        return json({ mode: local ? 'local' : 'cloud', directUploads: netlify, expiresAt: session.expiresAt });
      }
      if (path === '/api/session') {
        if (request.method === 'GET') return json({ expiresAt: session.expiresAt });
        if (request.method === 'PATCH') {
          const { remember } = await readJson(request, 8 * 1024) ?? {};
          if (typeof remember !== 'boolean') throw invalid('解锁设置无效');
          return json({ expiresAt: session.expiresAt }, 200, new Headers({
            'Set-Cookie': access.persistence(request, session, remember),
          }));
        }
        if (request.method === 'DELETE') {
          return json({ locked: true }, 200, new Headers({ 'Set-Cookie': await access.lock(session) }));
        }
      }
      if (!storage) return json({ error: '未启用云端存储' }, 404);
      if (path === '/api/reminders') {
        const vapid = netlify ? await resolvePushConfig(storage.reminders, env, productionUrl).catch(() => {
          console.error('Unable to prepare reminder push keys');
          return null;
        }) : null;
        if (request.method === 'GET') return json(await reminderApi(storage, vapid, null, new Date(), {
          timeZone: request.headers.get('X-Diarily-Time-Zone'),
          subscriptionId: request.headers.get('X-Diarily-Subscription'),
        }));
        if (request.method === 'PATCH') {
          const action = await readJson(request, 8 * 1024);
          if (!action || typeof action !== 'object' || Array.isArray(action)) throw invalid('提醒操作无效');
          return json(await reminderApi(storage, vapid, action));
        }
      }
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
      if (!issue.publicStatus) {
        if (netlify && unlock) {
          logUnlock(issue.code === 'PGRST202' ? 'SUPABASE_UNLOCK_RPC_MISSING'
            : [401, 403].includes(issue.status) ? 'SUPABASE_ACCESS_DENIED'
            : 'SUPABASE_UNLOCK_FAILED');
        } else console.error('Journal API: upstream request failed');
      }
      return json({ error: issue.publicStatus ? issue.message : '无法连接存储，请稍后重试' }, issue.publicStatus ?? 502);
    }
  };
}
