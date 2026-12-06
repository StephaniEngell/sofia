/* global self */
self.addEventListener('push', (event) => {
  const data = event.data?.json() ?? {}
  event.waitUntil(self.registration.showNotification(data.title ?? 'Sofia', {
    body: data.body ?? 'Você tem uma atualização.',
    icon: '/sofia-192.png',
    badge: '/sofia-192.png',
    tag: 'sofia-conversation',
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    const app = clients.find((client) => new URL(client.url).origin === self.location.origin)
    return app ? app.focus() : self.clients.openWindow('/')
  }))
})
