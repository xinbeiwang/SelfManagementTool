import { createHttpApi, json } from './http-api.mjs';

export function createFunction(endpoint, env = process.env) {
  let api;
  return request => {
    const { pathname } = new URL(request.url);
    const publicPath = '/api/' + endpoint;
    const functionPath = '/.netlify/functions/' + endpoint;
    const bases = [publicPath, functionPath];
    const base = bases.find(value => pathname === value || endpoint === 'images' && pathname.startsWith(value + '/'));
    if (!base) return json({ error: '请求的页面不存在' }, 404);
    try {
      api ??= createHttpApi(env, { netlify: true, maxBody: 5 * 1024 * 1024 });
    } catch {
      return json({ error: '无法连接存储，请稍后重试' }, 503);
    }
    return api(request, publicPath + pathname.slice(base.length));
  };
}
