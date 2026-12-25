// A small driver for the tests that need a real browser. It starts Chromium without a window, on a port and in a folder of its own.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/** CLAVIS_CHROME, or the newest Chromium that Playwright or Puppeteer put on this computer. Ordinary Chrome no longer loads extensions this way. */
export function findChrome() {
  if (process.env.CLAVIS_CHROME) return process.env.CLAVIS_CHROME
  const inside = ['chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-linux/chrome', 'chrome-linux64/chrome']
  for (const base of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(base)) continue
    const builds = readdirSync(base).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
    for (const d of builds) for (const i of inside) if (existsSync(join(base, d, i))) return join(base, d, i)
  }
  return ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync) ?? null
}

export const sleep = ms => new Promise(r => setTimeout(r, ms))
const freePort = () => new Promise(done => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)) }) })

export async function openBrowser(args = []) {
  const chrome = findChrome()
  if (!chrome) throw new Error('No Chromium found. Name one with CLAVIS_CHROME.')
  const port = await freePort()
  const dir = mkdtempSync(join(tmpdir(), 'clavis-browser-'))
  const child = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--mute-audio', '--disable-gpu', '--use-mock-keychain', ...args, 'about:blank'], { stdio: 'ignore' })
  let info
  for (let i = 0; i < 150 && !info; i++) info = await fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.json()).catch(() => sleep(100))
  if (!info) {
    child.kill('SIGKILL')
    throw new Error('The browser did not start.')
  }
  const ws = new WebSocket(info.webSocketDebuggerUrl)
  await new Promise(r => (ws.onopen = r))
  let id = 0
  const waiting = new Map()
  const listeners = new Set()
  ws.onmessage = m => {
    const d = JSON.parse(m.data)
    if (!d.id) return listeners.forEach(l => l(d))
    const w = waiting.get(d.id)
    waiting.delete(d.id)
    if (d.error) w?.no(new Error(d.error.message))
    else w?.ok(d.result)
  }
  ws.onclose = () => waiting.forEach(w => w.no(new Error('The browser is closed.')))
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    waiting.set(++id, { ok, no })
    ws.send(JSON.stringify({ id, method, params, sessionId }))
  })
  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const s = (m, p) => send(m, p, sessionId)
    const problems = []
    listeners.add(d => {
      if (d.sessionId !== sessionId) return
      if (d.method === 'Runtime.exceptionThrown') problems.push((d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 600))
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') problems.push(d.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 600))
      if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') problems.push(`${d.params.entry.text} ${d.params.entry.url ?? ''}`)
    })
    await s('Runtime.enable')
    await s('Page.enable').catch(() => {})
    await s('Log.enable').catch(() => {})
    const run = async expression => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      return r.result.value
    }
    const page = {
      targetId, sessionId, send: s, run, problems,
      async until(expression, ms = 15_000) {
        const end = Date.now() + ms
        let last
        while (Date.now() < end) {
          last = await run(expression).catch(() => undefined)
          if (last) return last
          await sleep(80)
        }
        throw new Error(`Waited in vain for ${expression}\n${await run('document.body?.innerText.slice(0, 1500)').catch(() => '')}\n${problems.join('\n')}`)
      },
      async go(url) {
        const loaded = new Promise(r => {
          const l = d => d.sessionId === sessionId && d.method === 'Page.loadEventFired' && (listeners.delete(l), r())
          listeners.add(l)
        })
        const { errorText } = await s('Page.navigate', { url })
        if (errorText) throw new Error(`${url}: ${errorText}`)
        await Promise.race([loaded, sleep(20_000)])
      },
      phone: async (width = 390, height = 844) => {
        await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })
        await s('Emulation.setTouchEmulationEnabled', { enabled: true })
        await s('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1' })
      },
      size: (width, height, scale = 1) => s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false }),
      /** Clicks the button or link with this text. */
      click: text => page.until(`(() => { const e = [...document.querySelectorAll('button,a,[role=button]')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled); if (!e) return false; e.click(); return true })()`),
      type: (selector, text) => page.until(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set; set.call(e, ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true })()`),
      text: () => run('document.body.innerText'),
      picture: async file => writeFileSync(file, Buffer.from((await s('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
      close: () => send('Target.closeTarget', { targetId }).catch(() => {}),
    }
    return page
  }
  return {
    send, attach,
    onEvent: l => listeners.add(l),
    /** `apart`: like another device, with a storage of its own. */
    async page(url = 'about:blank', apart = false) {
      const own = apart ? await send('Target.createBrowserContext', { disposeOnDetach: true }) : {}
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', ...own })
      const p = await attach(targetId)
      if (url !== 'about:blank') await p.go(url)
      return p
    },
    targets: async () => (await send('Target.getTargets')).targetInfos,
    /** Waits for a page whose address fits, for example a window the extension opened. */
    async find(test, ms = 15_000) {
      const end = Date.now() + ms
      while (Date.now() < end) {
        const t = (await send('Target.getTargets')).targetInfos.find(x => x.type === 'page' && test(x))
        if (t) return attach(t.targetId)
        await sleep(80)
      }
      throw new Error('No such page was opened.')
    },
    async close() {
      await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)])
      child.kill('SIGKILL')
      await sleep(200)
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    },
  }
}
