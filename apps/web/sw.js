// Shows notifications when the app is closed, and opens the right screen when one is tapped.
self.addEventListener('push', (event) => {
  const message = event.data?.json() ?? {};
  event.waitUntil(self.registration.showNotification(message.title ?? 'Junction', { body: message.body ?? '', data: { url: message.url ?? '/' } }));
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
