// Shows alerts from Clavis. It keeps nothing and changes no page.
self.addEventListener('push', event => {
  let m = {}
  try {
    m = event.data.json()
  } catch {
    return
  }
  const text = (v, n) => String(v ?? '').slice(0, n)
  event.waitUntil(self.registration.showNotification(text(m.title, 120) || 'Clavis', { body: text(m.body, 300), tag: text(m.tag, 120), icon: '/icon.svg', data: { path: text(m.path, 200) } }))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  // only pages of this site can be opened, whatever the message says
  const path = event.notification.data?.path ?? '/'
  const url = new URL(/^\/((changes|apps)\/[A-Za-z0-9]+|holder(\/(wallets|tests|reports\/\d{1,12}))?|radar(#keys)?)$/.test(path) ? path : '/', self.location.origin)
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(list => {
      const open = list.find(c => new URL(c.url).origin === self.location.origin)
      return open ? open.focus().then(c => c.navigate(url.href)) : self.clients.openWindow(url.href)
    }),
  )
})
