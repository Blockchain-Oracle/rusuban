// Rusuban web push: show the notification; a click focuses the app on data.url.
// A note about an item carries Reply (opens your thread with the item attached) and Done
// (opens the item and marks it done), where the browser shows notification buttons.
self.addEventListener('push', (event) => {
  const msg = event.data ? event.data.json() : {};
  const data = msg.data || {};
  const note = data.kind === 'note' && typeof data.itemId === 'string';
  event.waitUntil(
    self.registration.showNotification(msg.title || 'Rusuban', {
      body: msg.body || '',
      data,
      icon: '/favicon.ico',
      ...(note
        ? {
            actions: [
              { action: 'reply', title: 'Reply' },
              { action: 'done', title: 'Done' },
            ],
          }
        : {}),
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const item = typeof data.itemId === 'string' ? encodeURIComponent(data.itemId) : null;
  const url =
    item && event.action === 'reply'
      ? `/?item=${item}`
      : item && event.action === 'done'
        ? `/item/${item}?done=1`
        : data.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ('focus' in w) {
          w.navigate(url);
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
