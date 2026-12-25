import { type Handover, type PageAnswer, type PageAsk, SITE } from './shared.ts'

/*
 * Runs next to the page, out of its reach. It passes a question to the worker and the answer back, nothing else. The page can
 * read and forge what goes through here, so no approval, name or setting ever does.
 */
const LONGEST = 200_000

addEventListener('message', (e: MessageEvent) => {
  const m = e.data
  if (e.source !== window || !m || typeof m !== 'object') return
  if (m.clavis === 'ask' && typeof m.id === 'string' && Array.isArray(m.transactions) && m.transactions.length <= 100 && m.transactions.every((t: unknown) => typeof t === 'string' && t.length < LONGEST))
    void ask({ type: 'lock', id: m.id.slice(0, 60), transactions: m.transactions, ...(typeof m.chain === 'string' ? { chain: m.chain.slice(0, 60) } : {}) })
  else if (window === top && location.origin === SITE) fromOwnSite(m)
})

const answer = (id: string, a: PageAnswer) => window.postMessage({ clavis: 'answer', id, ...a }, '*')

async function ask(a: PageAsk) {
  window.postMessage({ clavis: 'heard', id: a.id }, '*')
  try {
    // An open line keeps the worker awake while a window waits for the person.
    const line = chrome.runtime.connect({ name: 'lock' })
    const beat = setInterval(() => line.postMessage({ type: 'beat' }), 20_000)
    const done = (r: PageAnswer) => {
      clearInterval(beat)
      line.disconnect()
      answer(a.id, r)
    }
    line.onMessage.addListener(done)
    line.onDisconnect.addListener(() => {
      clearInterval(beat)
      answer(a.id, { ok: false, message: 'Clavis was closed before it could answer. Try again.' })
    })
    line.postMessage(a)
  } catch {
    answer(a.id, { ok: false, message: 'Clavis was updated. Reload this page and try again.' })
  }
}

function fromOwnSite(m: { clavis?: string; lockFile?: unknown; id?: unknown; code?: unknown }) {
  const send = (h: Handover) => void chrome.runtime.sendMessage({ type: 'handover', ...h })
  if (m.clavis === 'extension-there') window.postMessage({ clavis: 'extension-here', version: chrome.runtime.getManifest().version }, location.origin)
  if (m.clavis === 'take-approvals' && typeof m.lockFile === 'string' && m.lockFile.length < 1_000_000) send({ kind: 'approvals', lockFile: m.lockFile })
  if (m.clavis === 'take-team' && typeof m.id === 'string' && /^[0-9a-f]{64}$/.test(m.id)) send({ kind: 'team', id: m.id })
  if (m.clavis === 'take-sync' && typeof m.code === 'string' && /^[A-Za-z0-9_-]{43}$/.test(m.code)) send({ kind: 'sync', code: m.code })
}
