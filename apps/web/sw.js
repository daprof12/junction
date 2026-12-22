// Shows notifications when the app is closed, and opens the right screen when one is tapped.
// The person's own choices, copied here by the page (alert.js).
async function choice(path, type) {
  try {
    return (await (await (await caches.open('alerts')).match(`/alerts${path}`))?.json())?.[type] ?? {};
  } catch {
    return {};
  }
}

// Kept on the phone for when there is no connection. Nothing about a person is ever kept here.
const KEPT = ['/offline', '/offline.js', '/styles.css'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open('offline').then((c) => c.addAll(KEPT)));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const kept = async (path) => (await (await caches.open('offline')).match(path)) ?? Response.error();
  if (request.mode === 'navigate') event.respondWith(fetch(request).catch(() => kept('/offline')));
  else if (KEPT.includes(url.pathname)) {
    event.respondWith(fetch(request).then((fresh) => {
      if (fresh.ok) {
        const copy = fresh.clone();
        event.waitUntil(caches.open('offline').then((c) => c.put(url.pathname, copy)));
      }
      return fresh;
    }, () => kept(url.pathname)));
  }
});

self.addEventListener('push', (event) => {
  const message = event.data?.json() ?? {};
  event.waitUntil((async () => {
    const path = new URL(message.url ?? '/', self.location.origin).pathname;
    const { silent, vibrate } = await choice(path, message.type);
    const windows = await self.clients.matchAll({ type: 'window' });
    // An open page plays its own sound. A ride request may sound twice: missing it is worse.
    const heard = message.type !== 'ride' && ['/driver', '/rider'].includes(path) && windows.some((c) => c.visibilityState === 'visible' && new URL(c.url).pathname === path);
    const quiet = silent || heard;
    // A silent notification may not ask for vibration as well.
    const feel = quiet ? { silent: true } : vibrate?.length ? { vibrate } : {};
    // Only the newest request or call matters, so it takes the place of the one before.
    const only = ['ride', 'call'].includes(message.type) ? { tag: message.type, renotify: !quiet } : {};
    await self.registration.showNotification(message.title ?? 'Junction', { body: message.body ?? '', data: { url: message.url ?? '/' }, icon: `/icons/${['/driver', '/company', '/admin'].includes(path) ? path.slice(1) : 'rider'}-192.png`, badge: '/icons/badge.png', ...feel, ...only });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((c) => new URL(c.url).pathname === url.pathname);
    if (!open) return self.clients.openWindow(url.href);
    open.postMessage({ place: url.hash.slice(1) }); // the page is already there: it only has to show the right part
    return open.focus();
  })());
});
