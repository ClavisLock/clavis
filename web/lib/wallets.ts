'use client'
import { base58encode, toBase64 } from 'clavis-sdk'
import { rpc } from './client'

/** Finds wallets in the page: every wallet that follows the Wallet Standard, and Phantom's own older way. No wallet library. */

export interface Wallet {
  name: string
  icon: string | null
  connect(quiet?: boolean): Promise<string>
  disconnect(): Promise<void>
  /** Signs a text. Returns the signature in base64. */
  signText(text: string): Promise<string>
  /** Asks the person to sign, and sends it. Returns the signature in base58. */
  send(transaction: Uint8Array): Promise<string>
  onChange(f: (address: string | null) => void): () => void
}

interface StandardAccount {
  address: string
  chains: readonly string[]
}
interface StandardWallet {
  name: string
  icon: string
  chains: readonly string[]
  accounts: readonly StandardAccount[]
  features: Record<string, any>
}
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))

function fromStandard(w: StandardWallet): Wallet {
  const account = () => w.accounts.find(a => a.chains.some(c => c.startsWith('solana:')))
  return {
    name: w.name,
    icon: /^data:image\//.test(w.icon) ? w.icon : null,
    async connect(quiet) {
      await w.features['standard:connect'].connect(quiet ? { silent: true } : undefined)
      const a = account()
      if (!a) throw new Error('The wallet did not share an address.')
      return a.address
    },
    disconnect: async () => void (await w.features['standard:disconnect']?.disconnect()),
    async signText(text) {
      const a = account()
      const f = w.features['solana:signMessage']
      if (!a || !f) throw new Error('This wallet cannot sign a text.')
      const [r] = await f.signMessage({ account: a, message: new TextEncoder().encode(text) })
      return b64(r.signature)
    },
    async send(transaction) {
      const a = account()
      if (!a) throw new Error('The wallet did not share an address.')
      const both = w.features['solana:signAndSendTransaction']
      if (both) return base58encode((await both.signAndSendTransaction({ account: a, transaction, chain: 'solana:mainnet' }))[0].signature)
      const only = w.features['solana:signTransaction']
      if (!only) throw new Error('This wallet cannot sign transactions.')
      const [r] = await only.signTransaction({ account: a, transaction, chain: 'solana:mainnet' })
      return rpc().call<string>('sendTransaction', [toBase64(r.signedTransaction), { encoding: 'base64' }])
    },
    onChange: f => w.features['standard:events']?.on('change', () => f(account()?.address ?? null)) ?? (() => {}),
  }
}

function fromPhantom(p: any): Wallet {
  return {
    name: 'Phantom',
    icon: null,
    connect: async quiet => (await p.connect(quiet ? { onlyIfTrusted: true } : undefined)).publicKey.toString(),
    disconnect: () => p.disconnect(),
    signText: async text => b64((await p.signMessage(new TextEncoder().encode(text), 'utf8')).signature),
    send: () => Promise.reject(new Error('This version of Phantom is too old for that. Update it and try again.')),
    onChange(f) {
      const g = (k: any) => f(k ? k.toString() : null)
      p.on?.('accountChanged', g)
      return () => p.off?.('accountChanged', g)
    },
  }
}

const found = new Map<string, Wallet>()
const listeners = new Set<() => void>()
let list: Wallet[] = []
let started = false

function add(...all: StandardWallet[]) {
  for (const w of all)
    if (w?.features?.['standard:connect'] && w.chains?.some(c => c.startsWith('solana:'))) found.set(w.name, fromStandard(w))
  update()
  return () => {}
}
function update() {
  const p = (window as any).phantom?.solana ?? ((window as any).solana?.isPhantom ? (window as any).solana : null)
  if (p && !found.has('Phantom')) found.set('Phantom', fromPhantom(p))
  list = [...found.values()].sort((a, b) => Number(b.name === 'Phantom') - Number(a.name === 'Phantom') || a.name.localeCompare(b.name))
  listeners.forEach(l => l())
}
export function start() {
  if (started) return
  started = true
  const register = Object.freeze({ register: add })
  addEventListener('wallet-standard:register-wallet', ((e: CustomEvent) => e.detail(register)) as EventListener)
  dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: register }))
  update()
  addEventListener('load', update)
}
export const wallets = () => list
export function subscribe(f: () => void) {
  listeners.add(f)
  return () => void listeners.delete(f)
}

/** Opens this page inside Phantom on a phone, where a wallet exists. On a computer it opens Phantom's download page. */
export function withoutWallet() {
  const phone = matchMedia('(pointer: coarse)').matches && /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)
  if (phone) location.href = `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`
  else window.open('https://phantom.com/download', '_blank', 'noopener')
}
