const listeners = new Set();
const channel = typeof window !== 'undefined' && 'BroadcastChannel' in window
  ? new BroadcastChannel('journal-session-lock') : null;

function signalLock() {
  for (const listener of listeners) listener();
}
channel?.addEventListener('message', signalLock);

export function watchSessionLock(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function fetchWithSession(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (response.status === 401) signalLock();
  return response;
}

export async function unlockApp(pin, remember) {
  const response = await fetch('/api/unlock', {
    method: 'POST', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin, remember }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !Number.isSafeInteger(result?.expiresAt)) {
    throw new Error(result?.error ?? '暂时无法解锁，请稍后重试');
  }
  return result;
}

export async function updateSessionPersistence(remember) {
  const response = await fetchWithSession('/api/session', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ remember }),
  });
  if (!response.ok) throw new Error('暂时无法更新解锁设置，请重试');
}

export async function lockApp() {
  const response = await fetch('/api/session', { method: 'DELETE', cache: 'no-store' });
  if (!response.ok && response.status !== 401) throw new Error('暂时无法锁定，请重试');
  channel?.postMessage('locked');
}
