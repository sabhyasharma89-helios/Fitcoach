/* FitOS web reminders: imported into the generated service worker. Best effort — Chrome decides when periodic sync runs. */
async function fitosCheckReminders() {
  const c = await caches.open('fitos-reminders');
  const res = await c.match('/__fitos_reminders.json');
  if (!res) return;
  const plan = await res.json();
  const now = Date.now();
  const due = plan.filter((p) => p.at <= now && p.at > now - 2 * 3600 * 1000);
  const rest = plan.filter((p) => p.at > now);
  for (const p of due) {
    await self.registration.showNotification(p.title, { body: p.body, tag: 'fitos-' + p.id, icon: 'icons/icon-192.png', data: { route: p.route } });
  }
  await c.put('/__fitos_reminders.json', new Response(JSON.stringify(rest)));
}
self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'fitos-reminders') e.waitUntil(fitosCheckReminders());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const route = (e.notification.data && e.notification.data.route) || '/';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const w of list) {
        w.focus();
        return w.navigate(w.url.split('#')[0] + '#' + route);
      }
      return self.clients.openWindow(self.registration.scope + '#' + route);
    }),
  );
});
