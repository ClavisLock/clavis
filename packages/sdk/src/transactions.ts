import { concat, parseMessage, serializeTransaction } from '@clavis/core'

/** Every form in which Solana libraries hold a transaction. */
export type AnyTransaction = Uint8Array | WireTransaction | ObjectTransaction
/** `@solana/kit`: a compiled transaction. */
export interface WireTransaction {
  messageBytes: ArrayLike<number> & Iterable<number>
  signatures: Readonly<Record<string, unknown>>
}
/** `@solana/web3.js`: `Transaction` and `VersionedTransaction`. */
export interface ObjectTransaction {
  serialize(options?: any): Uint8Array
}

export interface Opened<T> {
  bytes: Uint8Array
  /** Gives the changed bytes back in the form they came in. */
  back(bytes: Uint8Array): T
}

const isWire = (t: any): t is WireTransaction => t?.messageBytes instanceof Uint8Array && typeof t.signatures === 'object' && t.signatures !== null

export function openTransaction<T extends AnyTransaction>(tx: T): Opened<T> {
  if (tx instanceof Uint8Array) return { bytes: new Uint8Array(tx), back: b => b as T }
  if (isWire(tx)) {
    const message = Uint8Array.from(tx.messageBytes)
    const signers = Object.keys(tx.signatures)
    const given = signers.map(s => (tx.signatures[s] instanceof Uint8Array ? (tx.signatures[s] as Uint8Array) : new Uint8Array(64)))
    const v1 = message[0] === 129
    const bytes = v1 ? concat(message, ...given) : concat(new Uint8Array([signers.length]), ...given, message)
    return {
      bytes,
      back(b) {
        const same = b.length === bytes.length && b.every((x, i) => x === bytes[i])
        if (same) return tx
        const cut = 64 * signers.length
        // signers never change, only the message around them does
        const next = (b[0]! & 128) !== 0 ? b.slice(0, b.length - cut) : b.slice(1 + cut)
        return Object.freeze({ ...tx, messageBytes: next, signatures: Object.freeze(Object.fromEntries(signers.map(s => [s, null]))) }) as unknown as T
      },
    }
  }
  if (typeof (tx as ObjectTransaction)?.serialize === 'function') {
    const kind = (tx as any).constructor
    // the legacy class refuses to write itself without signatures unless told otherwise, the versioned one takes no options
    const legacy = typeof kind?.from === 'function' && typeof kind?.deserialize !== 'function'
    const bytes = new Uint8Array(legacy ? (tx as ObjectTransaction).serialize({ requireAllSignatures: false, verifySignatures: false }) : (tx as ObjectTransaction).serialize())
    return {
      bytes,
      back(b) {
        const next = legacy ? kind.from(b) : kind.deserialize(b)
        if (legacy && (tx as any).lastValidBlockHeight !== undefined) next.lastValidBlockHeight = (tx as any).lastValidBlockHeight
        return next as T
      },
    }
  }
  throw new TypeError('This is not a Solana transaction. Give the bytes, a web3.js transaction or a compiled kit transaction.')
}

/** A message without signatures, as some signers use it, turned into whole transaction bytes. */
export const messageToTransaction = (message: Uint8Array): Uint8Array => serializeTransaction(parseMessage(message))
