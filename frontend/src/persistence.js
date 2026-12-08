import { initialData, journalData } from './model.js';
import { fetchWithSession } from './session.js';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('lifecycle-journal', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('journal');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function localTransaction(mode, callback) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('journal', mode);
    const store = tx.objectStore('journal');
    let result;
    let failure;
    callback(store, value => { result = value; }, error => { failure = error; tx.abort(); });
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onabort = () => { db.close(); reject(failure ?? tx.error ?? new Error('浏览器存储失败')); };
  });
}

async function api(url, options) {
  const response = await fetchWithSession(url, options);
  if (!response.ok) {
    const error = new Error((await response.json().catch(() => null))?.error ?? '连接失败');
    error.conflict = response.status === 409;
    throw error;
  }
  return response.json();
}

function sendData(method, payload) {
  return api('/api/data', {
    method, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

async function saveWithDirectUploads(data, revision) {
  const entries = [];
  const uploads = [];
  // Netlify functions receive metadata only. Each original goes directly to
  // the single private Storage path authorized by the server.
  for (const entry of data.entries) {
    const images = [];
    for (const photo of entry.images) {
      if (!photo.src.startsWith('data:')) {
        images.push(photo);
        continue;
      }
      const file = await fetch(photo.src).then(response => response.blob());
      const { url, claim } = await sendData('POST', { id: photo.id, size: file.size, contentType: file.type });
      const response = await fetch(url, {
        method: 'PUT', body: file, credentials: 'omit', redirect: 'error',
        headers: { 'Content-Type': file.type, 'x-upsert': 'false' },
      });
      if (!response.ok) throw new Error('图片上传失败，请重试');
      uploads.push(claim);
      images.push({ ...photo, src: '/api/images/' + photo.id });
    }
    entries.push({ ...entry, images });
  }
  return sendData('PUT', { data: { ...data, entries }, revision, uploads });
}

export async function connect() {
  const { mode, directUploads } = await api('/api/status');
  if (mode === 'cloud') {
    return {
      mode,
      load: () => api('/api/data'),
      save: directUploads ? saveWithDirectUploads : (data, revision) => sendData('PUT', { data, revision }),
    };
  }
  return {
    mode,
    load: () => localTransaction('readonly', (store, done) => {
      const request = store.get('state');
      request.onsuccess = () => {
        const existing = request.result;
        done(existing ? { ...existing, data: journalData(existing.data) } : { data: initialData, revision: 0 });
      };
    }),
    save: (data, revision) => localTransaction('readwrite', (store, done, abort) => {
      const request = store.get('state');
      request.onsuccess = () => {
        if ((request.result?.revision ?? 0) !== revision) {
          abort(Object.assign(new Error('记录已在另一个窗口更新'), { conflict: true }));
          return;
        }
        const state = { data, revision: revision + 1 };
        store.put(state, 'state');
        done(state);
      };
    }),
  };
}

export function readPhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(file.type)) {
    return Promise.reject(new Error('请选择 JPG、PNG、WebP、GIF 或 AVIF 图片'));
  }
  if (file.size > 8 * 1024 * 1024) return Promise.reject(new Error('每张图片最多 8 MB'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}
