// The phone app. It shows messages from Clavis and says something useful without a network. It keeps no list and no page.
const text = (v, n) => String(v ?? '').slice(0, n)
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('push', event => {
  let m = {}
  try {
    m = event.data.json()
  } catch {
    return
  }
  event.waitUntil(Promise.all([
    self.registration.showNotification(text(m.title, 120) || 'Clavis', { body: text(m.body, 300), tag: text(m.tag, 120), icon: '/app/icon-192.png', badge: '/app/badge.png', data: { path: text(m.path, 200) } }),
    self.navigator.setAppBadge?.().catch(() => {}),
  ]))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  // only screens of this app can be opened, whatever the message says
  const path = event.notification.data?.path ?? ''
  const url = new URL(/^\/(changes|apps)\/[A-Za-z0-9]+$/.test(path) ? `/app${path}` : '/app/home', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(list => {
      const open = list.find(c => new URL(c.url).pathname.startsWith('/app/'))
      return open ? open.focus().then(c => c.navigate(url)) : self.clients.openWindow(url)
    }),
  )
})
const OFFLINE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clavis</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100svh;display:grid;place-content:center;padding:32px;background:light-dark(#ECE4D2,#111511);color:light-dark(#171915,#ECE5D4);font:17px/1.5 system-ui}h1{font:500 34px/1.1 Georgia,serif;margin:0 0 12px}p{margin:0 0 24px;max-width:26em}a{display:inline-block;padding:13px 22px;border-radius:3px;font-weight:600;text-decoration:none;background:light-dark(#171915,#ECE5D4);color:light-dark(#ECE4D2,#111511)}</style><h1>No network</h1><p>Clavis asks Solana which code your apps run, so it needs a connection. Your list is on this phone and stays as it is.</p><p><a href="">Try again</a></p></html>`
self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { headers: { 'content-type': 'text/html; charset=utf-8' } })))
})
