/* A wallet for the tests, put into pages the way Phantom's extension does it: an object with functions of its own on the window
 * that cannot be replaced, a sealed Wallet Standard wallet with private fields, and an event that refuses to be stopped. It can
 * add instructions of its own before it signs, a compute limit in front and a Lighthouse check at the end. The key is a test key. */
import { ed25519 } from '@noble/curves/ed25519.js'
import { ComputeBudgetProgram, Keypair, PublicKey, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'

const pair = Keypair.fromSeed(new Uint8Array(__SEED__))
const LIGHTHOUSE = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')
const ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const bs58 = text => {
  let n = 0n
  for (const c of text) n = n * 58n + BigInt(ABC.indexOf(c))
  const hex = n.toString(16)
  return Uint8Array.from((hex.length % 2 ? `0${hex}` : hex).match(/../g), h => parseInt(h, 16))
}
const b64 = b => btoa(String.fromCharCode(...b))
const wallet = (window.__wallet = { address: pair.publicKey.toBase58(), got: [], signed: [], addsOwn: false })

function sign(tx) {
  const legacy = tx instanceof Transaction || !('version' in tx)
  let v = VersionedTransaction.deserialize(legacy ? tx.serialize({ requireAllSignatures: false, verifySignatures: false }) : tx.serialize())
  wallet.got.push(b64(v.serialize()))
  if (wallet.addsOwn && v.signatures.every(s => s.every(x => x === 0))) {
    const m = TransactionMessage.decompile(v.message)
    m.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5000 }))
    // AssertAccountInfo: the lamports of the wallet are at least 0
    m.instructions.push(new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: pair.publicKey, isSigner: false, isWritable: false }], data: new Uint8Array([5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4]) }))
    v = new VersionedTransaction(legacy ? m.compileToLegacyMessage() : m.compileToV0Message())
  }
  v.sign([pair])
  wallet.signed.push(b64(v.serialize()))
  return legacy ? Transaction.from(v.serialize()) : v
}

class Provider extends EventTarget {
  isPhantom = true
  publicKey = null
  connect = async () => ({ publicKey: (this.publicKey = pair.publicKey) })
  disconnect = async () => void (this.publicKey = null)
  signTransaction = async tx => sign(tx)
  signMessage = async text => ({ signature: ed25519.sign(text, pair.secretKey.slice(0, 32)), publicKey: pair.publicKey })
  signAllTransactions = async list => list.map(sign)
  signAndSendTransaction = async tx => (sign(tx), { signature: 'sent', publicKey: wallet.address })
  signAndSendAllTransactions = async list => (list.map(sign), { signatures: list.map(() => 'sent') })
  // the way in for plain data: base58 text of the message without signatures
  request = async ({ method, params }) => {
    if (method === 'connect') return this.connect()
    const read = text => VersionedTransaction.deserialize(new Uint8Array([1, ...new Uint8Array(64), ...bs58(text)]))
    if (method === 'signTransaction') return { signed: b64(sign(read(params.message)).serialize()) }
    if (method === 'signAllTransactions') return params.message.map(t => ({ signed: b64(sign(read(t)).serialize()) }))
    throw new Error('unknown method')
  }
  on() {}
  off() {}
}
class RegisterWalletEvent extends Event {
  #detail
  get detail() { return this.#detail }
  get type() { return 'wallet-standard:register-wallet' }
  constructor(f) { super('wallet-standard:register-wallet', { bubbles: false, cancelable: false, composed: false }); this.#detail = f }
  preventDefault() { throw new Error('preventDefault cannot be called') }
  stopImmediatePropagation() { throw new Error('stopImmediatePropagation cannot be called') }
  stopPropagation() { throw new Error('stopPropagation cannot be called') }
}
class StandardWallet {
  #provider
  #account = null
  get version() { return '1.0.0' }
  get name() { return 'Phantom' }
  get icon() { return 'data:image/svg+xml;base64,PHN2Zy8+' }
  get chains() { return ['solana:mainnet', 'solana:devnet'] }
  get accounts() { return this.#account ? [this.#account] : [] }
  get features() {
    return {
      'standard:connect': { version: '1.0.0', connect: async () => (await this.#provider.connect(), (this.#account = Object.freeze({ address: wallet.address, publicKey: pair.publicKey.toBytes(), chains: this.chains, features: ['solana:signTransaction'] })), { accounts: this.accounts }) },
      'standard:events': { version: '1.0.0', on: () => () => {} },
      'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signTransaction: this.#sign },
      'solana:signMessage': { version: '1.0.0', signMessage: async (...l) => Promise.all(l.map(async i => ({ signedMessage: i.message, signature: (await this.#provider.signMessage(i.message)).signature }))) },
      'solana:signAndSendTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signAndSendTransaction: async (...l) => (await this.#sign(...l), l.map(() => ({ signature: new Uint8Array(64) }))) },
    }
  }
  // like Phantom, the standard way in uses the object on the window
  #sign = async (...list) => {
    const out = []
    for (const i of list) {
      if (i.account !== this.#account) throw new Error('invalid account')
      out.push({ signedTransaction: (await this.#provider.signTransaction(VersionedTransaction.deserialize(i.transaction))).serialize() })
    }
    return out
  }
  constructor(p) { this.#provider = p; Object.freeze(this) }
}

const provider = new Provider()
Object.defineProperty(window, 'solana', { value: provider, writable: false })
Object.defineProperty(window, 'phantom', { value: {}, writable: false })
Object.defineProperty(window.phantom, 'solana', { value: provider, writable: false })
window.dispatchEvent(new Event('phantom#initialized'))
const standard = new StandardWallet(provider)
const give = api => api.register(standard)
window.dispatchEvent(new RegisterWalletEvent(give))
window.addEventListener('wallet-standard:app-ready', e => give(e.detail))
