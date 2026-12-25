import { type AppSummary } from 'clavis-sdk'
import { decide, type Decision, withNames } from './decide.ts'
import { type Answer, type Finding, fromBase64, type Handover, type PageAnswer, type PageAsk, SITE, toBase64 } from './shared.ts'
import { changeSettings, openClavis, settings } from './store.ts'
import { afterChange, doSync, inStep, type SyncAsk } from './sync.ts'

// Scripts that run inside pages must not reach the approvals.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })

chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c.approvals) void afterChange()
})

interface Open {
  finding?: Finding
  handover?: Handover
  windowId?: number
  answer: (a: Answer) => void
}
const open = new Map<string, Open>()
/** Questions of one tab are answered one after another, so a page cannot fill the screen with windows. */
const lines = new Map<number, Promise<unknown>>()

function show(id: string, o: Omit<Open, 'answer'>): Promise<Answer> {
  return new Promise(answer => {
    const entry: Open = { ...o, answer: a => (open.delete(id), answer(a)) }
    open.set(id, entry)
    void (async () => {
      const at = await chrome.windows.getLastFocused().catch(() => null)
      const width = 420
      const place = at?.left !== undefined && at.width ? { left: Math.max(0, at.left + at.width - width - 24), top: Math.max(0, (at.top ?? 0) + 72) } : {}
      const make = (p: object) => chrome.windows.create({ url: `window.html?id=${id}`, type: 'popup', width, height: 680, focused: true, ...p })
      const w = await make(place).catch(() => make({})).catch(() => null)
      if (!w) entry.answer('stop')
      else if (w.id !== undefined) entry.windowId = w.id
    })()
  })
}
chrome.windows.onRemoved.addListener(gone => {
  for (const o of open.values()) if (o.windowId === gone) o.answer('stop')
})

/** Closed frames all share the same empty address. What a person decided for one of them must not count for the others. */
const NO_ADDRESS = 'A page without an address'
const NO_ANSWER = 'Solana could not be asked about this transaction.'

async function handle(origin: string, ask: PageAsk, alive: () => boolean): Promise<PageAnswer> {
  const transactions = ask.transactions.map(fromBase64)
  let codeOnly = false
  for (;;) {
    const s = await settings()
    const mode = origin === NO_ADDRESS ? 'lock' : (s.sites[origin] ?? 'lock')
    if (mode === 'off') return { ok: true, transactions: transactions.map(() => null) }
    let r: Decision
    let names: AppSummary[] = []
    try {
      await inStep()
      const { clavis, teamOf } = await openClavis()
      r = await decide(clavis, { origin, transactions, chain: ask.chain, add: mode === 'lock', codeOnly }, teamOf)
      if (!r.ok && r.finding.apps.length) names = await Promise.race([clavis.api.apps(r.finding.apps.map(a => a.program)).catch(() => []), new Promise<AppSummary[]>(done => setTimeout(() => done([]), 2500))])
    } catch (e) {
      r = { ok: false, finding: { case: 'no-answer', origin, detail: e instanceof Error ? e.message : NO_ANSWER, apps: [], count: transactions.length, key: '' } }
    }
    if (r.ok) return { ok: true, transactions: r.transactions.map(t => (t ? toBase64(t) : null)) }
    if (origin === NO_ADDRESS) r.finding.key = ''
    if (r.finding.codeFits && s.quiet.includes(r.finding.key)) {
      codeOnly = true
      continue
    }
    if (r.finding.key && s.quiet.includes(r.finding.key)) return { ok: true, transactions: transactions.map(() => null) }
    if (!alive()) return { ok: false, message: 'The page was closed.' }
    const a = await show(crypto.randomUUID(), { finding: { ...r.finding, apps: withNames(r.finding.apps, names) } })
    if (a === 'stop') return { ok: false, message: 'You stopped this transaction in Clavis.' }
    if ((a === 'without-quiet' || a === 'code-only-quiet') && r.finding.key) await changeSettings({ quiet: [...(await settings()).quiet.filter(k => k !== r.finding.key), r.finding.key].slice(-300) })
    if (a === 'code-only' || a === 'code-only-quiet') codeOnly = true
    else if (a !== 'again') return { ok: true, transactions: transactions.map(() => null) }
  }
}

chrome.runtime.onConnect.addListener(line => {
  if (line.name !== 'lock') return
  const from = line.sender
  let origin = 'null'
  try {
    origin = from?.origin && from.origin !== 'null' ? from.origin : new URL(from?.url ?? '').origin
  } catch {
    /* answered below */
  }
  if (!/^https?:/.test(origin)) origin = NO_ADDRESS
  const tab = from?.tab?.id ?? -1
  let alive = true
  line.onDisconnect.addListener(() => (alive = false))
  line.onMessage.addListener((m: PageAsk | { type: 'beat' }) => {
    if (m.type !== 'lock') return
    const before = lines.get(tab) ?? Promise.resolve()
    const next = before
      .then(() => (alive ? handle(origin, m, () => alive) : ({ ok: false, message: 'The page was closed.' } as PageAnswer)))
      .catch((): PageAnswer => ({ ok: false, message: NO_ANSWER }))
      .then(a => {
        if (alive) line.postMessage(a)
      })
    lines.set(tab, next)
    void next.finally(() => lines.get(tab) === next && lines.delete(tab))
  })
})

chrome.runtime.onMessage.addListener((m, from, reply) => {
  const inside = from.url?.startsWith(chrome.runtime.getURL('')) ?? false
  if (inside && m?.type === 'what') {
    const o = open.get(m.id)
    reply(o ? { finding: o.finding, handover: o.handover } : null)
  } else if (inside && m?.type === 'answer') {
    open.get(m.id)?.answer(m.answer as Answer)
    reply(true)
  } else if (inside && m?.type === 'beat') reply(true)
  else if (inside && m?.type === 'sync') {
    doSync(m.ask as SyncAsk).then(() => reply({}), e => reply({ error: e instanceof Error ? e.message : 'That did not work.' }))
    return true
  }
  // Only the site this extension was made for can offer a list, and the person still has to say yes in our own window.
  else if (m?.type === 'handover' && from.origin === SITE && from.frameId === 0 && ![...open.values()].some(o => o.handover))
    void show(crypto.randomUUID(), { handover: m.kind === 'team' ? { kind: 'team', id: String(m.id) } : m.kind === 'sync' ? { kind: 'sync', code: String(m.code) } : { kind: 'approvals', lockFile: String(m.lockFile) } })
})
