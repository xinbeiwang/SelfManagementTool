import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHttpApi, json } from './http-api.mjs';

export function createApi(env) {
  const handle = createHttpApi(env);
  return (request, response) => {
    const path = request.url?.split('?')[0];
    if (!path?.startsWith('/api/') && path !== '/_unlock') return false;

    async function respond() {
      let webRequest;
      try {
        const url = new URL(request.url, 'http://' + request.headers.host);
        const init = { method: request.method, headers: request.headers };
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          init.body = Readable.toWeb(request);
          init.duplex = 'half';
        }
        webRequest = new Request(url, init);
      } catch {
        request.resume();
      }
      const result = webRequest ? await handle(webRequest, path) : json({ error: '请求地址无效' }, 403);
      response.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body) await pipeline(Readable.fromWeb(result.body), response);
      else response.end();
    }
    void respond().catch(() => response.destroy());
    return true;
  };
}
