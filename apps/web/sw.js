// Shows notifications when the app is closed, and opens the right screen when one is tapped.
self.addEventListener('push', (event) => {
  const message = event.data?.json() ?? {};
  event.waitUntil(self.registration.showNotification(message.title ?? 'Junction', { body: message.body ?? '', data: { url: message.url ?? '/' } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => open.find((c) => c.url === url)?.focus() ?? self.clients.openWindow(url)));
});
