import {
  type AppCode, type Approval, type ApprovedSettings, compareAllSettings, readSettings, settingLabel, settingText, type SettingChange, type AppStatus, type AppState, type CheckedApp, checkTransaction, compareApproval, convertToV1, lockFor, type LockResult, type LockRule, type LockStop, lockTransaction, makeApproval, measureSlotMs,
  parseApproval, parseTransaction, defaultNodes, readCode, readCodeFromTwo, readStates, readStop, Rpc, type TeamPin, type TransactionReport, verifyTeam,
} from '@clavis/core'
import { ClavisApi } from './api.js'
import { type AnyTransaction, openTransaction } from './transactions.js'

/** Where approvals are kept. They belong to the user, so this is never our server. */
export interface ApprovalStore {
  read(): Approval[] | Promise<Approval[]>
  write(approvals: Approval[]): void | Promise<void>
}

export function memoryStore(approvals: Approval[] = []): ApprovalStore {
  let list = approvals.map(parseApproval)
  return { read: () => list, write: next => void (list = next) }
}

export interface ClavisOptions {
  /** Your Solana node, or several. The first one is asked, the others when it does not answer. CLAVIS_NODE in the environment does the same. */
  node?: string | string[]
  /** Where approvals are kept. In memory when you leave it out. `clavis-sdk/node` has one that uses `clavis.lock`. */
  store?: ApprovalStore
  /** Address of the Clavis engine, only used to read what changed. CLAVIS_API in the environment does the same. */
  api?: string | ClavisApi
  /** Ids of team locks whose approvals count too. */
  teams?: string[]
  fetch?: typeof fetch
}

export interface LockChoice {
  /** `refuse`: no transaction when it can reach an app you have not approved. `allow`: lock the others and name it in `notLocked`. */
  unapproved?: 'refuse' | 'allow'
  /** Turn the transaction into version 1, which has more room, when the lock does not fit. Your wallet has to support it. */
  allowV1?: boolean
  /**
   * What to do when the lock on the code fits but the one on the settings does not. `refuse`: no transaction. `code-only`: lock the code
   * and say so in `settings`. The settings were compared right before in both cases.
   */
  settings?: 'refuse' | 'code-only'
}

export type LockOutcome<T> =
  | { ok: true; transaction: T; locked: string[]; notLocked: string[]; /** Settings accounts the transaction checks, and whether some had to be left out. */ settings: { locked: string[]; leftOut: boolean }; addedBytes: number; size: number; sizeLimit: number; report: TransactionReport }
  /** The transaction can reach apps that nobody approved. */
  | { ok: false; code: 'not-approved'; apps: string[]; message: string; report: TransactionReport }
  /** An approved app is not the one that was approved any more. The transaction would fail. */
  | { ok: false; code: 'changed'; apps: CheckedApp[]; message: string; report: TransactionReport }
  | { ok: false; code: 'already-signed' | 'too-big' | 'too-many' | 'nothing-to-lock' | 'unreadable'; message: string; report: TransactionReport | null }

const short = (a: string) => `${a.slice(0, 4)}...${a.slice(-4)}`
const MESSAGE = {
  'already-signed': 'Somebody signed this transaction already, so nothing can be added to it.',
  'nothing-to-lock': 'No app in this transaction can be changed, or none of them is approved, so there is nothing to lock.',
} as const

/** One changed setting in words: "trade fee was 0.3%, now 5%". */
export function describeSetting(c: SettingChange): string {
  if (!c.name) return c.to === null ? `${c.of} is gone` : `${c.of} is different`
  const say = (v: string | null) => (c.type === 'pubkey' && v && v.length > 20 && !settingText(c, v).includes(' ') && settingText(c, v) !== 'nobody' ? short(v) : settingText(c, v))
  return `${settingLabel(c.name)} was ${say(c.from)}, now ${say(c.to)}`
}

export function describeStatus(s: AppStatus): string {
  switch (s.status) {
    case 'same':
      return 'The code is the one you approved.'
    case 'accepted':
      return 'The code is newer, and has been live as long as you asked for.'
    case 'changed':
      return 'The code changed since you approved it.'
    case 'waiting':
      return 'The code changed, and has not been live as long as you asked for.'
    case 'key-moved':
      return s.now === null ? 'The upgrade key was removed since you approved the app.' : 'The upgrade key moved since you approved the app.'
    case 'expired':
      return 'Your approval has run out.'
    case 'settings':
      return s.changes.length ? `A setting changed since you approved it: ${s.changes.slice(0, 3).map(describeSetting).join('; ')}${s.changes.length > 3 ? ` and ${s.changes.length - 3} more` : ''}.` : 'This transaction uses settings of the app that you have not approved.'
    case 'closed':
      return 'The app was closed.'
  }
}

export class Clavis {
  readonly rpc: Rpc
  readonly api: ClavisApi
  readonly store: ApprovalStore
  private readonly nodes: string[]
  private readonly teams: string[]
  private readonly pins = new Map<string, TeamPin>()
  private slotMs: { at: number; value: number | undefined } | null = null
  private readonly fetch: typeof fetch | undefined

  constructor(options: ClavisOptions = {}) {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
    const named = options.node ? [options.node].flat() : (env.CLAVIS_NODE ?? '').split(',').map(s => s.trim()).filter(Boolean)
    this.fetch = options.fetch
    this.api = options.api instanceof ClavisApi ? options.api : new ClavisApi(options.api ?? (env.CLAVIS_API || undefined), options.fetch)
    this.nodes = named.length ? named : defaultNodes(this.api.address)
    this.rpc = new Rpc(this.nodes, options.fetch ? { fetch: options.fetch } : {})
    this.store = options.store ?? memoryStore()
    this.teams = options.teams ?? []
  }

  /** Reads the code an app runs right now and hashes it. With two or more nodes, a second one has to agree on the version and the key. */
  look(program: string): Promise<AppCode> {
    const more = this.fetch ? { fetch: this.fetch } : {}
    return this.nodes.length > 1 ? readCodeFromTwo(new Rpc(this.nodes[0]!, more), new Rpc(this.nodes[1]!, more), program) : readCode(this.rpc, program)
  }

  async approvals(): Promise<Approval[]> {
    return (await this.store.read()).map(parseApproval)
  }

  /**
   * Approves an app as it is right now. Call this only after a person has said yes.
   * Pass what they were shown as `seen`. If the app changed since then, this fails.
   * With `settings: true` its fees, limits, admin keys and price feeds are approved too, where they can be read. Left out, an app whose
   * settings were approved before keeps that.
   */
  async approve(program: string, options: { rule?: LockRule; expiresAt?: number; name?: string; seen?: { slot: number; codeHash: string }; settings?: boolean | ApprovedSettings | null } = {}): Promise<Approval> {
    const app = await this.look(program)
    if (options.seen && (options.seen.slot !== app.slot || options.seen.codeHash !== app.codeHash)) throw new Error('The app changed after it was shown. Look at it again before you approve it.')
    const { settings, ...rest } = options
    const had = (await this.approvals()).find(a => a.program === program)?.settings
    const approval = makeApproval(app, { ...rest, settings: settings === true || (settings === undefined && had) ? await this.settings(program) : settings || null })
    await this.store.write([...(await this.approvals()).filter(a => a.program !== program), approval])
    return approval
  }

  /**
   * The settings of an app as they are right now, ready for an approval. The engine says where they are, the values come from your
   * node. null when the app has none that can be read. Fails when the engine does not answer, or when it
   * is still reading an app it never saw after `waitSeconds`.
   */
  async settings(program: string, options: { waitSeconds?: number } = {}): Promise<ApprovedSettings | null> {
    const end = Date.now() + (options.waitSeconds ?? 20) * 1000
    for (;;) {
      const map = await this.api.settings(program)
      if (map.state === 'ready') return readSettings(this.rpc, program, map)
      if (map.state === 'none') return null
      if (Date.now() + 2000 > end) throw new Error('The settings of this app are still being read. Try again in a minute.')
      await new Promise(r => setTimeout(r, 2000))
    }
  }

  async remove(program: string): Promise<boolean> {
    const list = await this.approvals()
    const next = list.filter(a => a.program !== program)
    if (next.length === list.length) return false
    await this.store.write(next)
    return true
  }

  /** Approvals of the team locks, checked from their first signature on. */
  async teamApprovals(): Promise<Approval[]> {
    const out: Approval[] = []
    for (const id of this.teams) {
      const { body, pin } = verifyTeam(id, await this.api.team(id), this.pins.get(id))
      this.pins.set(id, pin)
      if (body.closed) throw new Error(`The team lock "${body.name}" was closed by a member.`)
      out.push(...body.approvals)
    }
    return out
  }

  private async all(): Promise<Approval[]> {
    return [...(await this.approvals()), ...(await this.teamApprovals())]
  }

  private async speed(approvals: Approval[]): Promise<number | undefined> {
    if (!approvals.some(a => a.rule.code === 'wait')) return undefined
    if (!this.slotMs || Date.now() - this.slotMs.at > 600_000) this.slotMs = { at: Date.now(), value: await measureSlotMs(this.rpc) }
    return this.slotMs.value
  }

  /** Compares every approval with the chain. */
  async check(): Promise<{ approval: Approval; state: AppState; status: AppStatus; message: string }[]> {
    const list = await this.all()
    if (!list.length) return []
    const [states, slot, slotMs, settings] = await Promise.all([readStates(this.rpc, [...new Set(list.map(a => a.program))]), this.rpc.call<number>('getSlot', [{ commitment: 'confirmed' }]), this.speed(list), compareAllSettings(this.rpc, list)])
    return list.map(approval => {
      const found = settings.get(approval)
      const state: AppState = { ...states.get(approval.program)!, ...(found ? { settings: found } : {}) }
      const status = compareApproval(approval, state, { slot, ...(slotMs ? { slotMs } : {}) })
      return { approval, state, status, message: describeStatus(status) }
    })
  }

  /** Lists every app a transaction can reach and compares them with the approvals. Changes nothing. */
  async inspect(transaction: AnyTransaction): Promise<TransactionReport> {
    const list = await this.all()
    const slotMs = await this.speed(list)
    return checkTransaction(this.rpc, parseTransaction(openTransaction(transaction).bytes), list, slotMs ? { slotMs } : {})
  }

  /**
   * Adds the lock to a transaction that is not signed yet. The answer is either a transaction with every check in it, in the
   * form you gave, or a reason why not. There is no half locked transaction.
   */
  async lock<T extends AnyTransaction>(transaction: T, options: LockChoice = {}): Promise<LockOutcome<T>> {
    let opened, tx
    try {
      opened = openTransaction(transaction)
      tx = parseTransaction(opened.bytes)
    } catch (e) {
      return { ok: false, code: 'unreadable', message: `This transaction could not be read: ${e instanceof Error ? e.message : 'unknown form'}.`, report: null }
    }
    const list = await this.all()
    const slotMs = await this.speed(list)
    const report = await checkTransaction(this.rpc, tx, list, slotMs ? { slotMs } : {})
    if (report.stopped.length)
      return { ok: false, code: 'changed', apps: report.stopped, message: report.stopped.map(a => `${a.approval!.name ?? short(a.program)}: ${describeStatus(a.status!)}`).join(' '), report }
    if (report.unapproved.length && options.unapproved !== 'allow')
      return { ok: false, code: 'not-approved', apps: report.unapproved, message: `Not approved: ${report.unapproved.map(short).join(', ')}.`, report }
    const locks = report.apps.flatMap(a => (a.approval ? [lockFor(a.approval, a.state, slotMs)] : []))
    let r: LockResult = lockTransaction(opened.bytes, locks, { tables: report.tables })
    if (!r.ok && r.code === 'too-big' && options.allowV1) {
      const wider = convertToV1(tx, report.tables)
      if (wider) r = lockTransaction(wider, locks)
    }
    let leftOut = false
    if (!r.ok && (r.code === 'too-big' || r.code === 'too-many') && options.settings === 'code-only' && locks.some(l => l.settings)) {
      const code = lockTransaction(opened.bytes, locks.map(({ settings: _, ...l }) => l), { tables: report.tables })
      if (code.ok) {
        r = code
        leftOut = true
      }
    }
    if (r.ok) return { ok: true, transaction: opened.back(r.transaction), locked: r.locked, notLocked: report.unapproved, settings: { locked: r.settings, leftOut }, addedBytes: r.addedBytes, size: r.size, sizeLimit: r.sizeLimit, report }
    const message =
      r.code === 'too-big' ? `The lock needs ${r.missingBytes} bytes more than this transaction has room for.` : r.code === 'too-many' ? `The lock would need more than ${r.limit} ${r.what}.` : r.code === 'unreadable' ? `This transaction could not be read: ${r.reason}.` : MESSAGE[r.code]
    return { ok: false, code: r.code, message, report }
  }

  /** After a transaction failed: was it the lock, and which rule? Any other failure gives null. */
  async whyStopped(error: unknown, transaction: AnyTransaction): Promise<(LockStop & { message: string }) | null> {
    const list = await this.all()
    const tx = parseTransaction(openTransaction(transaction).bytes)
    const stop = readStop(error, tx, list.map(a => lockFor(a)))
    if (!stop) return null
    const name = stop.program ? (list.find(a => a.program === stop.program)?.name ?? short(stop.program)) : 'an app'
    const text = { code: `The lock stopped this transaction. ${name} runs other code than you approved.`, settings: `The lock stopped this transaction. A setting of ${name} is not the one you approved.`, key: `The lock stopped this transaction. The upgrade key of ${name} is not the one you approved.`, wait: 'The lock stopped this transaction. The new code has not been live as long as you asked for.', 'time-limit': 'The lock stopped this transaction. An approval has run out.' }
    return { ...stop, message: text[stop.reason] }
  }
}

export class NotLockedError extends Error {
  override name = 'NotLockedError'
  constructor(readonly outcome: Extract<LockOutcome<unknown>, { ok: false }>) {
    super(outcome.message)
  }
}

/**
 * Wraps the function that signs. What it signs is locked first. When that is not possible it throws and nothing is signed.
 * Works for wallets, for servers and for AI agents that hold a key.
 */
export function withLock<T extends AnyTransaction, R>(clavis: Clavis, sign: (transaction: T) => Promise<R>, options?: LockChoice): (transaction: T) => Promise<R> {
  return async transaction => {
    const r = await clavis.lock(transaction, options)
    if (!r.ok) throw new NotLockedError(r)
    return sign(r.transaction)
  }
}
