import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { EnvHttpProxyAgent } from 'undici';
import { photoData } from '../frontend/src/validate.js';

const bucket = 'journal-images';
const reminderRow = '/rest/v1/journal_reminders?user_id=eq.00000000-0000-4000-8000-000000000001';
const imageUrl = id => '/api/images/' + id;
const integer = value => value === '' || value == null ? null : Number(value);
const objectPath = path => '/storage/v1/object/authenticated/' + bucket + '/' + path;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maxPhoto = 8 * 1024 * 1024;
const validUpload = upload => upload && typeof upload.id === 'string' && uuid.test(upload.id) &&
  /^image\/(png|jpeg|webp|gif|avif)$/.test(upload.contentType) &&
  Number.isInteger(upload.size) && upload.size > 0 && upload.size <= maxPhoto;
const invalidUpload = () => Object.assign(new Error('图片格式或大小无效，请重新选择原图'), { publicStatus: 400 });

function fromRows(rows) {
  const images = Map.groupBy(rows.images, photo => photo.journal_entry_id);
  const events = Map.groupBy(rows.events, event => event.body_observation_id);
  return {
    revision: rows.revision,
    data: {
      entries: rows.entries.map(row => ({
        id: row.id, date: row.entry_date, section: row.section_type, content: row.content,
        createdAt: row.created_at, updatedAt: row.updated_at,
        images: (images.get(row.id) ?? []).map(photo => ({
          id: photo.id, name: photo.file_name, src: imageUrl(photo.id), ...(photo.caption ? { caption: photo.caption } : {}),
        })),
      })),
      cycles: rows.cycles.map(row => ({
        id: row.id, start: row.period_start_date, end: row.period_end_date, cycleLength: row.cycle_length,
        periodLength: row.period_length, notes: row.notes, updatedAt: row.updated_at,
      })),
      observations: rows.observations.map(row => ({
        id: row.id, date: row.entry_date, sleep: row.sleep_quality, mood: row.mood_score,
        energy: row.energy_score, note: row.note, updatedAt: row.updated_at,
        events: (events.get(row.id) ?? []).map(event => ({
          id: event.id, type: event.symptom_type, side: event.side, intensity: event.intensity,
          hours: event.duration_hours, note: event.note,
        })),
      })),
    },
  };
}

function toRows(data, images, legacySettings) {
  return {
    entries: data.entries.map(item => ({
      id: item.id, entry_date: item.date, section_type: item.section, content: item.content,
      created_at: item.createdAt, updated_at: item.updatedAt,
    })),
    images,
    cycles: data.cycles.map(item => ({
      id: item.id, period_start_date: item.start, period_end_date: item.end || null,
      cycle_length: integer(item.cycleLength), notes: item.notes ?? '', updated_at: item.updatedAt,
    })),
    observations: data.observations.map(item => ({
      id: item.id, entry_date: item.date, sleep_quality: integer(item.sleep), mood_score: integer(item.mood),
      energy_score: integer(item.energy), note: item.note, updated_at: item.updatedAt,
      sleep_issue: item.events.some(event => event.type === 'insomnia'),
    })),
    events: data.observations.flatMap(item => item.events.map((event, position) => ({
      id: event.id, body_observation_id: item.id, symptom_type: event.type, side: event.side,
      intensity: integer(event.intensity), duration_hours: integer(event.hours), note: event.note ?? '', position,
    }))),
    settings: legacySettings,
  };
}

class UpstreamError extends Error {
  constructor(status, code) {
    super(`Supabase response ${status}`);
    this.code = code;
    this.status = status;
  }
}

export function createSupabase(url, key) {
  const base = new URL(url);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))) {
    throw new Error('SUPABASE_URL must use HTTPS or a local Supabase instance');
  }
  const dispatcher = new EnvHttpProxyAgent();
  async function request(path, { method = 'GET', body, contentType = 'application/json', headers } = {}) {
    const response = await fetch(new URL(path, base), { method, body, dispatcher, redirect: 'error',
      headers: { apikey: key, ...key.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + key },
        ...(body ? { 'Content-Type': contentType } : {}), ...headers },
      signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new UpstreamError(response.status, (await response.json().catch(() => null))?.code);
    return response;
  }
  const rpc = (name, args = {}) => request('/rest/v1/rpc/' + name, { method: 'POST', body: JSON.stringify(args) }).then(res => res.json());
  const read = () => rpc('journal_read');
  const sign = payload => createHmac('sha256', key).update('journal-storage-upload:' + payload).digest();

  function verifyClaim(claim) {
    if (typeof claim !== 'string' || claim.length > 512 || !/^[\w-]+\.[\w-]{43}$/.test(claim)) throw invalidUpload();
    const [payload, signature] = claim.split('.');
    if (!timingSafeEqual(Buffer.from(signature, 'base64url'), sign(payload))) throw invalidUpload();
    const upload = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!validUpload(upload) || !/^originals\/[a-f0-9-]{36}$/.test(upload.path) || upload.expires < Date.now()) throw invalidUpload();
    return upload;
  }

  async function checkUploadedObject(upload) {
    let response;
    try { response = await request(objectPath(upload.path), { method: 'HEAD' }); }
    catch (issue) {
      if (issue instanceof UpstreamError && [400, 404].includes(issue.status)) throw invalidUpload();
      throw issue;
    }
    if (Number(response.headers.get('content-length')) !== upload.size || response.headers.get('content-type') !== upload.contentType) {
      throw invalidUpload();
    }
  }
  async function discard(paths) {
    for (let i = 0; i < paths.length; i += 100) {
      const batch = paths.slice(i, i + 100);
      try {
        await request('/storage/v1/object/' + bucket, { method: 'DELETE', body: JSON.stringify({ prefixes: batch }) });
        await rpc('journal_ack_storage_cleanup', { paths: batch });
      } catch (issue) { console.error('Storage cleanup pending:', issue.message); }
    }
  }
  return {
    reminders: {
      async read() {
        const [row] = await (await request(reminderRow)).json();
        if (!row) throw new Error('Missing reminder state');
        return row;
      },
      async update(revision, state) {
        const response = await request(reminderRow + '&revision=eq.' + revision, {
          method: 'PATCH', headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ state, revision: revision + 1 }),
        });
        return (await response.json()).length === 1;
      },
    },
    access: {
      issue: (matches, session_hash) => rpc('journal_access_unlock', { matches, session_hash }),
      check: session_hash => rpc('journal_access_check', { session_hash }),
      lock: session_hash => rpc('journal_access_lock', { session_hash }),
    },
    load: async () => fromRows(await read()),
    async prepareUpload(input) {
      if (!validUpload(input)) throw invalidUpload();
      const { id, size, contentType } = input;
      const path = 'originals/' + randomUUID();
      const route = '/object/upload/sign/' + bucket + '/' + path;
      const response = await request('/storage/v1' + route, { method: 'POST', body: '{}' });
      const { url } = await response.json();
      const signed = new URL('/storage/v1' + url, base);
      if (signed.pathname !== '/storage/v1' + route || !signed.searchParams.get('token')) {
        throw new Error('Invalid Storage upload URL');
      }
      const payload = Buffer.from(JSON.stringify({ id, size, contentType, path, expires: Date.now() + 30 * 60 * 1000 })).toString('base64url');
      return { url: signed.href, claim: payload + '.' + sign(payload).toString('base64url') };
    },
    async save(data, revision, claims = []) {
      const current = await read();
      const conflict = () => Object.assign(new Error('记录已在另一个窗口更新'), { publicStatus: 409 });
      if (current.revision !== revision) throw conflict();
      const existing = new Map(current.images.map(photo => [photo.id, photo.storage_path]));
      const prepared = new Map();
      const usedPaths = new Set(existing.values());
      for (const claim of claims) {
        const upload = verifyClaim(claim);
        if (prepared.has(upload.id) || usedPaths.has(upload.path)) throw invalidUpload();
        prepared.set(upload.id, upload);
        usedPaths.add(upload.path);
      }
      const uploads = [];
      const attached = [];
      const images = data.entries.flatMap(entry => entry.images.map((photo, position) => {
        let path = existing.get(photo.id);
        const match = photoData.exec(photo.src);
        const uploaded = prepared.get(photo.id);
        if (uploaded) {
          if (match) throw invalidUpload();
          path = uploaded.path;
          attached.push(uploaded);
        }
        if (match) {
          const contentType = match[1];
          const bytes = Buffer.from(match[2], 'base64');
          if (bytes.length > maxPhoto || bytes.length === 0 || bytes.toString('base64') !== match[2]) {
            throw Object.assign(new Error('图片格式或大小无效'), { publicStatus: 400 });
          }
          path = 'originals/' + randomUUID();
          uploads.push({ path, bytes, contentType });
        }
        if (!path) throw Object.assign(new Error('找不到这张图片，请重新选择原图'), { publicStatus: 400 });
        return { id: photo.id, journal_entry_id: entry.id, storage_path: path, file_name: photo.name, position };
      }));
      if (attached.length !== prepared.size) throw invalidUpload();
      const newPaths = [...uploads, ...attached].map(upload => upload.path);
      try {
        for (let offset = 0; offset < attached.length; offset += 8) {
          await Promise.all(attached.slice(offset, offset + 8).map(checkUploadedObject));
        }
        for (const upload of uploads) {
          await request('/storage/v1/object/' + bucket + '/' + upload.path, {
            method: 'POST', body: upload.bytes, contentType: upload.contentType,
          });
        }
      } catch (issue) {
        await discard(newPaths);
        throw issue;
      }
      let rows;
      try {
        rows = await rpc('journal_write', { payload: toRows(data, images, current.settings), expected_revision: revision });
      } catch (issue) {
        // A transport failure can occur after PostgreSQL commits. Keep uploaded objects in that case.
        if (issue instanceof UpstreamError && ['40001', '23505', '23514', '23503', '22001'].includes(issue.code)) {
          await discard(newPaths);
        }
        if (issue.code === '40001') throw conflict();
        throw issue;
      }
      await discard(rows.pending_cleanup);
      return fromRows(rows);
    },
    async photo(id) {
      const rows = await request('/rest/v1/journal_images?select=storage_path&id=eq.' + id).then(res => res.json());
      if (!rows.length) throw Object.assign(new Error('图片不存在'), { publicStatus: 404 });
      return request(objectPath(rows[0].storage_path));
    },
  };
}
