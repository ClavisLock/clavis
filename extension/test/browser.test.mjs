// The extension in a real browser, next to a wallet that behaves like Phantom, on a site, with a local Solana and a local engine.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58encode, makeApproval, newTeam, nextRevision, parseTransaction, readChecks, serializeTransaction, SyncKey, teamId, teamMessage, writeLockFile } from '../../packages/core/dist/index.js'
import { findChrome, openBrowser, sleep } from '../../scripts/browser.mjs'

const root = new URL('../..', import.meta.url).pathname
const skip = findChrome() ? false : 'no Chromium on this computer, name one with CLAVIS_CHROME'
const dir = mkdtempSync(join(tmpdir(), 'clavis-extension-'))
const PICTURES = process.env.CLAVIS_PICTURES
const bytes = t => new Uint8Array(Buffer.from(t, 'base64'))
const b64 = b => Buffer.from(b).toString('base64')
let stack, child, lines, browser, server, siteUrl, page

const tell = async line => {
  child.stdin.write(`${line}\n`)
  return JSON.parse((await lines.next()).value)
}
/** The version checks inside a transaction, as deploy slots. */
const locks = t => readChecks(parseTransaction(bytes(t))).filter(c => c.check.kind === 'programData').map(c => c.check.slot)
const slotOf = async program => (await (await fetch(`${stack.api}/v1/apps/${program}`)).json()).slot
const start = (name, ...args) => page.run(`start(${[name, ...args].map(a => JSON.stringify(a)).join(',')})`)
const outcome = () => page.until('window.outcome')
const wallet = f => page.run(`window.__wallet.${f}`)
const seen = new Set()
/** The next window of the extension. The one before may still be closing. */
const ask = async () => {
  const w = await browser.find(t => /\/window\.html/.test(t.url) && !seen.has(t.targetId))
  seen.add(w.targetId)
  await w.until(`document.querySelector('h1')`)
  return w
}
const noWindow = async () => assert.equal((await browser.targets()).filter(t => /\/window\.html/.test(t.url)).length, 0, 'no window of the extension should be open')
/** Runs code inside the extension's own pages, where its storage is. */
const inside = async code => {
  const id = (await browser.targets()).find(t => t.type === 'service_worker' && t.url.endsWith('/worker.js')).url.split('/')[2]
  const p = await browser.page(`chrome-extension://${id}/options.html`)
  const r = await p.run(code)
  await p.close()
  return r
}
const fresh = async () => {
  await inside('chrome.storage.local.clear()')
  await page.go(siteUrl)
  await page.until('window.phantom?.solana && window.site')
}

before(async () => {
  if (skip) return
  child = spawn(process.execPath, ['--import', 'tsx', 'test/stack-server.ts'], { cwd: join(root, 'engine'), stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, CLAVIS_QUIET: '1' } })
  lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  stack = JSON.parse((await lines.next()).value)
  const seed = [...createHash('sha256').update('test wallet user').digest()]
  const bundle = (entry, out) => build({ entryPoints: [join(root, 'extension/test', entry)], outfile: join(dir, out), bundle: true, format: 'iife', platform: 'browser', define: { __SEED__: JSON.stringify(seed), global: 'globalThis' }, alias: { buffer: join(root, 'node_modules/buffer/index.js') }, inject: [join(dir, 'shim.js')], logLevel: 'error' })
  writeFileSync(join(dir, 'shim.js'), `export { Buffer } from ${JSON.stringify(join(root, 'node_modules/buffer/index.js'))}`)
  mkdirSync(join(dir, 'wallet'))
  await bundle('wallet.js', 'wallet/inpage.js')
  await bundle('site.js', 'site.js')
  writeFileSync(join(dir, 'wallet/manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Test wallet', version: '1', content_scripts: [{ matches: ['http://*/*'], js: ['inpage.js'], run_at: 'document_start', all_frames: true, world: 'MAIN' }] }))
  const script = await import('node:fs').then(f => f.readFileSync(join(dir, 'site.js')))
  server = createServer((q, r) => (q.url === '/site.js' ? r.writeHead(200, { 'content-type': 'text/javascript' }).end(script) : r.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Site</title><h1>A site</h1><script src="/site.js"></script>')))
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  siteUrl = `http://127.0.0.1:${server.address().port}/`
  await new Promise((done, no) => spawn(process.execPath, ['scripts/build.mjs'], { cwd: join(root, 'extension'), stdio: 'inherit', env: { ...process.env, CLAVIS_EXTENSION_DIST: join(dir, 'ours'), CLAVIS_API_URL: stack.api, CLAVIS_SITE_URL: siteUrl, CLAVIS_NODES: `${stack.node},${stack.node}` } }).on('exit', c => (c ? no(new Error('build failed')) : done())))
  // the wallet is loaded first, so its script runs before ours
  browser = await openBrowser(['--host-resolver-rules=MAP plain.test 127.0.0.1', `--load-extension=${join(dir, 'wallet')},${join(dir, 'ours')}`, `--disable-extensions-except=${join(dir, 'wallet')},${join(dir, 'ours')}`])
  for (let i = 0; i < 100 && !(await browser.targets()).some(t => t.type === 'service_worker'); i++) await sleep(100)
  page = await browser.page(siteUrl)
  await page.until('window.phantom?.solana && window.site')
})
after(async () => {
  await browser?.close()
  server?.close()
  child?.stdin.end()
  rmSync(dir, { recursive: true, force: true })
})

const picture = async (w, name) => {
  if (!PICTURES) return
  mkdirSync(PICTURES, { recursive: true })
  // as large as Chrome really shows them
  await (name === 'popup' ? w.size(360, 216, 3) : name === 'settings' ? w.size(1440, 900, 2) : w.size(420, 652, 3))
  await sleep(700)
  await w.picture(join(PICTURES, `${name}.png`))
}

test('an app that is not approved opens a window, and approving it locks the transaction', { skip }, async () => {
  await fresh()
  await start('one', 'v0', stack.transaction)
  const w = await ask()
  assert.match(await w.text(), /first time[\s\S]*is not approved yet/i)
  assert.match(await w.text(), new RegExp(stack.app.slice(0, 4)))
  assert.equal((await wallet('got')).length, 0, 'the wallet must not see anything before the person decided')
  await w.until(`document.querySelector('.holder.wallet')`)
  await picture(w, 'first-time')
  await w.click('Approve')
  const r = await outcome()
  assert.equal(r.ok, true)
  assert.equal(r.value.class, 'VersionedTransaction')
  assert.deepEqual(locks(r.value.signed), [await slotOf(stack.app)])
  assert.equal((await tell(`run ${r.value.signed}`)).ok, true)
})

test('an approved app goes through without a window, in every form a site can use', { skip }, async () => {
  const slot = await slotOf(stack.app)
  const legacy = b64(serializeTransaction({ ...parseTransaction(bytes(stack.transaction)), version: 'legacy' }))
  for (const [name, ...args] of [['one', 'v0', stack.transaction], ['one', 'legacy', legacy], ['standard', stack.transaction]]) {
    await start(name, ...args)
    const r = await outcome()
    assert.equal(r.ok, true, r.message)
    assert.deepEqual(locks(r.value.signed), [slot], name)
  }
  await start('send', 'v0', stack.transaction)
  assert.equal((await outcome()).value.signature, 'sent')
  assert.deepEqual(locks((await wallet('got')).at(-1)), [slot])
  await start('all', 'legacy', [legacy, legacy])
  const many = await outcome()
  assert.deepEqual(many.value.map(v => [v.class, ...locks(v.signed)]), [['Transaction', slot], ['Transaction', slot]])
  // plain data, base58 text of the message, as older sites send it
  const text = base58encode(bytes(stack.transaction).slice(65))
  await start('request', 'signTransaction', text)
  assert.deepEqual(locks((await outcome()).value.signed), [slot])
  await start('request', 'signAllTransactions', [text, text])
  assert.deepEqual((await outcome()).value.map(v => locks(v.signed)[0]), [slot, slot])
  await noWindow()
})

test('the site finds the wallet once, with the same fields', { skip }, async () => {
  const list = await page.run('window.site.wallets()')
  assert.deepEqual(list.map(w => w.name), ['Phantom'])
  assert.deepEqual(list[0].features, ['standard:connect', 'standard:events', 'solana:signTransaction', 'solana:signMessage', 'solana:signAndSendTransaction'])
  assert.deepEqual(list[0].chains, ['solana:mainnet', 'solana:devnet'])
})

test('instructions that the wallet adds by itself sit next to the lock', { skip }, async () => {
  await page.run('window.__wallet.addsOwn = true')
  await start('one', 'v0', stack.transaction)
  const r = await outcome()
  await page.run('window.__wallet.addsOwn = false')
  const tx = parseTransaction(bytes(r.value.signed))
  assert.equal(tx.instructions.length, 4, 'compute limit, the app, our lock, their check')
  assert.deepEqual(locks(r.value.signed), [await slotOf(stack.app)])
  assert.equal((await tell(`run ${r.value.signed}`)).ok, true)
})

test('a site on plain http gets its lock too', { skip }, async () => {
  await page.go(siteUrl.replace('127.0.0.1', 'plain.test'))
  await page.until('window.phantom?.solana && window.site')
  assert.equal(await page.run('isSecureContext'), false)
  await start('one', 'v0', stack.transaction)
  const r = await outcome()
  assert.equal(r.ok, true, r.message)
  assert.deepEqual(locks(r.value.signed), [await slotOf(stack.app)])
  await page.go(siteUrl)
  await page.until('window.phantom?.solana && window.site')
})

test('a transaction the site signed first gives a warning that can be hidden for this site', { skip }, async () => {
  const tx = parseTransaction(bytes(stack.transaction))
  // a second signer, the site itself, that has signed already
  const signed = b64(serializeTransaction({ ...tx, signerCount: 2, signatures: [new Uint8Array(64), new Uint8Array(64).fill(9)], accounts: [tx.accounts[0], stack.second, ...tx.accounts.slice(1)], instructions: tx.instructions.map(i => ({ ...i, program: i.program + 1 })) }))
  await start('one', 'v0', signed)
  let w = await ask()
  assert.match(await w.text(), /no lock can be added/i)
  await picture(w, 'already-signed')
  await w.click('Stop')
  let r = await outcome()
  assert.deepEqual([r.ok, r.code], [false, 4001])
  await start('one', 'v0', signed)
  w = await ask()
  await w.run(`document.querySelector('#quiet').click()`)
  await w.click('Go on without')
  r = await outcome()
  assert.equal(r.ok, true)
  assert.deepEqual(locks(r.value.signed), [])
  await start('one', 'v0', signed)
  assert.equal((await outcome()).ok, true)
  await noWindow()
})

test('new code shuts the gate, and the window says what changed', { skip }, async () => {
  const before = await slotOf(stack.app)
  // signed before the swap, sent after it: the lock inside stops it
  await start('one', 'v0', stack.transaction)
  const early = (await outcome()).value.signed
  await tell('swap')
  assert.equal((await tell(`run ${early}`)).ok, false)
  const count = (await wallet('got')).length
  await start('one', 'v0', stack.transaction)
  let w = await ask()
  assert.match(await w.text(), /the gate is shut[\s\S]*has new code/i)
  await w.until(`document.querySelector('.what b')`)
  assert.match(await w.text(), /Note \(len|text/)
  await picture(w, 'gate-shut')
  await w.click('Stop')
  assert.equal((await outcome()).ok, false)
  assert.equal((await wallet('got')).length, count, 'the wallet never saw it')
  await start('one', 'v0', stack.transaction)
  w = await ask()
  await w.click('Approve new version')
  const r = await outcome()
  assert.equal(r.ok, true, r.message)
  assert.notEqual(locks(r.value.signed)[0], before)
  assert.equal((await tell(`run ${r.value.signed}`)).ok, true)
})

test('settings are locked too, and a changed fee shuts the gate with the old value next to the new one', { skip }, async () => {
  const values = t => readChecks(parseTransaction(bytes(t))).filter(c => c.check.kind === 'account').length
  await tell('settings {}')
  await fresh()
  await start('one', 'v0', stack.withSettings)
  let w = await ask()
  await w.until(`/6 values are locked too/.test(document.body.innerText)`)
  await w.click('Approve')
  let r = await outcome()
  assert.equal(r.ok, true, r.message)
  assert.ok(values(r.value.signed) > 0)
  assert.equal((await tell(`run ${r.value.signed}`)).ok, true)
  const early = r.value.signed

  await tell('settings {"fee":500}')
  assert.equal((await tell(`run ${early}`)).ok, false)
  await start('one', 'v0', stack.withSettings)
  w = await ask()
  assert.match(await w.text(), /the gate is shut[\s\S]*changed its settings[\s\S]*trade fee[\s\S]*0\.3%[\s\S]*5%/i)
  await picture(w, 'settings-changed')
  await w.click('Approve new settings')
  r = await outcome()
  assert.equal(r.ok, true, r.message)
  assert.equal((await tell(`run ${r.value.signed}`)).ok, true)
})

test('when the settings do not fit, locking only the code is a choice, never a surprise', { skip }, async () => {
  const kinds = t => new Set(readChecks(parseTransaction(bytes(t))).map(c => c.check.kind))
  const count = (await wallet('got')).length
  await start('one', 'v0', stack.noRoom)
  let w = await ask()
  assert.match(await w.text(), /the lock does not fit[\s\S]*the one on the settings does not/i)
  await picture(w, 'code-only')
  await w.click('Stop')
  assert.equal((await outcome()).ok, false)
  assert.equal((await wallet('got')).length, count)
  await start('one', 'v0', stack.noRoom)
  w = await ask()
  await w.run(`document.getElementById('quiet').click()`)
  await w.click('Lock the code only')
  let r = await outcome()
  assert.equal(r.ok, true, r.message)
  assert.deepEqual([...kinds(r.value.signed)], ['programData'])
  // said once for this site and this version: the code is still locked
  await start('one', 'v0', stack.noRoom)
  r = await outcome()
  assert.deepEqual([...kinds(r.value.signed)], ['programData'])
  // and a setting that changes opens the window all the same
  await tell('settings {"fee":600}')
  await start('one', 'v0', stack.noRoom)
  w = await ask()
  assert.match(await w.text(), /changed its settings/i)
  await w.click('Stop')
  assert.equal((await outcome()).ok, false)
  await tell('settings {"fee":500}')
})

test('closing the window means no', { skip }, async () => {
  await start('one', 'v0', stack.both)
  const w = await ask()
  await w.close()
  const r = await outcome()
  assert.equal(r.ok, false)
  assert.match(r.message, /You stopped/)
})

test('a page cannot approve, read the list or open many windows', { skip }, async () => {
  const seen = await page.run(`(async () => {
    const heard = []
    addEventListener('message', e => heard.push(JSON.stringify(e.data)))
    for (const m of [{ clavis: 'answer', id: 'x', ok: true }, { type: 'answer', id: 'x', answer: 'again' }, { clavis: 'approve', program: ${JSON.stringify(stack.second)} }, { clavis: 'ask', id: 'bad', transactions: 'no' }]) postMessage(m, '*')
    postMessage({ clavis: 'ask', id: 'probe', transactions: [${JSON.stringify(stack.transaction)}] }, '*')
    await new Promise(r => setTimeout(r, 1500))
    return { heard, runtime: typeof globalThis.chrome?.storage }
  })()`)
  assert.equal(seen.runtime, 'undefined')
  assert.ok(!seen.heard.some(h => h.includes('codeHash') || h.includes('approvedAt')), 'no approval may reach the page')
  await page.run(`for (let i = 0; i < 5; i++) postMessage({ clavis: 'ask', id: 'n' + i, transactions: [${JSON.stringify(stack.both)}] }, '*')`)
  const w = await ask()
  await sleep(800)
  assert.equal((await browser.targets()).filter(t => /\/window\.html/.test(t.url)).length, 1)
  await page.go(siteUrl)
  await w.close()
  await sleep(500)
  await noWindow()
  assert.equal(JSON.parse(await inside(`chrome.storage.local.get('approvals').then(s => s.approvals)`)).apps.length, 1)
})

test('another network and unreadable input are said plainly', { skip }, async () => {
  await page.until('window.site')
  await start('standard', stack.transaction, 'solana:devnet')
  let w = await ask()
  assert.match(await w.text(), /not the main network/i)
  await w.click('Stop')
  await outcome()
  await page.run(`postMessage({ clavis: 'ask', id: 'junk', transactions: ['AAAA'] }, '*')`)
  w = await ask()
  assert.match(await w.text(), /cannot be read/i)
  await w.click('Stop')
})

test('a site can be set to only warn, or left alone', { skip }, async () => {
  const origin = new URL(siteUrl).origin
  await inside(`chrome.storage.local.set({ settings: { node: '', quiet: [], sites: { ${JSON.stringify(origin)}: 'warn' } } })`)
  await start('one', 'v0', stack.transaction)
  assert.deepEqual(locks((await outcome()).value.signed), [])
  await noWindow()
  await inside(`chrome.storage.local.set({ settings: { node: '', quiet: [], sites: { ${JSON.stringify(origin)}: 'off' } } })`)
  await start('one', 'v0', stack.both)
  assert.equal((await outcome()).ok, true)
  await noWindow()
})

test('the Clavis site can offer its list, and the person says yes in the extension', { skip }, async () => {
  await fresh()
  const a = await (await fetch(`${stack.api}/v1/apps/${stack.second}`)).json()
  const lockFile = writeLockFile({ apps: [makeApproval({ program: stack.second, slot: a.slot, codeHash: a.codeHash, authority: null }, { name: 'Second app' })] })
  const here = await page.run(`new Promise(r => { addEventListener('message', e => e.data?.clavis === 'extension-here' && r(e.data)); postMessage({ clavis: 'extension-there' }, location.origin) })`)
  assert.equal(here.version, '0.2.0')
  await page.run(`postMessage({ clavis: 'take-approvals', lockFile: ${JSON.stringify(lockFile)} }, location.origin)`)
  const w = await ask()
  assert.match(await w.text(), /Take over 1 approved app[\s\S]*Second app/)
  assert.equal(await inside(`chrome.storage.local.get('approvals').then(s => s.approvals ?? null)`), null)
  await w.run(`document.querySelector('#take').click()`)
  await w.until(`/Your approvals are here/.test(document.body.innerText)`)
  await w.close()
  assert.equal(JSON.parse(await inside(`chrome.storage.local.get('approvals').then(s => s.approvals)`)).apps[0].program, stack.second)
})

test('a team list counts, follows its members and refuses a list that was tampered with', { skip }, async () => {
  const key = new Uint8Array(32).fill(3)
  const member = base58encode(ed25519.getPublicKey(key))
  const sign = body => ({ body, signature: b64(ed25519.sign(new TextEncoder().encode(teamMessage(body)), key)) })
  const a = await (await fetch(`${stack.api}/v1/apps/${stack.app}`)).json()
  const put = async (id, r) => assert.equal((await fetch(`${stack.api}/v1/teams/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(r) })).status < 300, true)
  const first = newTeam({ name: 'Treasury desk', members: [member], approvals: [makeApproval({ program: stack.app, slot: a.slot, codeHash: a.codeHash, authority: null }, { name: 'Memo app' })], signer: member })
  const id = teamId(first)
  await put(id, sign(first))
  await inside('chrome.storage.local.clear()')
  await page.run(`postMessage({ clavis: 'take-team', id: ${JSON.stringify(id)} }, location.origin)`)
  const w = await ask()
  assert.match(await w.text(), /Use the list "Treasury desk"[\s\S]*Memo app/)
  await w.run(`document.querySelector('#take').click()`)
  await w.until(`/The team list is here/.test(document.body.innerText)`)
  await w.close()
  await start('one', 'v0', stack.transaction)
  let r = await outcome()
  assert.equal(r.ok, true, r.message)
  assert.deepEqual(locks(r.value.signed), [a.slot])
  // a member takes the app off the list
  const second = nextRevision(first, { approvals: [], signer: member })
  await put(id, sign(second))
  const old = `chrome.storage.local.get('teams').then(s => chrome.storage.local.set({ teams: s.teams.map(t => ({ ...t, readAt: 0 })) }))`
  await inside(old)
  await start('one', 'v0', stack.transaction)
  const w2 = await ask()
  assert.match(await w2.text(), /is not approved yet/)
  await w2.click('Stop')
  await outcome()
  // what the extension remembers is newer than what the engine gives out now
  await inside(`chrome.storage.local.get('teams').then(s => chrome.storage.local.set({ teams: s.teams.map(t => ({ ...t, readAt: 0, pin: { ...t.pin, seq: 9 } })) }))`)
  await start('one', 'v0', stack.transaction)
  const w3 = await ask()
  assert.match(await w3.text(), /did not pass the check/)
  await w3.click('Stop')
  r = await outcome()
  assert.equal(r.ok, false)
  await inside('chrome.storage.local.clear()')
  await inside(`chrome.storage.local.set({ approvals: ${JSON.stringify(writeLockFile({ apps: first.approvals }))} })`)
})

test('one list with the phone: taken over from the site, asked for before a lock, and ended', { skip }, async () => {
  await fresh()
  const key = SyncKey.create()
  const url = `${stack.api}/v1/sync/${key.id}`
  const save = async box => (await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(box) })).status
  const slot = await slotOf(stack.app)
  const code = (await (await fetch(`${stack.api}/v1/apps/${stack.app}`)).json()).codeHash
  assert.equal(await save(await key.close([], 1)), 200)
  // the site hands the code over, and the person says yes in a window of the extension
  await page.run(`postMessage({ clavis: 'take-sync', code: '${key.code}' }, location.origin)`)
  const w = await ask()
  assert.match(await w.text(), /Keep one list/)
  await picture(w, 'one-list')
  await w.click('Share the list')
  await w.until(`/Your devices have one list/.test(document.body.innerText)`)
  await w.close()
  const until = async (what, why) => { for (let i = 0; i < 80; i++) { if (await what()) return; await sleep(100) } assert.fail(why) }
  await until(async () => (await inside(`chrome.storage.local.get('sync').then(s => s.sync?.at ?? 0)`)) > 0, 'the extension did not join')
  // approved on the phone a moment later: no window here, the newest list is asked for before the transaction is locked
  assert.equal(await save(await key.close([makeApproval({ program: stack.app, slot, codeHash: code, authority: null }, { name: 'Memo app' })], 2)), 200)
  await sleep(10_200)
  await start('one', 'v0', stack.transaction)
  const r = await outcome()
  assert.equal(r.ok, true, r.message)
  assert.deepEqual(locks(r.value.signed), [slot])
  await noWindow()
  // approved here, there on the phone
  await start('one', 'v0', stack.both)
  const w2 = await ask()
  await w2.click('Approve')
  assert.equal((await outcome()).ok, true)
  await until(async () => (await key.open(await (await fetch(url)).json()))?.length === 2, 'the approval did not reach the shared list')
  // ended on the phone: the list stays here, and nothing is sent any more
  const { seq } = await (await fetch(url)).json()
  assert.equal(await save(key.end(seq + 1)), 200)
  const id = (await browser.targets()).find(t => t.type === 'service_worker' && t.url.endsWith('/worker.js')).url.split('/')[2]
  const p = await browser.page(`chrome-extension://${id}/options.html`)
  await p.run(`chrome.runtime.sendMessage({ type: 'sync', ask: 'round' })`)
  assert.deepEqual(await p.run(`chrome.storage.local.get('sync')`), {})
  assert.match(await p.run(`chrome.storage.local.get('approvals').then(s => JSON.stringify(s))`), new RegExp(stack.second))
  // and a new code can be made here
  await p.go(`chrome-extension://${id}/options.html`)
  await p.click('Show the code')
  await p.until(`!!document.querySelector('.phone canvas')`)
  await picture(p, 'your-phone')
  await p.close()
  await inside(`chrome.storage.local.remove(['sync', 'syncError'])`)
  await inside(`chrome.storage.local.set({ approvals: ${JSON.stringify(writeLockFile({ apps: [makeApproval({ program: stack.app, slot, codeHash: code, authority: null }, { name: 'Memo app' })] }))} })`)
})

test('it does not matter which extension starts first', { skip }, async () => {
  const other = await openBrowser([`--load-extension=${join(dir, 'ours')},${join(dir, 'wallet')}`, `--disable-extensions-except=${join(dir, 'ours')},${join(dir, 'wallet')}`])
  try {
    for (let i = 0; i < 100 && !(await other.targets()).some(t => t.type === 'service_worker'); i++) await sleep(100)
    const p = await other.page(siteUrl)
    await p.until('window.phantom?.solana && window.site')
    assert.equal((await p.run('window.site.wallets()')).length, 1)
    for (const call of [`start('one', 'v0', ${JSON.stringify(stack.transaction)})`, `start('standard', ${JSON.stringify(stack.transaction)})`]) {
      await p.run(call)
      const w = await other.find(t => /\/window\.html/.test(t.url))
      await w.click('Stop')
      assert.equal((await p.until('window.outcome')).ok, false)
      assert.equal(await p.run('window.__wallet.got.length'), 0)
    }
  } finally {
    await other.close()
  }
})

test('the small window lists the approved apps with their state', { skip }, async () => {
  const id = (await browser.targets()).find(t => t.type === 'service_worker' && t.url.endsWith('/worker.js')).url.split('/')[2]
  const p = await browser.page(`chrome-extension://${id}/popup.html`)
  await p.until(`/Memo app[\\s\\S]*open/.test(document.body.innerText)`)
  await picture(p, 'popup')
  await p.go(`chrome-extension://${id}/options.html`)
  await p.until(`/1 app, kept in this browser/.test(document.body.innerText)`)
  await picture(p, 'settings')
  assert.deepEqual(p.problems, [])
  await p.close()
})
