// The site in a real browser, against a local Solana and a local engine: every page, on three screens, and what a visitor does.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { parseTransaction, readChecks } from '../../packages/core/dist/index.js'
import { findChrome, openBrowser, sleep } from '../../scripts/browser.mjs'

const root = new URL('../..', import.meta.url).pathname
const skip = findChrome() ? false : 'no Chromium on this computer, name one with CLAVIS_CHROME'
const dir = mkdtempSync(join(tmpdir(), 'clavis-web-'))
const DIST = '.next-test'
const freePort = () => new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })
let stack, engine, lines, next, site, browser, walletScript, change

const tell = async line => {
  engine.stdin.write(`${line}\n`)
  return JSON.parse((await lines.next()).value)
}
const api = async path => (await fetch(stack.api + path)).json()

before(async () => {
  const port = await freePort()
  site = `http://localhost:${port}`
  engine = spawn(process.execPath, ['--import', 'tsx', 'test/stack-server.ts'], { cwd: join(root, 'engine'), stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, STACK_SITE: site, CLAVIS_QUIET: '1', CLAVIS_REQUESTS_PER_MINUTE: '100000' } })
  lines = createInterface({ input: engine.stdout })[Symbol.asyncIterator]()
  stack = JSON.parse((await lines.next()).value)
  const env = { ...process.env, CLAVIS_NEXT_DIST: DIST, NEXT_PUBLIC_API_URL: stack.api, NEXT_PUBLIC_SITE_URL: site, NEXT_PUBLIC_NODES: `${stack.node},${stack.node}`, CLAVIS_API: stack.api, NEXT_TELEMETRY_DISABLED: '1' }
  await new Promise((done, no) => execFile('npm', ['run', '-s', 'build'], { cwd: join(root, 'web'), env, maxBuffer: 1e8 }, (e, out, err) => (e ? no(new Error(out + err)) : done())))
  next = spawn(process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'start', '-p', String(port)], { cwd: join(root, 'web'), env, stdio: 'ignore' })
  for (let i = 0; i < 100; i++) if (await fetch(site).then(r => r.ok).catch(() => false)) break; else await sleep(150)
  if (skip) return
  const buffer = join(root, 'node_modules/buffer/index.js')
  writeFileSync(join(dir, 'shim.js'), `export { Buffer } from ${JSON.stringify(buffer)}`)
  await build({ entryPoints: [join(root, 'extension/test/wallet.js')], outfile: join(dir, 'wallet.js'), bundle: true, format: 'iife', platform: 'browser', alias: { buffer }, inject: [join(dir, 'shim.js')], define: { __SEED__: JSON.stringify([...createHash('sha256').update('test wallet user').digest()]), global: 'globalThis' }, logLevel: 'error' })
  walletScript = readFileSync(join(dir, 'wallet.js'), 'utf8')
  browser = await openBrowser()
}, { timeout: 300_000 })
after(async () => {
  await browser?.close()
  next?.kill()
  engine?.stdin.end()
  rmSync(dir, { recursive: true, force: true })
  rmSync(join(root, 'web', DIST), { recursive: true, force: true })
})

const PICTURES = process.env.CLAVIS_PICTURES
/** With CLAVIS_PICTURES set to a folder: the same page on a computer and a phone, light and dark. */
const pictures = async (p, name, at = 'body') => {
  if (!PICTURES) return
  mkdirSync(PICTURES, { recursive: true })
  const was = await p.run('document.documentElement.dataset.theme')
  for (const theme of ['light', 'dark'])
    for (const [size, w, h] of [['computer', 1440, 1000], ['phone', 390, 844]]) {
      await p.size(w, h)
      await p.run(`document.documentElement.dataset.theme = '${theme}'; document.querySelector(${JSON.stringify(at)}).scrollIntoView({ behavior: 'instant' }); scrollBy({ top: -40, behavior: 'instant' })`)
      await sleep(900)
      await p.picture(join(PICTURES, `${name}-${size}-${theme}.png`))
    }
  await p.run(`document.documentElement.dataset.theme = ${JSON.stringify(was)}`)
  await p.size(1440, 900)
}

const docs = readdirSync(join(root, 'docs/guide')).filter(f => f.endsWith('.md') && f !== 'index.md').map(f => `/docs/${f.slice(0, -3)}`)
const pages = () => ['/', '/my-apps', '/check', '/teams', '/alerts', '/feed', '/early', '/apps', `/apps/${stack.app}`, '/built-on', '/wallet', '/radar', '/votes', '/wall', '/holder', '/holder/wallets', '/holder/tests', '/extension', '/phone', '/agents', '/docs', ...docs, '/roadmap', '/token', '/status', '/risk', '/terms', '/privacy']
const withWallet = async (path, clean = true) => {
  const p = await browser.page()
  if (clean) {
    await p.go(`${site}/robots.txt`)
    await p.run('localStorage.clear()')
  }
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: walletScript })
  await p.size(1440, 900)
  const go = p.go
  p.go = async url => {
    await go(url)
    // a slow computer shows a button before it works, so wait for each of them, and then for the wallets to be found
    await p.until(`[...document.querySelectorAll('header a, main button, main input, main textarea')].every(e => Object.keys(e).some(k => k.startsWith('__react')))`)
    await p.run('new Promise(r => requestIdleCallback(() => requestIdleCallback(r)))')
  }
  await p.go(site + path)
  return p
}

test('every page answers, with its own title, a strict policy and plain words', async () => {
  const titles = new Set()
  for (const path of pages()) {
    const r = await fetch(site + path)
    assert.equal(r.status, 200, path)
    const html = await r.text()
    titles.add(/<title>([^<]+)</.exec(html)?.[1])
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1, `${path} needs one h1`)
    const policy = r.headers.get('content-security-policy')
    assert.match(policy, /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/)
    assert.match(policy, /frame-ancestors 'none'/)
    assert.equal(r.headers.get('x-powered-by'), null)
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
    assert.doesNotMatch(text, /[\u2013\u2014]|&mdash;|&ndash;/, `${path} holds a dash`)
    assert.doesNotMatch(text, /\p{Extended_Pictographic}/u, `${path} holds an emoji`)
    assert.doesNotMatch(text, /undefined|\bNaN\b|\[object/, path)
  }
  assert.equal(titles.size, pages().length, 'two pages share a title')
})

test('the roadmap is in the header, and every step on it has four parts', async () => {
  const html = await (await fetch(`${site}/roadmap`)).text()
  assert.match(/<header[\s\S]*?<\/header>/.exec(html)[0], /href="\/roadmap"/)
  const steps = html.split('<li id="').slice(1)
  assert.equal(steps.length, 10)
  for (const s of steps) assert.equal((s.split('</ul>')[0].match(/<h3>/g) ?? []).length, 4, s.slice(0, 30))
})

test('addresses that do not exist say so', async () => {
  for (const path of ['/nope', '/docs/nope', '/apps/nope', '/changes/99999999', '/changes/x', `/teams/${'0'.repeat(64)}x`]) assert.equal((await fetch(site + path)).status, 404, path)
})

test('the files around the pages are there', async () => {
  const map = await (await fetch(`${site}/sitemap.xml`)).text()
  for (const path of ['/feed', '/docs/sdk', '/my-apps']) assert.ok(map.includes(`${site}${path}`), path)
  assert.match(await (await fetch(`${site}/robots.txt`)).text(), /Sitemap/)
  const card = await fetch(`${site}/opengraph-image`)
  assert.equal(card.headers.get('content-type'), 'image/png')
  assert.ok((await card.arrayBuffer()).byteLength > 10_000)
  for (const f of ['/photos/hero-day-1920.webp', '/fonts/Newsreader-normal.woff2', '/icon.svg', '/sw.js']) assert.equal((await fetch(site + f)).status, 200, f)
})

for (const [name, width, height] of [['a computer', 1440, 900], ['a tablet', 820, 1180], ['a phone', 390, 844]])
  test(`no page is wider than ${name} or reports an error`, { skip, timeout: 240_000 }, async () => {
    const p = await browser.page()
    if (width === 390) await p.phone()
    else await p.size(width, height)
    for (const path of pages()) {
      p.problems.length = 0
      await p.go(site + path)
      await sleep(350)
      assert.equal(await p.run('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, path)
      assert.deepEqual(p.problems, [], path)
      assert.equal(await p.run(`[...document.images].filter(i => i.complete && !i.naturalWidth).length`), 0, `${path} has a broken picture`)
    }
    await p.close()
  })

test('light and dark are kept, without a flash', { skip }, async () => {
  const p = await browser.page()
  await p.size(1440, 900)
  await p.go(site)
  const was = await p.run('document.documentElement.dataset.theme')
  await p.until(`(() => { const b = document.querySelector('header button[aria-label*="theme" i], header .theme'); b?.click(); return !!b })()`)
  await p.until(`document.documentElement.dataset.theme !== ${JSON.stringify(was)}`)
  const now = await p.run('document.documentElement.dataset.theme')
  await p.go(`${site}/feed`)
  assert.equal(await p.run('document.documentElement.dataset.theme'), now)
  await p.run('localStorage.clear()')
  await p.close()
})

test('on a phone without a wallet, connecting opens the same page inside Phantom', { skip }, async () => {
  const p = await browser.page()
  await p.phone()
  await p.go(`${site}/my-apps?from=phone`)
  await p.run('localStorage.clear()')
  let asked
  browser.onEvent(d => { if (d.sessionId === p.sessionId && d.method === 'Page.frameRequestedNavigation') asked = d.params.url })
  await p.click('Connect wallet')
  for (let i = 0; i < 40 && !asked; i++) await sleep(100)
  assert.equal(asked, `https://phantom.app/ul/browse/${encodeURIComponent(`${site}/my-apps?from=phone`)}?ref=${encodeURIComponent(site)}`)
  await p.close()
})

test('a visitor connects, sees the apps they used, and approves one', { skip }, async () => {
  const p = await withWallet('/my-apps')
  await p.click('Connect wallet')
  await p.until(`document.body.innerText.includes(${JSON.stringify(stack.app.slice(0, 4))})`)
  await p.click('Approve')
  await p.until(`JSON.parse(localStorage.getItem('clavis-approvals') ?? '{"apps":[]}').apps.length === 1`)
  const a = JSON.parse(await p.run(`localStorage.getItem('clavis-approvals')`)).apps[0]
  assert.equal(a.program, stack.app)
  assert.equal(a.slot, (await api(`/v1/apps/${stack.app}`)).slot)
  await p.close()
})

test('a pasted transaction comes back with the lock', { skip }, async () => {
  const p = await withWallet('/check', false)
  await p.type('textarea', stack.transaction)
  await p.click('Check and lock')
  const locked = await p.until(`[...document.querySelectorAll('pre,textarea,code')].map(e => e.value ?? e.textContent).find(t => /^[A-Za-z0-9+/=]{200,}$/.test(t.trim()) && t.trim() !== ${JSON.stringify(stack.transaction)})`)
  const checks = readChecks(parseTransaction(new Uint8Array(Buffer.from(locked.trim(), 'base64'))))
  assert.equal(checks.length, 1)
  assert.equal((await tell(`run ${locked.trim()}`)).ok, true)
  await p.type('textarea', stack.both)
  await p.click('Check and lock')
  await p.until(`/not approved/i.test(document.body.innerText)`)
  await p.close()
})

test('a list for a team is made, signed and followed', { skip }, async () => {
  const p = await withWallet('/teams', false)
  // connecting before anything is typed only connects, the form is not sent
  await p.run(`localStorage.removeItem('clavis-wallet')`)
  await p.go(`${site}/teams`)
  await p.click('Connect wallet')
  await p.until(`[...document.querySelectorAll('form button')].some(b => /sign and make it/i.test(b.textContent))`)
  assert.equal(await p.run(`document.querySelectorAll('form [role=alert]').length`), 0)
  await p.type('input', 'Treasury desk')
  await p.until(`(() => { const b = [...document.querySelectorAll('main button, section button')].find(x => /connect wallet/i.test(x.textContent)); if (b) b.click(); return !b || true })()`)
  await p.until(`[...document.querySelectorAll('button')].some(b => /sign/i.test(b.textContent) && !b.disabled)`)
  await p.run(`[...document.querySelectorAll('button')].find(b => /sign/i.test(b.textContent) && !b.disabled).click()`)
  await p.until(`/^\\/teams\\/[0-9a-f]{64}$/.test(location.pathname)`)
  await p.until(`document.body.innerText.includes('Treasury desk')`)
  const id = (await p.run('location.pathname')).slice(7)
  const { revisions } = await api(`/v1/teams/${id}`)
  assert.equal(revisions.length, 1)
  assert.equal(revisions[0].body.members[0], stack.user)
  assert.equal(revisions[0].body.approvals[0].program, stack.app)
  await p.close()
})

test('new code shuts the gate, the page explains it, and approving opens it again', { skip }, async () => {
  const live = await withWallet('/feed', false)
  // nobody else uses this app, so the feed leaves it out until it is asked for
  await live.run(`[...document.querySelectorAll('label')].find(l => /nobody was seen using/.test(l.textContent)).querySelector('input').click()`)
  await live.until(`!!document.querySelector('.live.live')`)
  await sleep(700)
  await tell('swap')
  await live.until(`!!document.querySelector(".erow.fresh")`)
  await live.close()
  change = (await api(`/v1/feed?apps=${stack.app}&kinds=change`)).events[0]
  const p = await withWallet('/my-apps', false)
  await p.until(`/The code changed since you approved it/.test(document.body.innerText)`)
  await p.go(`${site}/changes/${change.id}`)
  await p.until(`/Your locked transactions stop/.test(document.body.innerText)`)
  assert.match(await p.text(), /plain english[\s\S]*the evidence/i)
  await p.click('Approve new version')
  await p.until(`/The code is the one you approved/.test(document.body.innerText)`)
  const a = JSON.parse(await p.run(`localStorage.getItem('clavis-approvals')`)).apps[0]
  assert.equal(a.slot, change.slot)
  await p.go(`${site}/apps/${stack.app}/compare?from=${change.fromSlot ?? ''}&to=${change.slot}`)
  await p.until(`/side by side/i.test(document.body.innerText)`)
  await p.close()
})

test('settings are shown and approved, a changed one shuts the gate, and the page shows before and after', { skip }, async () => {
  await tell('settings {}')
  const p = await withWallet(`/apps/${stack.app}`, false)
  await p.until(`/not locked/.test(document.querySelector('.plq').innerText)`)
  assert.match(await p.run(`document.querySelector('#settings').innerText`), /fees and limits[\s\S]*trade fee[\s\S]*0\.3%[\s\S]*admin keys[\s\S]*price sources[\s\S]*price feed/i)
  await p.click('Only this version')
  await p.run(`[...document.querySelectorAll('.rules label')].find(l => /settings change/.test(l.textContent)).querySelector('input').click()`)
  await p.click('Save')
  await p.until(`/6 values locked/.test(document.querySelector('.plq').innerText)`)
  await pictures(p, 'app', '#settings')
  assert.equal(JSON.parse(await p.run(`localStorage.getItem('clavis-approvals')`)).apps[0].settings.accounts.length, 1)
  await tell('settings {"fee":500}')
  const e = (await api(`/v1/feed?apps=${stack.app}&kinds=settings`)).events[0]
  await p.go(`${site}/changes/${e.id}`)
  await p.until(`/1 changed/.test(document.querySelector('.plq').innerText)`)
  assert.match(await p.text(), /before and after[\s\S]*trade fee[\s\S]*0\.3%[\s\S]*5%/i)
  await pictures(p, 'change')
  await p.click('Approve new settings')
  await p.until(`/6 values locked/.test(document.querySelector('.plq').innerText) && /The code and the settings are the ones you approved/.test(document.body.innerText)`)
  await p.go(`${site}/feed`)
  await p.run(`[...document.querySelectorAll('label')].find(l => /nobody was seen using/.test(l.textContent)).querySelector('input').click()`)
  await p.run(`[...document.querySelectorAll('[role=tab]')].find(b => b.textContent === 'Settings').click()`)
  await p.until(`/settings changed[\\s\\S]*trade fee went from 0.3% to 5%/i.test(document.querySelector('.erows')?.innerText ?? '')`)
  await pictures(p, 'feed', '.panel')
  await p.close()
})

// ---- the phone app ----

const PHONE = ['home', 'news', 'swap', 'settings', 'link', 'wallet']
/** A page on another device: a storage of its own, and the size of a phone. `script` runs before the page does. */
const phonePage = async (path, script) => {
  const p = await browser.page('about:blank', true)
  await p.phone(375, 812)
  if (script) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: script })
  await p.go(`${site}/app/${path}`)
  return p
}
const listOf = p => p.run(`JSON.parse(localStorage.getItem('clavis-approvals') ?? '{"apps":[]}').apps.map(a => [a.program, a.slot])`)

test('the phone app has its own frame, a manifest, a worker, and fits every phone', { skip }, async () => {
  const to = async agent => new URL((await fetch(`${site}/app`, { redirect: 'manual', headers: { 'user-agent': agent } })).headers.get('location'), site).pathname
  assert.equal(await to('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148 Safari/604.1'), '/app/home')
  assert.equal(await to('Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/140 Mobile Safari/537.36'), '/app/home')
  assert.equal(await to('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15'), '/phone')
  const manifest = await (await fetch(`${site}/app/manifest.webmanifest`)).json()
  assert.equal(manifest.start_url, '/app/home')
  assert.equal(manifest.scope, '/app/')
  for (const i of manifest.icons) assert.equal((await fetch(site + i.src)).headers.get('content-type'), 'image/png', i.src)
  assert.match((await fetch(`${site}/app/home`)).headers.get('permissions-policy'), /camera=\(self\)/)
  assert.match((await fetch(`${site}/apps`)).headers.get('permissions-policy'), /camera=\(\)/)
  const p = await phonePage('home')
  for (const path of [...PHONE, `apps/${stack.app}`])
    for (const width of [320, 375, 430]) {
      p.problems.length = 0
      await p.phone(width, 800)
      await p.go(`${site}/app/${path}`)
      await p.until(`!!document.querySelector('.pbar')`)
      await sleep(150)
      assert.ok((await p.run('document.documentElement.scrollWidth')) <= width, `/app/${path} is wider than ${width}`)
      assert.equal(await p.run(`document.querySelectorAll('footer, header.top').length`), 0)
      assert.deepEqual(p.problems, [], path)
    }
  // the rules open over everything, and the button at their end can be pressed
  await p.phone(375, 640)
  await p.go(`${site}/app/apps/${stack.app}`)
  await p.click('Rules')
  await p.until(`!!document.querySelector('.over .rules')`)
  await sleep(400)
  for (const y of [0, 9999]) {
    await p.run(`document.querySelector('.over .box').scrollTop = ${y}`)
    assert.ok(await p.run(`(() => { const e = document.querySelector('.over .cta .btn'), r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e && r.bottom <= innerHeight })()`), 'the button of the rules is covered')
  }
  assert.ok(await p.run(`document.querySelector('.over .box').scrollTop`) > 50, 'the rules must scroll')
  await p.click('Cancel')
  await p.until(`!document.querySelector('.over')`)
  assert.equal(await p.until(`navigator.serviceWorker.getRegistration('/app/home').then(r => r?.scope)`), `${site}/app/`)
  await p.close()
})

test('one list on a computer and a phone: scanned once, changed on both, ended for both', { skip, timeout: 90_000 }, async () => {
  const sent = []
  browser.onEvent(d => d.method === 'Network.requestWillBeSent' && d.params.request.method === 'PUT' && sent.push(d.params.request.postData ?? ''))
  const pc = await withWallet(`/apps/${stack.app}`)
  await pc.send('Network.enable')
  await pc.click('Approve')
  await pc.until(`JSON.parse(localStorage.getItem('clavis-approvals') ?? '{"apps":[]}').apps.length === 1`)
  await pc.go(`${site}/my-apps`)
  await pc.click('Show the code')
  await pc.until(`!!document.querySelector('.share .qr')`)
  const code = JSON.parse(await pc.run(`localStorage.getItem('clavis-sync')`)).code
  await pictures(pc, 'share', '#phone')

  // the picture on the screen really holds the code
  const { default: read } = await import('jsqr')
  const shot = await pc.run(`(async () => { const s = document.querySelector('.share .qr'); const i = new Image(); i.src = 'data:image/svg+xml;base64,' + btoa(new XMLSerializer().serializeToString(s).replace('<svg ', '<svg width="600" height="600" ')); await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 600; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [...g.getImageData(0, 0, 600, 600).data].filter((_, k) => k % 4 === 0) })()`)
  const rgba = new Uint8ClampedArray(shot.length * 4)
  shot.forEach((v, i) => rgba.set([v, v, v, 255], i * 4))
  assert.equal((read.default ?? read)(rgba, 600, 600).data, `${site}/app/link#${code}`)

  // an iPhone in Safari is sent to the home screen first, and can stay in the browser
  const phone = await phonePage(`link#${code}`)
  await phone.click('Use it in this browser instead')
  assert.equal(await phone.run('location.hash'), '', 'the code must not stay in the address')
  await phone.click('Share the list')
  await phone.until(`location.pathname === '/app/home' && /every gate is open/i.test(document.body.innerText)`)
  assert.deepEqual(await listOf(phone), await listOf(pc))

  // approved on the phone, there on the computer
  await phone.go(`${site}/app/apps/${stack.second}`)
  await phone.click('Approve')
  await pc.until(`(dispatchEvent(new Event('focus')), JSON.parse(localStorage.getItem('clavis-approvals')).apps.length === 2)`)
  // taken off on the computer, gone from the phone
  await pc.run(`[...document.querySelectorAll('.lrow')].find(r => r.textContent.includes(${JSON.stringify(stack.second.slice(0, 4))})).querySelector('.quiet-l').click()`)
  await phone.until(`(dispatchEvent(new Event('focus')), JSON.parse(localStorage.getItem('clavis-approvals')).apps.length === 1)`)

  // what went out holds no app
  assert.ok(sent.length > 0, 'nothing was sent')
  for (const body of sent) assert.ok(!body.includes(stack.app) && !body.includes(code), 'the list or its code went out in the open')

  await pc.click('Stop sharing')
  await pc.click('On all of them')
  await pc.until(`localStorage.getItem('clavis-sync') === null`)
  await phone.until(`(dispatchEvent(new Event('focus')), localStorage.getItem('clavis-sync') === null)`)
  assert.equal((await listOf(phone)).length, 1, 'the list itself stays')
  const late = await phonePage(`link#${code}`)
  await late.click('Use it in this browser instead')
  await late.click('Share the list')
  await late.until(`/Sharing was ended|There is no shared list/.test(document.body.innerText)`)
  await Promise.all([pc, phone, late].map(p => p.close()))
})

test('on the phone: new code shuts the gate, it is explained, kept shut or approved', { skip, timeout: 90_000 }, async () => {
  await tell('swap back')
  await tell('settings {"fee":30}')
  const p = await phonePage(`apps/${stack.app}`)
  await p.click('Approve')
  await p.until(`/The code( and the settings)? (is|are) the ones? you approved/.test(document.body.innerText)`)
  await tell('swap')
  await tell('settings {"fee":500}')
  const e = (await api(`/v1/feed?apps=${stack.app}&kinds=change`)).events[0]
  // this is where a message leads
  await p.go(`${site}/app/changes/${e.id}`)
  await p.until(`document.querySelector('.pdoor .bar.on')?.textContent === 'Code changed' && !!document.querySelector('.expl')`)
  assert.match(await p.text(), /Your transactions with it stop/)
  assert.match(await p.text(), /trade fee[\s\S]*0\.3%[\s\S]*5%/i)
  const at = await p.run(`JSON.parse(JSON.stringify([...document.querySelectorAll('.pact button')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect())))`)
  assert.equal(at.length, 2)
  assert.ok(at.every(b => b.top > 0 && b.bottom <= 812 - 60), 'both buttons are on the screen without scrolling')
  await p.click('Keep it shut')
  await p.until(`/It stays shut/.test(document.body.innerText)`)
  await p.go(`${site}/app/home`)
  await p.until(`/one gate is shut/i.test(document.body.innerText)`)
  await p.click(await p.run(`document.querySelector('.plist .shut a').textContent.trim()`))
  await p.click('Approve new version')
  await p.until(`document.querySelector('.pdoor').dataset.open === '1'`)
  assert.equal((await listOf(p))[0][1], (await api(`/v1/apps/${stack.app}`)).slot)
  await p.close()
})

/** Stands in for Jupiter and for the confirmation of a node. `at` is what the route is built from. */
const outside = transaction => `(() => {
  const real = fetch
  const say = o => Promise.resolve(new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } }))
  window.fetch = (u, i) => {
    const url = String(u?.url ?? u)
    if (url.startsWith('https://lite-api.jup.ag/')) {
      const q = new URL(url)
      ;(window.asked ??= []).push(q.pathname + q.search)
      if (q.pathname.endsWith('program-id-to-label')) return say({ ${JSON.stringify(stack.app)}: 'Test pool' })
      if (q.pathname.endsWith('quote')) { const a = q.searchParams; return say({ inputMint: a.get('inputMint'), outputMint: a.get('outputMint'), inAmount: a.get('amount'), outAmount: '61000000', otherAmountThreshold: String(61000000 - 61000000 * a.get('slippageBps') / 10000), slippageBps: Number(a.get('slippageBps')), priceImpactPct: '0', routePlan: [] }) }
      if (q.pathname.endsWith('swap')) return say({ swapTransaction: ${JSON.stringify(transaction)} })
      return say([])
    }
    if (String(i?.body).includes('getSignatureStatuses')) return say({ jsonrpc: '2.0', id: 1, result: { value: [{ err: null, confirmationStatus: 'confirmed' }] } })
    return real(u, i)
  }
})()`

test('a swap on the phone goes only through approved apps, and the wallet signs it with the lock inside', { skip, timeout: 90_000 }, async () => {
  const p = await phonePage('home', outside(stack.transaction))
  await p.run(`localStorage.setItem('clavis-address', ${JSON.stringify(stack.user)})`)
  await p.go(`${site}/app/swap`)
  await p.until(`Object.keys(document.querySelector('#pa')).some(k => k.startsWith('__react'))`)
  await p.type('#pa', '0.5')
  await p.until(`/approve the way first/i.test(document.body.innerText)`)
  assert.equal(await p.run(`document.querySelectorAll('.popen a').length`), 0, 'no wallet before everything on the way is approved')
  await p.click('Approve')
  await p.until(`/every gate on the way is open/i.test(document.body.innerText)`)
  assert.match(await p.run('window.asked.filter(u => u.includes("quote")).at(-1)'), /dexes=Test\+pool|dexes=Test%20pool/, 'the route is asked for approved apps alone')
  const href = await p.until(`document.querySelector('.popen a[href]')?.href`)
  assert.match(href, /^https:\/\/phantom\.app\/ul\/browse\//)
  const inside = decodeURIComponent(href.split('/browse/')[1].split('?ref=')[0])
  assert.ok(inside.startsWith(`${site}/app/wallet#`))

  // the browser inside the wallet knows nothing but this address
  const w = await phonePage('home', `${outside(stack.transaction)};${walletScript}`)
  await w.go(inside)
  await w.until(`/Swap 0.5 SOL/.test(document.body.innerText)`)
  await w.click('Connect wallet')
  await w.click('Sign with the lock on')
  await w.until(`/Done, with the lock on/.test(document.body.innerText)`)
  const signed = await w.run('window.__wallet.signed[0]')
  const slot = (await api(`/v1/apps/${stack.app}`)).slot
  assert.deepEqual(readChecks(parseTransaction(new Uint8Array(Buffer.from(signed, 'base64')))).filter(c => c.check.kind === 'programData').map(c => c.check.slot), [slot])
  assert.equal((await tell(`run ${signed}`)).ok, true)

  // the same address after the app got new code: nothing reaches the wallet
  await tell('swap')
  const late = await phonePage('home', `${outside(stack.transaction)};${walletScript}`)
  await late.go(inside)
  await late.click('Connect wallet')
  await late.until(`/It cannot be signed like this/.test(document.body.innerText)`)
  assert.equal(await late.run('window.__wallet.got.length'), 0)
  assert.equal((await tell(`run ${signed}`)).ok, false, 'the one signed before has to fail now')
  // an address somebody made up opens nothing
  await late.go(`${site}/app/home`)
  await late.go(`${site}/app/wallet#AAAA`)
  await late.until(`/Nothing to sign here/.test(document.body.innerText)`)
  await Promise.all([p, w, late].map(x => x.close()))
})

test('search finds an app by its address and answers a miss', { skip }, async () => {
  const p = await withWallet('/apps', false)
  await p.type('.find input', stack.second)
  await p.until(`[...document.querySelectorAll('.find a, .find button, .find li')].some(e => e.textContent.includes(${JSON.stringify(stack.second.slice(0, 4))}))`)
  await p.close()
})

test('alerts name what they are for, and a wrong address is explained', { skip }, async () => {
  const p = await withWallet('/alerts', false)
  await p.until(`/For your 1 approved app/.test(document.body.innerText)`)
  await p.type('input[aria-label="Address of your webhook"]', 'https://127.0.0.1/hook')
  await p.click('Add')
  await p.until(`document.querySelector('.err')?.textContent.length > 10`)
  await p.close()
})

test('the wallet check reads any address, and asks for no wallet', { skip }, async () => {
  const p = await browser.page()
  await p.size(1440, 900)
  await p.go(`${site}/wallet#${stack.user}`)
  await p.until(`[...document.querySelectorAll('.wrow')].some(r => r.textContent.includes(${JSON.stringify(stack.app.slice(0, 4))}))`)
  await p.close()
})

test('a holder signs in, uses the level, and removes everything again', { skip, timeout: 120_000 }, async () => {
  const p = await withWallet('/holder')
  const says = text => p.until(`${text}.test(document.body.innerText)`)
  const main = text => p.until(`(() => { const b = [...document.querySelectorAll('main button')].find(x => ${text}.test(x.textContent) && !x.disabled); b?.click(); return !!b })()`).catch(async e => { throw new Error(`${e.message}\n${(await p.text()).slice(0, 900)}`) })
  const level = async () => (await p.run(`fetch(${JSON.stringify(stack.api)} + '/v1/holder', { headers: { 'x-clavis-holder': JSON.parse(localStorage.getItem('clavis-holder')).pass } }).then(r => r.json())`))
  await main('/connect wallet/i')
  await main('/sign in as a holder/i')
  // a wallet without tokens reads why, and gets no pass
  await p.until(`/250,000/.test(document.querySelector('.signin .err')?.textContent)`)
  assert.equal(await p.run(`localStorage.getItem('clavis-holder')`), null)
  await tell('hold 10000000')
  await main('/sign in as a holder/i')
  await says('/Keystone[\\s\\S]*10,000,000/')
  assert.equal((await level()).level, 'keystone')
  await main('/make my card/i')
  await p.until(`document.querySelector('.hcard img')?.naturalWidth === 1200`)
  await p.type('input[aria-label="Your name on the wall and on your card"]', 'Blue Heron')
  await main('/save the name/i')
  const home = await p.until(`fetch(${JSON.stringify(stack.api)} + '/v1/holder', { headers: { 'x-clavis-holder': JSON.parse(localStorage.getItem('clavis-holder')).pass } }).then(r => r.json()).then(h => h.name === 'Blue Heron' && h.card && h)`)
  const card = await (await fetch(`${site}/card/${home.card.id}`)).text()
  assert.ok(card.includes('Blue Heron'), 'the card has no name')
  assert.ok(!card.includes(stack.user), 'the card shows the wallet')
  assert.ok(new RegExp(`og:image" content="[^"]*/card/${home.card.id}/opengraph-image`).test(card), 'the card has no picture')
  // the wall is kept for a short while
  let wall = ''
  for (let i = 0; i < 70 && !wall.includes('Blue Heron'); i++) wall = await fetch(`${site}/wall`).then(r => r.text(), () => ''), await sleep(1000)
  assert.ok(wall.includes('Blue Heron'), 'the name is not on the wall')
  for (const [path, text] of [['/holder/wallets', '/watch/i'], ['/holder/tests', '/Before it goes live/'], ['/radar', '/known teams/'], ['/votes', '/Your vote/']]) {
    p.problems.length = 0
    await p.go(site + path)
    await says(text)
    assert.deepEqual(p.problems, [], path)
  }
  const pass = JSON.parse(await p.run(`localStorage.getItem('clavis-holder')`)).pass
  await p.go(`${site}/holder`)
  await main('/remove everything/i')
  await main('/yes, remove it all/i')
  await p.until(`localStorage.getItem('clavis-holder') === null`)
  assert.equal((await fetch(`${stack.api}/v1/holder`, { headers: { 'x-clavis-holder': pass } })).status, 401)
  let gone = 200
  for (let i = 0; i < 45 && gone !== 404; i++) gone = (await fetch(`${site}/card/${home.card.id}`)).status, await sleep(1000)
  assert.equal(gone, 404)
  await p.close()
})

test('without the engine the pages still open and say so', async () => {
  engine.stdin.end()
  await sleep(1500)
  for (const path of ['/', '/feed', '/apps', '/status', '/token', '/holder', '/wallet', '/radar', '/votes', '/wall', '/docs/sdk', '/my-apps']) assert.equal((await fetch(site + path)).status, 200, path)
})
