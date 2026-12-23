/* A small site for the tests. It finds wallets like any other site and asks them to sign what the test tells it to. */
import { Transaction, VersionedTransaction } from '@solana/web3.js'

const found = []
const api = Object.freeze({ register: (...w) => (found.push(...w), () => {}) })
window.addEventListener('wallet-standard:register-wallet', e => e.detail(api))
window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }))
const bytes = t => Uint8Array.from(atob(t), c => c.charCodeAt(0))
const b64 = b => btoa(String.fromCharCode(...b))
const kind = (form, t) => (form === 'legacy' ? Transaction.from(bytes(t)) : VersionedTransaction.deserialize(bytes(t)))
const out = t => ({ class: typeof t.compileMessage === 'function' ? 'Transaction' : 'VersionedTransaction', signed: b64(t.serialize({ requireAllSignatures: false, verifySignatures: false })) })

window.site = {
  wallets: () => found.map(w => ({ name: w.name, version: w.version, chains: w.chains, features: Object.keys(w.features) })),
  one: async (form, t) => out(await window.phantom.solana.signTransaction(kind(form, t))),
  send: async (form, t) => window.solana.signAndSendTransaction(kind(form, t)),
  all: async (form, list) => (await window.solana.signAllTransactions(list.map(t => kind(form, t)))).map(out),
  request: async (method, text) => window.phantom.solana.request({ method, params: { message: text } }),
  async standard(t, chain = 'solana:mainnet') {
    const w = found.find(x => x.name === 'Phantom')
    const { accounts } = await w.features['standard:connect'].connect()
    const [r] = await w.features['solana:signTransaction'].signTransaction({ transaction: bytes(t), account: accounts[0], chain })
    return { signed: b64(r.signedTransaction) }
  },
}
/** Starts and keeps the outcome, because a window of the extension may come in between. */
window.start = (name, ...args) => {
  window.outcome = null
  window.site[name](...args).then(value => (window.outcome = { ok: true, value }), e => (window.outcome = { ok: false, code: e.code, message: e.message }))
}
