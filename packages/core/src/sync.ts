import { ed25519 } from '@noble/curves/ed25519'
import { hkdf } from '@noble/hashes/hkdf'
import { sha256 } from '@noble/hashes/sha2'
import { type Approval } from './approvals.js'
import { canonical } from './canonical.js'
import { fromBase64, fromHex, toBase64, toHex } from './bytes.js'
import { parseLockFile, writeLockFile } from './lockfile.js'

/**
 * One list of approvals on several devices. They share a secret that travels from screen to camera and never to a server. From it comes
 * a key that closes the list and a key that signs it. The server keeps a box it cannot open, and can neither change it nor make one up.
 */
export interface SyncBox {
  /** Goes up with every change. A device never takes a lower one than it has seen. */
  seq: number
  /** The closed list in base64. Empty: sharing was ended. */
  box: string
  /** Ed25519 over the id, the number and the box, in hex. */
  signature: string
}
/** What one device remembers between two rounds. */
export interface SyncState {
  /** The list as it was when this device and the box last agreed. */
  base: Approval[]
  seq: number
}

export class SyncError extends Error {
  override name = 'SyncError'
}

export const MAX_SYNC_BOX = 2_000_000
const PAGE = '/app/link'
/** The list is filled up to whole blocks, so its length does not say how many apps are on it. */
const BLOCK = 4096
const enc = new TextEncoder()

const signed = (id: string, seq: number, box: string) => enc.encode(`clavis sync 1\n${id}\n${seq}\n${toHex(sha256(enc.encode(box)))}`)

/** For the server and for every device: did the owner of this list make this box? */
export function verifySyncBox(id: string, b: SyncBox): boolean {
  try {
    return /^[0-9a-f]{64}$/.test(id) && Number.isSafeInteger(b.seq) && b.seq > 0 && typeof b.box === 'string' && /^[0-9a-f]{128}$/.test(b.signature) && ed25519.verify(fromHex(b.signature), signed(id, b.seq, b.box), fromHex(id))
  } catch {
    return false
  }
}

const url64 = (b: Uint8Array) => toBase64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export class SyncKey {
  /** Names the list on the server. It is the public half of the signing key. */
  readonly id: string
  private readonly seed: Uint8Array
  private readonly lock: Uint8Array

  constructor(private readonly secret: Uint8Array) {
    if (secret.length !== 32) throw new SyncError('That is not a Clavis code.')
    this.seed = hkdf(sha256, secret, undefined, 'clavis sync sign', 32)
    this.lock = hkdf(sha256, secret, undefined, 'clavis sync lock', 32)
    this.id = toHex(ed25519.getPublicKey(this.seed))
  }
  static create = () => new SyncKey(crypto.getRandomValues(new Uint8Array(32)))

  /** Whoever has this code can read and change the list. */
  get code(): string {
    return url64(this.secret)
  }
  /** The code behind the # is never sent to a server by a browser. */
  link = (site: string) => `${site}${PAGE}#${this.code}`

  /** Reads the code, alone or in its link. */
  static parse(text: string): SyncKey {
    const code = /^(?:https?:\/\/[^\s#]+#)?([A-Za-z0-9_-]{43})$/.exec(text.trim())?.[1]
    if (!code) throw new SyncError('That is not a Clavis code.')
    const bytes = fromBase64(code.replace(/-/g, '+').replace(/_/g, '/') + '=')
    const key = new SyncKey(bytes)
    if (key.code !== code) throw new SyncError('That is not a Clavis code.')
    return key
  }

  private key = () => crypto.subtle.importKey('raw', new Uint8Array(this.lock), 'AES-GCM', false, ['encrypt', 'decrypt'])
  private extra = (seq: number) => enc.encode(`${this.id}\n${seq}`)
  private sign = (seq: number, box: string): SyncBox => ({ seq, box, signature: toHex(ed25519.sign(signed(this.id, seq, box), this.seed)) })

  async close(list: Approval[], seq: number): Promise<SyncBox> {
    const text = enc.encode(writeLockFile({ apps: list }))
    const full = new Uint8Array(Math.ceil(text.length / BLOCK) * BLOCK).fill(32)
    full.set(text)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: this.extra(seq) }, await this.key(), full))
    const box = toBase64(new Uint8Array([...iv, ...body]))
    if (box.length > MAX_SYNC_BOX) throw new SyncError('This list is too long to be shared.')
    return this.sign(seq, box)
  }
  /** null when sharing was ended. */
  async open(b: SyncBox): Promise<Approval[] | null> {
    if (!verifySyncBox(this.id, b)) throw new SyncError('The shared list did not pass the check, so it was not used.')
    if (!b.box) return null
    const all = fromBase64(b.box)
    let text: string
    try {
      text = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: this.extra(b.seq) }, await this.key(), all.slice(12)))
    } catch {
      throw new SyncError('The shared list could not be opened.')
    }
    return parseLockFile(text).apps
  }
  /** Ends sharing for every device. */
  end = (seq: number): SyncBox => this.sign(seq, '')
}

/**
 * Brings two lists together. `base` is what both had before. A change on one side counts. When both sides changed the same app, the
 * later approval counts, and an app that was taken off stays off unless it was approved again since.
 */
export function mergeApprovals(base: Approval[], mine: Approval[], theirs: Approval[]): Approval[] {
  const [b, m, t] = [base, mine, theirs].map(l => new Map(l.map(a => [a.program, a]))) as [Map<string, Approval>, Map<string, Approval>, Map<string, Approval>]
  const same = (x?: Approval, y?: Approval) => (x && y ? canonical(x) === canonical(y) : x === y)
  const out: Approval[] = []
  for (const p of [...new Set([...m.keys(), ...t.keys()])].sort()) {
    const [was, x, y] = [b.get(p), m.get(p), t.get(p)]
    let keep: Approval | undefined
    if (same(x, y) || same(y, was)) keep = x
    else if (same(x, was)) keep = y
    else if (x && y) keep = x.approvedAt > y.approvedAt ? x : y
    else keep = (x ?? y)!.approvedAt > (was?.approvedAt ?? 0) ? (x ?? y) : undefined
    if (keep) out.push(keep)
  }
  return out
}
export const sameApprovals = (a: Approval[], b: Approval[]): boolean => writeLockFile({ apps: a }) === writeLockFile({ apps: b })

/** Where the boxes are kept. */
export interface SyncServer {
  /** null: there is no list with this id. Without a box: nothing newer than `after`. */
  readSync(id: string, after?: number): Promise<SyncBox | { seq: number } | null>
  /** false: somebody else saved in the meantime. */
  saveSync(id: string, box: SyncBox): Promise<boolean>
}

/** One round: reads the shared list, brings both together and saves what is new. Returns null when sharing was ended on another device. */
export async function syncApprovals(server: SyncServer, key: SyncKey, state: SyncState, mine: Approval[]): Promise<(SyncState & { list: Approval[] }) | null> {
  for (let i = 0; i < 5; i++) {
    const got = await server.readSync(key.id, state.seq)
    if (got && got.seq < state.seq) throw new SyncError('The server sent an older list than this device has seen, so it was not used.')
    let theirs = state.base
    if (got && 'box' in got) {
      const opened = await key.open(got)
      if (!opened) return null
      theirs = opened
    } else if (got && got.seq > state.seq) throw new SyncError('The shared list could not be read.')
    const seq = got?.seq ?? state.seq
    const list = mergeApprovals(state.base, mine, theirs)
    if (got && sameApprovals(list, theirs)) return { base: list, seq, list }
    if (await server.saveSync(key.id, await key.close(list, seq + 1))) return { base: list, seq: seq + 1, list }
  }
  throw new SyncError('Another device is saving right now. Try again in a moment.')
}
