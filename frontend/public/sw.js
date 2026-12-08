self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate') event.respondWith(fetch(event.request));
});
self.addEventListener('push', event => {
  let type;
  try { type = event.data?.json()?.type; } catch { /* Use the generic notification. */ }
  const messages = { test: '后台通知测试成功。', daily: '今天的记录时间到了，记下此刻的生活吧。' };
  const known = Object.hasOwn(messages, type);
  event.waitUntil(self.registration.showNotification('Diarily', {
    body: known ? messages[type] : '有一条提醒，打开 Diarily 后查看。',
    icon: '/icon-192.png',
    tag: known ? 'diarily-' + type : 'diarily-reminder',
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
