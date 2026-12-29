// Тап по сповіщенню таймера повертає в застосунок (імпортується в sw.js).
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const app = list.find((c) => c.url.startsWith(self.registration.scope));
      return app ? app.focus() : self.clients.openWindow(self.registration.scope);
    }),
  );
});
