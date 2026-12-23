'use client'
import { type AppState, getAccounts, isAddress, kindOf, PUBLIC_NODES, readStates, Rpc } from 'clavis-sdk'
import { rpc } from './client'
import { API, NODES } from './config'

export interface UsedApp {
  program: string
  /** In how many of the transactions that were read. */
  times: number
  /** Unix seconds of the newest one. */
  last: number
  /** Called by the transaction itself, not only by another app. */
  direct: boolean
}
export interface Scan {
  read: number
  total: number
  done: boolean
  apps: UsedApp[]
  /** Apps that nobody can change. There is nothing to approve for them. */
  fixed: number
  states: Record<string, AppState>
  error: string
}

const LIMIT = 60
const KEY = (address: string) => `clavis-used:${address}`
interface Kept {
  apps: UsedApp[]
  seen: string[]
}
function kept(address: string): Kept {
  try {
    const k = JSON.parse(localStorage.getItem(KEY(address)) ?? '') as Kept
    return { apps: k.apps.filter(a => isAddress(a.program)), seen: k.seen.slice(0, 200) }
  } catch {
    return { apps: [], seen: [] }
  }
}
export function forgetScans() {
  for (const k of Object.keys(localStorage)) if (k.startsWith('clavis-used:')) localStorage.removeItem(k)
}

/** Every program a transaction ran, from its own record on Solana. */
export function programsOf(tx: any): { program: string; direct: boolean }[] {
  const m = tx?.transaction?.message
  if (!m || !Array.isArray(m.accountKeys)) return []
  const keys: string[] = [...m.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])]
  const out = new Map<string, boolean>()
  for (const i of m.instructions ?? []) if (keys[i.programIdIndex]) out.set(keys[i.programIdIndex]!, true)
  for (const g of tx.meta?.innerInstructions ?? []) for (const i of g.instructions ?? []) if (keys[i.programIdIndex] && !out.has(keys[i.programIdIndex]!)) out.set(keys[i.programIdIndex]!, false)
  return [...out].map(([program, direct]) => ({ program, direct }))
}

/**
 * Finds the apps a wallet used, from its last transactions. New ones come from a public node, straight to this browser. Older
 * ones go through the engine, one after the other, because public nodes that keep them allow about one a second.
 */
export async function scan(address: string, update: (s: Scan) => void, signal: AbortSignal): Promise<void> {
  const before = kept(address)
  const apps = new Map(before.apps.map(a => [a.program, a]))
  const seen = new Set(before.seen)
  const s: Scan = { read: 0, total: 0, done: false, apps: [], fixed: 0, states: {}, error: '' }
  const chain = rpc()
  const near = new Rpc(NODES[0] ?? PUBLIC_NODES[1]!, { retries: 2 })
  const far = new Rpc(`${API}/v1/node`, { retries: 3, timeoutMs: 45_000 })
  const kinds = new Map<string, string>()

  const show = async (last = false) => {
    const list = [...apps.values()]
    const open = list.map(a => a.program).filter(p => !kinds.has(p))
    if (open.length) {
      const found = await getAccounts(chain, open, { offset: 0, length: 0 })
      open.forEach((p, i) => kinds.set(p, kindOf(found[i] ?? null)))
    }
    const upgradeable = list.filter(a => kinds.get(a.program) === 'upgradeable').map(a => a.program)
    const missing = upgradeable.filter(p => !s.states[p])
    if (missing.length) s.states = { ...s.states, ...Object.fromEntries(await readStates(chain, missing)) }
    if (signal.aborted) return
    const changeable = list.filter(a => s.states[a.program]?.slot && s.states[a.program]!.authority !== null)
    s.apps = changeable.sort((a, b) => Number(b.direct) - Number(a.direct) || b.times - a.times || b.last - a.last)
    s.fixed = list.filter(a => kinds.get(a.program) === 'permanent' || (s.states[a.program]?.slot && s.states[a.program]!.authority === null)).length
    s.done = last
    update({ ...s })
  }
  const take = (tx: any, time: number, signature: string) => {
    seen.add(signature)
    for (const p of programsOf(tx)) {
      const a = apps.get(p.program) ?? { program: p.program, times: 0, last: 0, direct: false }
      apps.set(p.program, { ...a, times: a.times + 1, last: Math.max(a.last, time), direct: a.direct || p.direct })
    }
  }
  try {
    if (apps.size) await show()
    type Sig = { signature: string; blockTime: number | null; slot: number }
    const ask = (r: Rpc) => r.call<Sig[]>('getSignaturesForAddress', [address, { limit: LIMIT }])
    const [a, b] = await Promise.allSettled([ask(near), ask(far)])
    if (a.status === 'rejected' && b.status === 'rejected') throw new Error('No Solana node answered. Try again in a moment.')
    const nearby = new Set(a.status === 'fulfilled' ? a.value.map(x => x.signature) : [])
    const all = new Map<string, Sig>()
    for (const r of [a, b]) if (r.status === 'fulfilled') for (const x of r.value) all.set(x.signature, x)
    const todo = [...all.values()].sort((x, y) => y.slot - x.slot).slice(0, LIMIT).filter(x => !seen.has(x.signature))
    s.total = todo.length
    update({ ...s })
    const read = async (x: Sig) => {
      if (signal.aborted) return
      const params = [x.signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }]
      let tx = nearby.has(x.signature) ? await near.call('getTransaction', params).catch(() => null) : null
      tx ??= await far.call('getTransaction', params).catch(() => null)
      if (tx) take(tx, x.blockTime ?? 0, x.signature)
      s.read++
    }
    const first = todo.filter(x => nearby.has(x.signature))
    for (let i = 0; i < first.length && !signal.aborted; i += 6) {
      await Promise.all(first.slice(i, i + 6).map(read))
      await show()
    }
    let n = 0
    for (const x of todo.filter(t => !nearby.has(t.signature))) {
      if (signal.aborted) return
      await read(x)
      if (++n % 3 === 0) await show()
      else update({ ...s })
    }
    await show(true)
    if (signal.aborted) return
    localStorage.setItem(KEY(address), JSON.stringify({ apps: [...apps.values()], seen: [...seen].slice(-200) } satisfies Kept))
  } catch (e) {
    if (!signal.aborted) update({ ...s, done: true, error: e instanceof Error ? e.message : 'Something went wrong.' })
  }
}
