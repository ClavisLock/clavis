import { base58decode, base58encode, parseMessage, parseTransaction, serializeMessage, serializeTransaction } from '@clavis/core'
import { type AnyTransaction, openTransaction, type Opened } from '../../packages/sdk/src/transactions.ts'
import { fromBase64, type PageAnswer, toBase64 } from './shared.ts'

/*
 * Runs inside the page before any of its scripts. It stands between the site and the wallet: what the site hands over to be
 * signed goes to the extension first, and the wallet gets what comes back. A page made to get around it can do so, see
 * docs/specs/attack-plan.md. The window of the wallet stays the last check.
 */
const post = window.postMessage.bind(window)
const listen = window.addEventListener.bind(window)
const stopEvent = Event.prototype.stopImmediatePropagation
const waiting = new Map<string, { answer: (a: PageAnswer) => void; heard: () => void }>()
/** Transactions that came out of the extension. Some wallets use one of the wrapped functions inside the other. */
const passed = new Set<string>()

listen('message', (e: MessageEvent) => {
  const m = e.data
  if (e.source !== window || !m || typeof m.id !== 'string') return
  const w = waiting.get(m.id)
  if (!w) return
  if (m.clavis === 'heard') w.heard()
  if (m.clavis === 'answer') {
    waiting.delete(m.id)
    w.answer(m as PageAnswer)
  }
})

class Stopped extends Error {
  override name = 'WalletSignTransactionError'
  /** The code wallets use when a person says no. */
  readonly code = 4001
}

/** `crypto.randomUUID` only exists on https pages and localhost. A site on plain http needs its lock too. */
const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')

function ask(transactions: string[], chain?: string): Promise<PageAnswer> {
  return new Promise(done => {
    const id = newId()
    const silent = setTimeout(() => {
      waiting.delete(id)
      done({ ok: false, message: 'Clavis does not answer on this page. Reload it and try again.' })
    }, 4000)
    waiting.set(id, { answer: a => (clearTimeout(silent), done(a)), heard: () => clearTimeout(silent) })
    post({ clavis: 'ask', id, transactions, ...(chain ? { chain } : {}) }, '*')
  })
}

async function lockAll<T extends AnyTransaction>(list: T[], chain?: string): Promise<T[]> {
  const opened = list.map((t): Opened<T> => {
    try {
      return openTransaction(t)
    } catch {
      // the extension says that it cannot read it, and the person decides
      return { bytes: new Uint8Array(), back: () => t }
    }
  })
  const before = opened.map(o => toBase64(o.bytes))
  if (before.length && before.every(b => passed.has(b))) {
    before.forEach(b => passed.delete(b))
    return list
  }
  const r = await ask(before, chain)
  if (!r.ok) throw new Stopped(r.message)
  return list.map((t, i) => {
    const text = r.transactions[i]
    const next = text ? opened[i]!.back(fromBase64(text)) : t
    if (passed.size > 500) passed.clear()
    passed.add(text ?? before[i]!)
    return next
  })
}

type Any = Record<string, any>
const wrapped = new WeakSet<object>()

/** Phantom and wallets like it put an object on the window. Its functions are replaced on the object itself. */
function wrapProvider(p: Any | null | undefined) {
  if (!p || typeof p !== 'object' || wrapped.has(p) || typeof p.signTransaction !== 'function') return
  wrapped.add(p)
  const put = (name: string, make: (was: (...a: any[]) => any) => (...a: any[]) => any) => {
    const was = p[name]
    if (typeof was !== 'function') return
    try {
      Object.defineProperty(p, name, { value: make(was.bind(p)), writable: true, configurable: true, enumerable: true })
    } catch {
      try {
        p[name] = make(was.bind(p))
      } catch {
        /* sealed. The Wallet Standard way in is still covered. */
      }
    }
  }
  const one = (was: (...a: any[]) => any) => async (t: AnyTransaction, ...rest: any[]) => was((await lockAll([t]))[0], ...rest)
  const all = (was: (...a: any[]) => any) => async (l: AnyTransaction[], ...rest: any[]) => was(await lockAll([...l]), ...rest)
  put('signTransaction', one)
  put('signAndSendTransaction', one)
  put('signAllTransactions', all)
  put('signAndSendAllTransactions', all)
  put('request', was => async (q: Any, ...rest: any[]) => was(await lockRequest(q), ...rest))
}

/** The same questions as plain data: `request({ method, params: { message } })`, with the base58 text of a transaction or of its message. */
const ASKS = new Set(['signTransaction', 'signAndSendTransaction', 'signAllTransactions', 'signAndSendAllTransactions'])
async function lockRequest(q: Any): Promise<Any> {
  if (!ASKS.has(q?.method) || !q.params || typeof q.params !== 'object') return q
  // the wallet gets this copy, so what was checked is what it signs
  const next: Any = { ...q, params: { ...q.params } }
  for (const [name, v] of Object.entries(next.params)) {
    const list: unknown[] = Array.isArray(v) ? [...v] : [v]
    if (!/^(messages?|transactions?)$/.test(name) || !list.length || !list.every(x => typeof x === 'string')) continue
    const read = (list as string[]).map(wholeTransaction)
    const locked = await lockAll(read.map(r => r.bytes))
    const text = locked.map((b, i) => (b === read[i]!.bytes ? (list[i] as string) : base58encode(read[i]!.bare ? serializeMessage(parseTransaction(b)) : b)))
    next.params[name] = Array.isArray(v) ? text : text[0]
  }
  return next
}
function wholeTransaction(text: string): { bytes: Uint8Array; bare: boolean } {
  let raw: Uint8Array
  try {
    raw = base58decode(text)
    parseTransaction(raw)
    return { bytes: raw, bare: false }
  } catch {
    try {
      return { bytes: serializeTransaction(parseMessage(base58decode(text))), bare: true }
    } catch {
      return { bytes: new Uint8Array(), bare: false } // cannot be read, and the window says so
    }
  }
}

const standard = new WeakMap<object, object>()
const covered = new WeakSet<object>()

/** Wallets that follow the Wallet Standard are handed to the site inside a cover with the same fields. */
function coverWallet(w: Any): Any {
  if (!w || typeof w !== 'object' || covered.has(w)) return w
  const had = standard.get(w)
  if (had) return had
  const features = () => coverFeatures(w.features)
  const cover: Any = {}
  for (const k of new Set([...Object.keys(w), 'version', 'name', 'icon', 'chains', 'accounts', 'features']))
    Object.defineProperty(cover, k, { enumerable: true, configurable: true, get: k === 'features' ? features : () => (typeof w[k] === 'function' ? w[k].bind(w) : w[k]) })
  standard.set(w, cover)
  covered.add(cover)
  return cover
}
const featureCache = new WeakMap<object, object>()
function coverFeatures(f: Any): Any {
  if (!f || typeof f !== 'object') return f
  const had = featureCache.get(f)
  if (had) return had
  const out: Any = { ...f }
  const inputs = (name: string, method: string) => {
    const feature = f[name]
    if (typeof feature?.[method] !== 'function') return
    out[name] = {
      ...feature,
      [method]: async (...list: Any[]) => {
        const chain = list.find(i => typeof i?.chain === 'string')?.chain
        const locked = await lockAll(list.map(i => i.transaction as Uint8Array), chain)
        return feature[method](...list.map((i, n) => ({ ...i, transaction: locked[n] })))
      },
    }
  }
  inputs('solana:signTransaction', 'signTransaction')
  inputs('solana:signAndSendTransaction', 'signAndSendTransaction')
  const many = f['solana:signAndSendAllTransactions']
  if (typeof many?.signAndSendAllTransactions === 'function')
    out['solana:signAndSendAllTransactions'] = {
      ...many,
      signAndSendAllTransactions: async (list: Any[], options?: unknown) => {
        const locked = await lockAll(list.map(i => i.transaction as Uint8Array), list.find(i => typeof i?.chain === 'string')?.chain)
        return many.signAndSendAllTransactions(list.map((i, n) => ({ ...i, transaction: locked[n] })), options)
      },
    }
  const events = f['standard:events']
  if (typeof events?.on === 'function') out['standard:events'] = { ...events, on: (name: string, hear: (p: Any) => void) => events.on(name, (p: Any) => hear(p?.features ? { ...p, features: coverFeatures(p.features) } : p)) }
  featureCache.set(f, out)
  return out
}

const apis = new WeakMap<object, object>()
const coverApi = (api: Any): Any => {
  let c = apis.get(api)
  if (!c) apis.set(api, (c = Object.freeze({ register: (...list: Any[]) => api.register(...list.map(coverWallet)) })))
  return c
}
const READY = 'wallet-standard:app-ready'
const REGISTER = 'wallet-standard:register-wallet'
const own = new WeakSet<Event>()
/** The same event with the cover in place, or null when it is none of ours to change. */
function covering(e: Event): Event | null {
  if (own.has(e)) return null
  const detail = (e as CustomEvent).detail
  const next = e.type === READY && typeof detail?.register === 'function' ? coverApi(detail) : e.type === REGISTER && typeof detail === 'function' ? (api: Any) => detail(coverApi(api)) : null
  if (!next) return null
  const cover = new CustomEvent(e.type, { detail: next })
  own.add(cover)
  return cover
}
// Site and wallet find each other with these two events. A wallet may have started before this script, and then its listener
// runs first. So the event is changed where it is sent, and stopped here only when it came another way.
const dispatch = EventTarget.prototype.dispatchEvent
EventTarget.prototype.dispatchEvent = function (this: EventTarget, e: Event) {
  return dispatch.call(this, ((this ?? window) === window && e instanceof Event && covering(e)) || e)
}
for (const type of [READY, REGISTER])
  listen(type, e => {
    const cover = covering(e)
    if (!cover) return
    stopEvent.call(e)
    dispatch.call(window, cover)
  })

const look = () => {
  const w = window as unknown as Any
  for (const get of [() => w.phantom?.solana, () => w.solana, () => w.solflare, () => w.backpack, () => w.backpack?.solana]) {
    try {
      wrapProvider(get())
    } catch {
      /* a getter of the page that throws is not ours to handle */
    }
  }
}
look()
listen('phantom#initialized', look)
listen('DOMContentLoaded', look)
listen('load', look)
// some wallets arrive late
let times = 0
const later = setInterval(() => {
  look()
  if (++times >= 50) clearInterval(later)
}, 100)
