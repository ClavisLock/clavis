'use client'
import { type Approval, type Clavis, fromBase64, isAddress, type LockOutcome, parseLockFile, parseTransaction, toBase64, writeLockFile } from 'clavis-sdk'
import type { SwapAsk } from './swap'

/**
 * What the phone app hands to the wallet. A phone has no extensions, so the last step happens in the browser inside the wallet. The
 * task and the approvals it needs travel behind the # of the address, which browsers never send to a server.
 */
export type Task = ({ kind: 'swap' } & SwapAsk) | { kind: 'link'; url: string }
export interface Handed {
  task: Task
  approvals: Approval[]
}
const BIGGEST = 2_000_000
const url64 = (b: Uint8Array) => toBase64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function through(b: Uint8Array, s: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const reader = new Blob([new Uint8Array(b)]).stream().pipeThrough(s as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > BIGGEST) throw new Error('This is too long to be handed over.')
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export async function pack(h: Handed): Promise<string> {
  const task = h.task.kind === 'swap' ? { ...h.task, amount: h.task.amount.toString() } : h.task
  return url64(await through(new TextEncoder().encode(JSON.stringify({ v: 1, task, approvals: writeLockFile({ apps: h.approvals }) })), new CompressionStream('deflate-raw')))
}
/** Everything in it is checked again. Anybody can make such an address. */
export async function unpack(text: string): Promise<Handed> {
  const wrong = () => new Error('This page was opened with something that cannot be read. Start again in the Clavis app.')
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw wrong()
  let raw: any
  try {
    const b64 = text.replace(/-/g, '+').replace(/_/g, '/')
    raw = JSON.parse(new TextDecoder().decode(await through(fromBase64(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), new DecompressionStream('deflate-raw'))))
  } catch {
    throw wrong()
  }
  const t = raw?.task
  const approvals = parseLockFile(String(raw?.approvals ?? '')).apps
  if (raw?.v !== 1) throw wrong()
  if (t?.kind === 'swap' && isAddress(t.from) && isAddress(t.to) && /^\d{1,20}$/.test(t.amount) && Number.isInteger(t.slippageBps) && t.slippageBps > 0 && t.slippageBps <= 5000) return { task: { kind: 'swap', from: t.from, to: t.to, amount: BigInt(t.amount), slippageBps: t.slippageBps }, approvals }
  if (t?.kind === 'link' && typeof t.url === 'string' && fine(t.url)) return { task: { kind: 'link', url: t.url }, approvals }
  throw wrong()
}

const enc = encodeURIComponent
/** Wallets that can open a page in their own browser. */
export const WALLETS = [
  ['Phantom', (u: string) => `https://phantom.app/ul/browse/${enc(u)}?ref=${enc(new URL(u).origin)}`],
  ['Solflare', (u: string) => `https://solflare.com/ul/v1/browse/${enc(u)}?ref=${enc(new URL(u).origin)}`],
  ['Backpack', (u: string) => `https://backpack.app/ul/v1/browse/${enc(u)}?ref=${enc(new URL(u).origin)}`],
] as const

// ---- links that ask for a transaction: Solana Pay and Solana Actions ----

export interface Offer {
  host: string
  title: string
  text: string
  /** Each one leads to a transaction. */
  choices: { label: string; url: string }[]
}
const local = (u: URL) => ['localhost', '127.0.0.1'].includes(u.hostname)
function fine(text: string): boolean {
  try {
    const u = new URL(text)
    return (u.protocol === 'https:' || (u.protocol === 'http:' && local(u))) && !u.username && !u.password
  } catch {
    return false
  }
}
/** The address inside a scanned or pasted link, or null when it is none. */
export function readLink(text: string): string | null {
  let t = text.trim()
  try {
    const action = /^https:/.test(t) ? new URL(t).searchParams.get('action') : null
    if (action?.startsWith('solana-action:')) t = action
    const inside = /^solana(?:-action)?:(.+)$/s.exec(t)?.[1]
    if (!inside) return null
    const url = /^https?%3a/i.test(inside) ? decodeURIComponent(inside) : inside
    return fine(url) ? url : null
  } catch {
    return null
  }
}
async function ask(url: string, body?: unknown): Promise<any> {
  const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(20_000), ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }).catch(() => null)
  if (!res) throw new Error(`${new URL(url).host} does not answer.`)
  const j = await res.json().catch(() => null)
  if (!res.ok || !j) throw new Error(typeof j?.message === 'string' ? j.message.slice(0, 200) : `${new URL(url).host} could not answer.`)
  return j
}
const line = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
export async function readOffer(url: string): Promise<Offer> {
  const j = await ask(url)
  const host = new URL(url).host
  const links = Array.isArray(j.links?.actions) ? j.links.actions : null
  const choices = links
    ? links.flatMap((a: any) => {
        // one that wants something typed in has to be opened on its own site
        if (typeof a?.href !== 'string' || a.parameters?.length || /[{}]/.test(a.href)) return []
        const to = new URL(a.href, url)
        return to.origin === new URL(url).origin && fine(to.href) ? [{ label: line(a.label, 40) || 'Go on', url: to.href }] : []
      }).slice(0, 6)
    : [{ label: line(j.label, 40) || 'Go on', url }]
  return { host, title: line(j.title ?? j.label, 90) || host, text: line(j.description, 260), choices }
}
export async function lockLink(clavis: Clavis, url: string, wallet: string): Promise<{ message: string; transaction: Uint8Array; outcome: LockOutcome<Uint8Array> }> {
  const j = await ask(url, { account: wallet })
  if (typeof j.transaction !== 'string') throw new Error(`${new URL(url).host} sent no transaction.`)
  const bytes = fromBase64(j.transaction)
  const t = parseTransaction(bytes)
  if (!t.accounts.slice(0, t.signerCount).includes(wallet)) throw new Error('This transaction does not ask for your signature.')
  const outcome = await clavis.lock(bytes)
  return { message: line(j.message, 200), transaction: outcome.ok ? outcome.transaction : bytes, outcome }
}
