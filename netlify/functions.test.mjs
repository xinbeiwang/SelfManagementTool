import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createFunction } from '../backend/netlify.mjs';
import { initialData } from '../frontend/src/model.js';
import { connect } from '../frontend/src/persistence.js';

const key = 'sb_secret_' + randomUUID();
const pin = randomUUID();
const bucket = 'journal-images';
const date = '2026-12-03';
const updatedAt = date + 'T12:00:00Z';
const imageBytes = Buffer.alloc(8 * 1024 * 1024, 17);
const photoUrl = id => '/api/images/' + id;

async function storageFixture(t) {
  let rows = {
    revision: 0, entries: [], images: [], cycles: [], observations: [], events: [],
    settings: { average_cycle_length: 28, average_period_length: 5, usual_ovulation_side: 'unknown' },
  };
  const photos = new Map();
  const signedObjects = new Map();
  const sessions = new Map();
  let reminders = { revision: 0, first_used_at: '2026-10-01T10:00:00Z', state: {} };
  let failures = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    const read = async () => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      return Buffer.concat(chunks);
    };
    const signPath = '/storage/v1/object/upload/sign/' + bucket + '/';
    if (url.pathname.startsWith(signPath) && req.method === 'PUT') {
      const path = url.pathname.slice(signPath.length);
      const token = signedObjects.get(path);
      if (!token || url.searchParams.get('token') !== token || req.headers.apikey || photos.has(path)) return send({}, 403);
      photos.set(path, { bytes: await read(), type: req.headers['content-type'] });
      return send({ Key: path });
    }
    if (req.headers.apikey !== key) return send({}, 401);
    if (url.pathname === '/rest/v1/journal_reminders') {
      if (req.method === 'GET') return send([reminders]);
      const patch = JSON.parse((await read()).toString());
      if (url.searchParams.get('revision') !== 'eq.' + reminders.revision) return send([]);
      reminders = { ...reminders, ...patch };
      return send([reminders]);
    }
    if (url.pathname.endsWith('/rpc/journal_access_unlock')) {
      const { matches, session_hash } = JSON.parse((await read()).toString());
      assert.equal(typeof matches, 'boolean');
      if (failures >= 5) return send({ status: 'limited', retryAfter: 900 });
      if (!matches) {
        assert.equal(session_hash, null);
        failures++;
        return send({ status: 'invalid' });
      }
      assert.match(session_hash, /^[0-9a-f]{64}$/);
      failures = 0;
      const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
      sessions.set(session_hash, expiresAt);
      return send({ status: 'unlocked', expiresAt });
    }
    if (url.pathname.endsWith('/rpc/journal_access_check')) {
      const { session_hash } = JSON.parse((await read()).toString());
      return send(sessions.get(session_hash) ?? null);
    }
    if (url.pathname.endsWith('/rpc/journal_access_lock')) {
      const { session_hash } = JSON.parse((await read()).toString());
      sessions.delete(session_hash);
      return send(null);
    }
    if (url.pathname.startsWith(signPath) && req.method === 'POST') {
      await read();
      const path = url.pathname.slice(signPath.length);
      const token = randomUUID();
      signedObjects.set(path, token);
      return send({ url: url.pathname.replace('/storage/v1', '') + '?token=' + token });
    }
    if (url.pathname.endsWith('/rpc/journal_read')) return send(rows);
    if (url.pathname.endsWith('/rpc/journal_write')) {
      const { payload, expected_revision } = JSON.parse((await read()).toString());
      if (expected_revision !== rows.revision) return send({ code: '40001' }, 409);
      const retained = new Set(payload.images.map(photo => photo.storage_path));
      const pending_cleanup = rows.images.filter(photo => !retained.has(photo.storage_path)).map(photo => photo.storage_path);
      rows = {
        ...payload, revision: rows.revision + 1,
        cycles: payload.cycles.map(item => ({ ...item, period_length: item.period_end_date ? 1 : null })),
      };
      return send({ ...rows, pending_cleanup });
    }
    if (url.pathname.endsWith('/rpc/journal_ack_storage_cleanup')) { await read(); return send(null); }
    if (url.pathname === '/rest/v1/journal_images') {
      return send(rows.images.filter(photo => 'eq.' + photo.id === url.searchParams.get('id')));
    }
    if (url.pathname === '/storage/v1/object/' + bucket && req.method === 'DELETE') {
      for (const path of JSON.parse((await read()).toString()).prefixes) photos.delete(path);
      return send([]);
    }
    const prefix = '/storage/v1/object/authenticated/' + bucket + '/';
    if (url.pathname.startsWith(prefix)) {
      const photo = photos.get(url.pathname.slice(prefix.length));
      if (!photo) return send({}, 404);
      res.writeHead(200, { 'Content-Type': photo.type, 'Content-Length': photo.bytes.length });
      return res.end(req.method === 'HEAD' ? undefined : photo.bytes);
    }
    return send({}, 404);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return {
    photos,
    sessions,
    env: { SUPABASE_URL: 'http://127.0.0.1:' + server.address().port, SUPABASE_SECRET_KEY: key, APP_ACCESS_PIN: pin },
  };
}

function request(path, method = 'GET', payload, headers = {}) {
  return new Request('https://journal.example' + path, {
    method,
    headers: { ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

async function openSession(env) {
  const response = await createFunction('unlock', env)(request('/api/unlock', 'POST', { pin }));
  assert.equal(response.status, 200);
  return { cookie: response.headers.getSetCookie()[0].split(';')[0], response };
}

test('reminder preferences are private, default off and persist across Functions invocations', async t => {
  const { env } = await storageFixture(t);
  const handler = createFunction('reminders', env);
  assert.equal((await handler(request('/api/reminders'))).status, 401);
  const { cookie } = await openSession(env);
  const headers = { Cookie: cookie };
  const path = '/api/reminders';
  const initial = await (await handler(request(path, 'GET', undefined, headers))).json();
  assert.deepEqual(initial.enabled, {
    dailyReminderEnabled: false, periodReminderEnabled: false, ovulationReminderEnabled: false,
    inactiveReminderEnabled: false, backupReminderEnabled: false,
  });
  assert.equal(initial.dailyReminderTime, '20:00');
  assert.deepEqual(initial.due, []);
  assert.equal(initial.publicKey, null);
  const context = { deploy: { context: 'production' }, site: { url: 'https://journal.example' } };
  assert.equal((await handler(request(path), context)).status, 401);
  const production = await (await handler(request(path, 'GET', undefined, headers), context)).json();
  assert.match(production.publicKey, /^[A-Za-z0-9_-]{87}$/);
  assert.equal(production.privateKey, undefined);
  assert.equal((await handler(request(path, 'PATCH', {
    type: 'preferences', setting: 'backupReminderEnabled', enabled: true, timeZone: 'Europe/Berlin',
  }, headers))).status, 200);
  const next = createFunction('reminders', env);
  const saved = await (await next(request(path, 'GET', undefined, headers))).json();
  assert.equal(saved.enabled.backupReminderEnabled, true);
  assert.equal(saved.due[0].href, '#/settings/data');
  const exported = await (await next(request(path, 'PATCH', { type: 'backup' }, headers))).json();
  assert.ok(exported.lastBackupAt);
  assert.deepEqual(exported.due, []);
  const daily = { type: 'preferences', setting: 'dailyReminderEnabled', enabled: true, timeZone: 'Europe/Berlin' };
  assert.equal((await next(request(path, 'PATCH', { ...daily, time: '24:00' }, headers))).status, 400);
  for (const time of ['00:00', '08:07', '23:59']) {
    assert.equal((await next(request(path, 'PATCH', { ...daily, time }, headers))).status, 200);
    const reloaded = await (await createFunction('reminders', env)(request(path, 'GET', undefined, headers))).json();
    assert.equal(reloaded.dailyReminderTime, time);
    assert.equal(reloaded.enabled.dailyReminderEnabled, true);
  }
  const disabled = await (await next(request(path, 'PATCH', { ...daily, enabled: false }, headers))).json();
  assert.equal(disabled.enabled.dailyReminderEnabled, false);
  assert.equal(disabled.dailyReminderTime, '23:59');
});

test('remembering unlock changes cookie duration without extending the server session', async t => {
  const { env } = await storageFixture(t);
  const unlock = createFunction('unlock', env);
  const session = createFunction('session', env);
  const response = await unlock(request('/api/unlock', 'POST', { pin, remember: false }));
  assert.equal(response.status, 200);
  const original = response.headers.getSetCookie()[0];
  assert.match(original, /HttpOnly; Secure; SameSite=Strict$/);
  const cookie = original.split(';')[0];
  const expected = await response.json();
  assert.equal((await session(request('/api/session', 'PATCH', { remember: true }))).status, 401);
  const remembered = await session(request('/api/session', 'PATCH', { remember: true }, { Cookie: cookie }));
  assert.equal(remembered.status, 200);
  assert.match(remembered.headers.getSetCookie()[0], /; Max-Age=\d+$/);
  assert.deepEqual(await remembered.json(), expected);
  const browserOnly = await session(request('/api/session', 'PATCH', { remember: false }, { Cookie: cookie }));
  assert.equal(browserOnly.headers.getSetCookie()[0], original);
});

test('Netlify Functions create, reload, edit and delete records and stream private images', async t => {
  const { env, photos } = await storageFixture(t);
  const { cookie } = await openSession(env);
  const withSession = endpoint => {
    const handler = createFunction(endpoint, env);
    return req => { req.headers.set('Cookie', cookie); return handler(req); };
  };
  const status = withSession('status');
  const data = withSession('data');
  const images = withSession('images');
  const { mode, directUploads, expiresAt } = await (await status(request('/api/status'))).json();
  assert.deepEqual({ mode, directUploads }, { mode: 'cloud', directUploads: true });
  assert.ok(expiresAt > Date.now());
  assert.equal((await data(request('/api/data', 'GET', undefined, { Origin: 'https://other.example' }))).status, 403);
  assert.equal((await data(request('/api/data', 'PUT', {}, { 'Content-Length': '6291456' }))).status, 413);
  assert.deepEqual(await (await data(request('/.netlify/functions/data'))).json(), { revision: 0, data: initialData });

  async function prepare(bytes, name) {
    const id = randomUUID();
    const response = await data(request('/api/data', 'POST', { id, size: bytes.length, contentType: 'image/png' }));
    assert.equal(response.status, 200);
    const { url, claim } = await response.json();
    assert.equal(new URL(url).origin, env.SUPABASE_URL);
    const upload = await fetch(url, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'image/png', 'x-upsert': 'false' } });
    assert.equal(upload.status, 200);
    return { photo: { id, name, src: photoUrl(id) }, claim };
  }
  async function save(payload, revision, uploads = []) {
    const result = await data(request('/.netlify/functions/data', 'PUT', { data: payload, revision, uploads }));
    assert.equal(result.status, 200);
    return result.json();
  }

  const first = await prepare(imageBytes, 'first.png');
  const ids = Array.from({ length: 5 }, () => randomUUID());
  const entry = (id, content, attached = []) => ({ id, date, section: 'life', content, images: attached, createdAt: updatedAt, updatedAt });
  const firstData = {
    ...initialData,
    entries: [entry(ids[0], '散步', [first.photo]), entry(ids[1], '阅读')],
    cycles: [{ id: ids[2], start: date, end: date, notes: '', updatedAt }],
    observations: [{
      id: ids[3], date, note: '', updatedAt,
      events: [{ id: ids[4], type: 'insomnia', side: 'unknown', intensity: 4, hours: 2, note: '' }],
    }],
  };
  const saved = await save(firstData, 0, [first.claim]);
  assert.equal(saved.revision, 1);
  assert.equal(saved.data.entries.length, 2);
  assert.equal(saved.data.cycles[0].periodLength, 1);
  assert.equal(saved.data.observations[0].events[0].hours, 2);
  assert.deepEqual(await (await data(request('/api/data'))).json(), saved);
  const original = await images(request(first.photo.src));
  assert.equal(original.status, 200);
  assert.equal(original.headers.get('Cache-Control'), 'no-store');
  assert.equal(original.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), imageBytes);

  const replacement = await prepare(Buffer.from([4, 2]), 'replacement.png');
  const next = { ...saved.data, entries: [entry(ids[0], '散步回来', [replacement.photo]), saved.data.entries[1]] };
  const tampered = (replacement.claim.startsWith('A') ? 'B' : 'A') + replacement.claim.slice(1);
  assert.equal((await data(request('/api/data', 'PUT', { data: next, revision: 1, uploads: [tampered] }))).status, 400);
  const edited = await save(next, 1, [replacement.claim]);
  assert.equal(edited.data.entries[0].id, ids[0]);
  assert.equal(edited.data.entries[0].content, '散步回来');
  assert.equal(photos.size, 1);
  assert.equal((await images(request(first.photo.src))).status, 404);
  const refreshed = await images(request('/.netlify/functions/images/' + replacement.photo.id));
  assert.deepEqual(Buffer.from(await refreshed.arrayBuffer()), Buffer.from([4, 2]));
  assert.equal((await data(request('/api/data', 'PUT', { data: next, revision: 1 }))).status, 409);

  const removed = await save({ ...edited.data, entries: [entry(ids[0], '散步回来')] }, 2);
  assert.equal(removed.data.entries.length, 1);
  assert.equal(removed.data.entries[0].images.length, 0);
  assert.equal(photos.size, 0);
  assert.equal((await images(request(replacement.photo.src))).status, 404);
});

test('a Netlify deployment with missing credentials reports an error without falling back to local data', async () => {
  const status = createFunction('status', {});
  const result = await status(request('/api/status'));
  assert.equal(result.status, 401);
  assert.equal((await status(request('/api/data'))).status, 404);
  const unlock = createFunction('unlock', {});
  assert.equal((await unlock(request('/_unlock', 'POST', { pin }))).status, 503);
});

test('all unlock aliases accept only POST and report configuration failures without values', async t => {
  const { env } = await storageFixture(t);
  const unlock = createFunction('unlock', env);
  for (const path of ['/api/unlock', '/_unlock', '/.netlify/functions/unlock']) {
    const get = await unlock(request(path));
    assert.equal(get.status, 405);
    assert.equal(get.headers.get('Allow'), 'POST');
    assert.equal((await unlock(request(path, 'POST'))).status, 415);
  }
  const errors = t.mock.method(console, 'error', () => {});
  const missing = createFunction('unlock', { ...env, APP_ACCESS_PIN: undefined, SUPABASE_SECRET_KEY: '' });
  assert.equal((await missing(request('/api/unlock', 'POST'))).status, 503);
  const log = errors.mock.calls[0].arguments[0];
  assert.deepEqual(JSON.parse(log), {
    environment: {
      APP_ACCESS_PIN: { exists: false, empty: null, readSucceeded: false },
      SUPABASE_URL: { exists: true, empty: false, readSucceeded: true },
      SUPABASE_SECRET_KEY: { exists: true, empty: true, readSucceeded: true },
    },
    errorType: 'PIN_MISSING',
  });
  assert.ok(!log.includes(pin) && !log.includes(key) && !log.includes(env.SUPABASE_URL));
});

test('browser data layer sends photos to signed URLs while retaining same-origin API paths', async t => {
  const { env } = await storageFixture(t);
  const status = createFunction('status', env);
  const data = createFunction('data', env);
  const { cookie } = await openSession(env);
  const networkFetch = globalThis.fetch;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      const req = new Request('https://journal.example' + input, options);
      req.headers.set('Cookie', cookie);
      calls.push([req.method, input]);
      if (req.method === 'PUT') assert.ok(!(await req.clone().text()).includes('data:image/'));
      return input === '/api/status' ? status(req) : data(req);
    }
    if (options?.credentials === 'omit' && options.method === 'PUT') {
      assert.equal(new URL(input).origin, env.SUPABASE_URL);
      assert.equal(new Headers(options.headers).has('apikey'), false);
      calls.push(['PUT', 'Storage']);
    }
    return networkFetch(input, options);
  });
  const driver = await connect();
  const previous = await driver.load();
  const id = randomUUID();
  const photo = { id, name: 'browser.png', src: 'data:image/png;base64,BAI=' };
  const entries = [{
    id: randomUUID(), date, section: 'life', content: '新日记',
    images: [photo], createdAt: updatedAt, updatedAt,
  }];
  const saved = await driver.save({ ...previous.data, entries }, previous.revision);
  assert.equal(saved.data.entries[0].images[0].src, photoUrl(id));
  assert.deepEqual(calls, [
    ['GET', '/api/status'], ['GET', '/api/data'],
    ['POST', '/api/data'], ['PUT', 'Storage'], ['PUT', '/api/data'],
  ]);
  const restored = await driver.save({ ...previous.data, entries }, saved.revision);
  assert.equal(restored.data.entries[0].images[0].id, id);
});

test('all journal APIs reject unauthenticated requests and locking revokes a previously valid cookie', async t => {
  const { env, sessions } = await storageFixture(t);
  const status = createFunction('status', env);
  const data = createFunction('data', env);
  const images = createFunction('images', env);
  const lock = createFunction('session', env);
  const unlock = createFunction('unlock', env);
  for (const result of [
    await status(request('/api/status')),
    await data(request('/api/data')),
    await data(request('/.netlify/functions/data', 'PUT', {})),
    await data(request('/api/data', 'POST', {})),
    await images(request(photoUrl(randomUUID()))),
    await images(request('/.netlify/functions/images/' + randomUUID())),
    await lock(request('/api/session', 'DELETE')),
    await lock(request('/api/session')),
    await lock(request('/api/unknown')),
    await lock(request('/.netlify/functions/session/unknown')),
  ]) assert.equal(result.status, 401);

  const incorrect = await unlock(request('/.netlify/functions/unlock', 'POST', { pin: randomUUID() }));
  assert.equal(incorrect.status, 401);
  assert.equal(incorrect.headers.getSetCookie().length, 0);
  assert.equal(await incorrect.json().then(body => body.error), 'PIN 或密码不正确，请重试');
  const blockedOrigin = await unlock(request('/_unlock', 'POST', { pin }, { Origin: 'https://other.example' }));
  assert.equal(blockedOrigin.status, 403);

  const { cookie, response } = await openSession(env);
  assert.match(response.headers.getSetCookie()[0], /^__Host-journal-session=.*; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200$/);
  const expires = await response.json();
  assert.deepEqual(Object.keys(expires), ['expiresAt']);
  const saved = await status(request('/api/status', 'GET', undefined, { Cookie: cookie }));
  assert.equal(saved.status, 200);
  assert.equal((await data(request('/api/data', 'GET', undefined, { Cookie: cookie }))).status, 200);
  const sessionState = await lock(request('/api/session', 'GET', undefined, { Cookie: cookie }));
  assert.equal(sessionState.status, 200);
  assert.deepEqual(await sessionState.json(), expires);
  assert.equal((await createFunction('data', { ...env, APP_ACCESS_PIN: randomUUID() })(
    request('/api/data', 'GET', undefined, { Cookie: cookie }),
  )).status, 401, 'changing PIN invalidates old cookies');
  const revoked = await lock(request('/api/session', 'DELETE', undefined, { Cookie: cookie }));
  assert.equal(revoked.status, 200);
  assert.match(revoked.headers.getSetCookie()[0], /Max-Age=0$/);
  assert.equal(sessions.size, 0);
  assert.equal((await data(request('/api/data', 'GET', undefined, { Cookie: cookie }))).status, 401);
});

test('PIN retry limit is shared across Function instances', async t => {
  const { env } = await storageFixture(t);
  for (let i = 0; i < 5; i++) {
    const attempt = await createFunction('unlock', env)(request('/_unlock', 'POST', { pin: randomUUID() }));
    assert.equal(attempt.status, 401);
  }
  const blocked = await createFunction('unlock', env)(request('/_unlock', 'POST', { pin }));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('Retry-After'), '900');
  assert.equal(blocked.headers.getSetCookie().length, 0);
});
