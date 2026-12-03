import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createFunction } from '../backend/netlify.mjs';
import { initialData } from '../frontend/src/model.js';
import { connect } from '../frontend/src/persistence.js';

const key = 'sb_secret_' + randomUUID();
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
    env: { SUPABASE_URL: 'http://127.0.0.1:' + server.address().port, SUPABASE_SECRET_KEY: key },
  };
}

function request(path, method = 'GET', payload, headers = {}) {
  return new Request('https://journal.example' + path, {
    method,
    headers: { ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

test('Netlify Functions create, reload, edit and delete records and stream private images', async t => {
  const { env, photos } = await storageFixture(t);
  const status = createFunction('status', env);
  const data = createFunction('data', env);
  const images = createFunction('images', env);
  assert.deepEqual(await (await status(request('/api/status'))).json(), { mode: 'cloud', directUploads: true });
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
  assert.equal(result.status, 503);
  assert.equal((await status(request('/api/data'))).status, 404);
});

test('browser data layer sends photos to signed URLs while retaining same-origin API paths', async t => {
  const { env } = await storageFixture(t);
  const status = createFunction('status', env);
  const data = createFunction('data', env);
  const networkFetch = globalThis.fetch;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      const req = new Request('https://journal.example' + input, options);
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
