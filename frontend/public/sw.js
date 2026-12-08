self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') event.respondWith(fetch(event.request));
});
self.addEventListener('push', event => {
  let test = false;
  try { test = event.data?.json()?.type === 'test'; } catch { /* Use the generic notification. */ }
  event.waitUntil(self.registration.showNotification('Diarily', {
    body: test ? '后台通知测试成功。' : '有一条提醒，打开 Diarily 后查看。',
    icon: '/icon-192.png',
    tag: test ? 'diarily-test' : 'diarily-reminder',
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) return existing.focus();
    return self.clients.openWindow('/');
  })());
});
