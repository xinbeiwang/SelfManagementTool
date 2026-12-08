import { createHttpApi, json } from './http-api.mjs';

export function createFunction(endpoint, env = process.env) {
  let api;
  return (request, context) => {
    const { pathname } = new URL(request.url);
    const publicPath = '/api/' + endpoint;
    const functionPath = '/.netlify/functions/' + endpoint;
    const aliases = endpoint === 'unlock' ? [publicPath, functionPath, '/_unlock'] : [publicPath, functionPath];
    const base = aliases.find(value => pathname === value ||
      endpoint === 'images' && pathname.startsWith(value + '/'));
    let path = base ? publicPath + pathname.slice(base.length) : null;
    if (endpoint === 'session' && !path) {
      // The catch-all rewrite never dispatches to another API; it only
      // enforces the session check on unknown /api/ paths.
      if (pathname.startsWith('/api/') || pathname.startsWith(functionPath + '/')) path = '/api/_unknown';
    }
    if (!path) return json({ error: '请求的页面不存在' }, 404);
    try {
      api ??= createHttpApi(env, { netlify: true, maxBody: 5 * 1024 * 1024 });
    } catch {
      return json({ error: '无法连接存储，请稍后重试' }, 503);
    }
    const productionUrl = endpoint === 'reminders' && context?.deploy?.context === 'production'
      ? context.site?.url || env.URL : undefined;
    return api(request, path, productionUrl);
  };
}
