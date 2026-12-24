import { createHash } from 'node:crypto'
import { addressBytes, base58decode, base58encode, findProgramAddress, UPGRADEABLE_LOADER } from '@clavis/core'
import * as kit from '@solana/kit'
import { FailedTransactionMetadata, LiteSVM } from 'litesvm'
import { keysOf, type NodeTransaction, type TokenBalance } from '../chain/loader-tx.ts'

/*
 * Runs one real transaction on two versions of an app's code, in a small local Solana, with the same accounts and the same clock.
 * Nothing here touches the network and no program file is ever run anywhere else.
 */

export interface AccountCopy {
  address: string
  lamports: bigint
  owner: string
  executable: boolean
  data: Uint8Array
}

export interface ReplayInput {
  program: string
  tx: NodeTransaction
  accounts: AccountCopy[]
  /** Code of every other upgradeable app in the transaction. */
  codes: { program: string; code: Uint8Array }[]
  /** The two versions of the app. */
  before: Uint8Array
  after: Uint8Array
  slot: number
  time: number
}

export interface RunResult {
  ok: boolean
  error: string | null
  compute: number
  /** Token amounts that moved, by account, only where they moved. */
  tokens: Record<string, string>
  /** What the people who signed paid and received. Coins of Solana itself have the mint "SOL". */
  moves?: Move[]
  /** The app that refused first, when one did. */
  by?: string
}
export interface Move {
  owner: string
  mint: string
  /** In the smallest unit. Below zero was paid, above zero was received. */
  amount: string
  decimals: number
}

export interface ReplayResult {
  signature: string
  instruction: string
  /** `whole`: the whole transaction ran. `part`: only what this app itself does in it. */
  mode: 'whole' | 'part'
  before: RunResult
  after: RunResult
  /** true: every account ended up the same. null: one of the two did not run. */
  same: boolean | null
  /** For accounts whose amount moved in both runs but not by the same number. */
  differences: { account: string; mint: string; mine: boolean; before: string; after: string }[]
  /** The pools were set back to the amounts they held right before the real transaction, because the price had moved on since. */
  rewound?: boolean
}

/** Why a transaction could not be tried. Shown to people as a sentence, never as a result. */
export type NoRun = 'large' | 'not-called' | 'price' | 'time' | 'accounts' | 'flash' | 'changing' | 'refused'
export interface Outcome {
  result: ReplayResult | null
  why: NoRun | null
  error: string | null
}

const SYSTEM = '11111111111111111111111111111111'
const TOKENS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']
const ASSOCIATED = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const WSOL = 'So11111111111111111111111111111111111111112'
const PAYER = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'
const EVENT_TAG = 'e445a52e51cb9a1d'
const BUDGET = 'ComputeBudget111111111111111111111111111111'
/** Set the limit to 1,400,000 units, the most a transaction may have. */
const FULL_LIMIT = Uint8Array.of(2, 0xc0, 0x5c, 0x15, 0x00)
const LOCAL_FUNDS = 10n ** 15n

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const isTokenAccount = (a: AccountCopy | undefined) => !!a && TOKENS.includes(a.owner) && (a.data.length === 165 || (a.data.length > 165 && a.data[165] === 2))
const isMint = (a: AccountCopy | undefined) => !!a && TOKENS.includes(a.owner) && (a.data.length === 82 || (a.data.length > 165 && a.data[165] === 1))
const amountOf = (d: Uint8Array) => dv(d).getBigUint64(64, true)
const isSysvar = (x: string) => x.startsWith('Sysvar')

export interface Step {
  program: string
  accounts: { address: string; signer: boolean; writable: boolean }[]
  data: Uint8Array
}

/** Moves nothing from the local payer to itself. */
const NOTHING: Step = { program: SYSTEM, accounts: [PAYER, PAYER].map(address => ({ address, signer: true, writable: true })), data: Uint8Array.of(2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0) }
/** Programs every app uses for plain steps such as opening a token account. */
const PLAIN = new Set([BUDGET, SYSTEM, ASSOCIATED, ...TOKENS])

/**
 * Apps can look at the other instructions by their place in the transaction: a flash loan names the place of its borrow.
 * So an instruction that cannot run as it was is swapped for one that does nothing, and never left out.
 */
function inPlace(s: Step): Step {
  if (s.program === BUDGET) {
    if (s.data[0] === 2) return { ...s, data: FULL_LIMIT }
    if (s.data[0] === 3) return { ...s, data: Uint8Array.of(3, 0, 0, 0, 0, 0, 0, 0, 0) }
    return s
  }
  // a used up nonce cannot be advanced again
  if (s.program === SYSTEM && s.data.length >= 4 && dv(s.data).getUint32(0, true) === 4)
    return NOTHING
  return s
}

/** Every instruction at its own place. With an app given, what other apps did there is left empty. */
export const stepsInPlace = (steps: Step[], only: string | null) => steps.map(s => (only === null || s.program === only || PLAIN.has(s.program) ? inPlace(s) : NOTHING))

export const replay = (input: ReplayInput): ReplayResult | null => tryReplay(input).result

/** Error numbers that mean the price moved too far, from the public interface of the app, for apps that give no words with them. */
const PRICE: Record<string, string[]> = { JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: ['0x1771'] }

/** Which plain reason fits an error that the code which is live gave. */
export function reasonOf(error: string | null, flash: boolean, by?: string): NoRun {
  const e = error ?? ''
  if (by && PRICE[by]?.some(c => e.endsWith(`: ${c}`))) return 'price'
  if (/slippage|too ?little|too ?much|minimum|exceeds desired|amount_?out|below the|price ?(limit|impact)|insufficient output|max ?sol|min ?sol/i.test(e)) return 'price'
  if (/expired|deadline|stale|too old|oracle|timestamp|blockhash|nonce/i.test(e)) return 'time'
  if (flash || /flash/i.test(e)) return 'flash'
  if (/not ?initiali[sz]ed|account not found|could not run|missing|invalid ?account|uninitiali[sz]ed|not enough account|already in use|not provided|AccountNotFound|IncorrectProgramId/i.test(e)) return 'accounts'
  return 'refused'
}

export function tryReplay(input: ReplayInput): Outcome {
  const { tx, program } = input
  const keys = keysOf(tx)
  const m = tx.transaction.message as NodeTransaction['transaction']['message'] & { header: { numRequiredSignatures: number; numReadonlySignedAccounts: number; numReadonlyUnsignedAccounts: number } }
  const H = m.header
  const fixed = m.accountKeys.length
  const extraWritable = tx.meta.loadedAddresses?.writable.length ?? 0
  const signerSet = new Set(keys.slice(0, H.numRequiredSignatures))
  const writableAt = (i: number) => (i < fixed ? (i < H.numRequiredSignatures ? i < H.numRequiredSignatures - H.numReadonlySignedAccounts : i < fixed - H.numReadonlyUnsignedAccounts) : i < fixed + extraWritable)
  const base = new Map(input.accounts.map(a => [a.address, a]))

  const top: Step[] = m.instructions.map(i => ({
    program: keys[i.programIdIndex]!,
    accounts: i.accounts.map(a => ({ address: keys[a]!, signer: signerSet.has(keys[a]!), writable: writableAt(a) })),
    data: base58decode(i.data),
  }))
  const inner = (tx.meta.innerInstructions ?? []).flatMap(g => g.instructions)
  const own = [...m.instructions, ...inner].find(i => {
    if (keys[i.programIdIndex] !== program) return false
    return Buffer.from(base58decode(i.data).subarray(0, 8)).toString('hex') !== EVENT_TAG && i.accounts.length > 1
  })
  if (!own && !top.some(t => t.program === program)) return { result: null, why: 'not-called', error: null }
  const amounts = new Map((tx.meta.preTokenBalances ?? []).flatMap(b => (b.uiTokenAmount?.amount !== undefined ? [[keys[b.accountIndex]!, BigInt(b.uiTokenAmount.amount)] as [string, bigint]] : [])))
  const flash = (tx.meta.logMessages ?? []).some(l => /flash/i.test(l))
  let shaky = false

  /*
   * whole: everything the transaction did.
   * own:   the same transaction, but the instructions of other apps do nothing. A trading bot that refuses to run a minute later
   *        does not stop the borrow and the repay of a flash loan from being tried together.
   * one:   a single instruction of this app, also when another app called it.
   */
  const attempt = (way: 'whole' | 'own' | 'one', rewound: boolean): ReplayResult | null => {
    const world = new Map([...base].map(([k, a]) => [k, { ...a, data: new Uint8Array(a.data) }]))
    let steps: Step[]
    const signers = new Set<string>()
    if (way !== 'one') {
      if (way === 'own' && !top.some(s => s.program === program)) return null
      steps = stepsInPlace(top, way === 'own' ? program : null)
      for (const s of signerSet) signers.add(s)
      if (way === 'own') recreate(world, keys, tx, new Set(signerSet), () => {})
    } else {
      if (!own) return null
      const accounts = own.accounts.map(i => keys[i]!)
      const uniq = [...new Set(accounts)]
      const owners = new Set(uniq.flatMap(x => (isTokenAccount(world.get(x)) ? [base58encode(world.get(x)!.data.subarray(32, 64))] : [])))
      for (const x of uniq) {
        const a = world.get(x)
        if (a?.executable || isSysvar(x)) continue
        if (signerSet.has(x) || (owners.has(x) && (!a || a.owner !== program))) signers.add(x)
      }
      recreate(world, uniq, tx, signerSet, o => uniq.includes(o) && signers.add(o))
      steps = [
        {
          program,
          accounts: accounts.map(address => ({ address, signer: signers.has(address), writable: !world.get(address)?.executable && !isSysvar(address) })),
          data: base58decode(own.data),
        },
      ]
    }
    if (rewound && !rewind(world, amounts, signers)) return null
    fund(world, signers)
    const before = run(input, world, steps, input.before, signers)
    const again = run(input, world, steps, input.before, signers)
    // A run that does not repeat itself proves nothing.
    if (before.result.ok !== again.result.ok || (before.result.ok && before.state !== again.state)) {
      shaky = true
      return null
    }
    const after = run(input, world, steps, input.after, signers)
    const both = before.result.ok && after.result.ok
    const differences: ReplayResult['differences'] = []
    if (both)
      for (const account of new Set([...Object.keys(before.result.tokens), ...Object.keys(after.result.tokens)])) {
        const x = before.result.tokens[account] ?? '0'
        const y = after.result.tokens[account] ?? '0'
        if (x === y) continue
        const d = world.get(account)!.data
        differences.push({ account, mint: base58encode(d.subarray(0, 32)), mine: signers.has(base58encode(d.subarray(32, 64))), before: x, after: y })
      }
    return {
      signature: tx.transaction.signatures[0]!,
      instruction: nameFrom(before.logs, program) ?? nameFrom(after.logs, program) ?? 'unnamed',
      mode: way === 'whole' ? 'whole' : 'part',
      before: before.result,
      after: after.result,
      same: both ? before.state === after.state : null,
      differences,
      ...(rewound ? { rewound: true } : {}),
    }
  }
  const tries: ReplayResult[] = []
  for (const way of ['whole', 'own', 'one'] as const)
    for (const rewound of [false, true]) {
      const r = attempt(way, rewound)
      if (r?.before.ok) return { result: r, why: null, error: null }
      if (r) tries.push(r)
    }
  // Nothing ran on the old code. Only the new code running tells something, when it does.
  const only = tries.find(r => r.after.ok) ?? null
  const told = (tries.find(r => reasonOf(r.before.error, false, r.before.by) !== 'refused') ?? tries[0])?.before
  const error = told?.error ?? null
  return { result: only, why: only ? null : !tries.length && shaky ? 'changing' : reasonOf(error, flash, told?.by), error }
}

/** Puts the amounts back that the pools held right before the real transaction. False when nothing is different. */
function rewind(world: Map<string, AccountCopy>, amounts: Map<string, bigint>, signers: Set<string>): boolean {
  let moved = false
  for (const [x, amount] of amounts) {
    const a = world.get(x)
    if (!a || !isTokenAccount(a) || signers.has(base58encode(a.data.subarray(32, 64)))) continue
    const now = amountOf(a.data)
    if (now === amount) continue
    dv(a.data).setBigUint64(64, amount, true)
    if (dv(a.data).getUint32(109, true) === 1) a.lamports += amount - now
    moved = true
  }
  return moved
}

function nameFrom(logs: string[], program: string): string | null {
  let on = false
  for (const l of logs) {
    if (l.startsWith(`Program ${program} invoke`)) on = true
    const m = on && /^Program log: Instruction: ([A-Za-z0-9_]{1,60})/.exec(l)
    if (m) return m[1]!
  }
  return null
}

/** Token accounts that were closed at the end of the real transaction are made again, empty. */
function recreate(world: Map<string, AccountCopy>, wanted: string[], tx: NodeTransaction, holders: Set<string>, onOwner: (o: string) => void) {
  const keys = keysOf(tx)
  const balances: TokenBalance[] = [...(tx.meta.preTokenBalances ?? []), ...(tx.meta.postTokenBalances ?? [])]
  const mints = wanted.filter(x => isMint(world.get(x)))
  const make = (address: string, mint: string, owner: string, by: string) => {
    const data = new Uint8Array(165)
    data.set(addressBytes(mint), 0)
    data.set(addressBytes(owner), 32)
    data[108] = 1
    let lamports = 2_039_280n
    if (mint === WSOL) {
      dv(data).setUint32(109, 1, true)
      dv(data).setBigUint64(113, lamports, true)
    }
    if (by !== TOKENS[0]) lamports = 3_000_000n
    world.set(address, { address, lamports, owner: by, executable: false, data })
    onOwner(owner)
  }
  // Accounts that the transaction creates itself must stay missing.
  const created = new Set((tx.meta.innerInstructions ?? []).flatMap(g => g.instructions).filter(i => keys[i.programIdIndex] === SYSTEM && base58decode(i.data)[0] === 0).map(i => keys[i.accounts[1] ?? -1]))
  const all = wanted.length === keys.length
  for (const x of wanted) {
    if (world.has(x) || (all && created.has(x))) continue
    const b = balances.find(z => keys[z.accountIndex] === x)
    if (b?.owner) {
      make(x, b.mint, b.owner, b.programId ?? TOKENS[0]!)
      continue
    }
    if (all) continue
    search: for (const o of [...holders, ...wanted.filter(w => !world.has(w) || world.get(w)!.owner === SYSTEM)])
      for (const mint of mints) {
        const by = world.get(mint)!.owner
        if (findProgramAddress([addressBytes(o), addressBytes(by), addressBytes(mint)], ASSOCIATED)[0] === x) {
          make(x, mint, o, by)
          break search
        }
      }
  }
}

/** The people in the transaction get enough local coins, because they may have spent theirs since. */
function fund(world: Map<string, AccountCopy>, signers: Set<string>) {
  for (const s of signers) {
    const a = world.get(s)
    if (!a) world.set(s, { address: s, lamports: 10n ** 12n, owner: SYSTEM, executable: false, data: new Uint8Array() })
    else if (a.owner === SYSTEM) a.lamports += 10n ** 12n
  }
  for (const a of world.values()) {
    if (!isTokenAccount(a) || !signers.has(base58encode(a.data.subarray(32, 64)))) continue
    const v = dv(a.data)
    if (v.getBigUint64(64, true) > 1n << 62n) continue
    v.setBigUint64(64, v.getBigUint64(64, true) + LOCAL_FUNDS, true)
    if (v.getUint32(109, true) === 1) a.lamports += LOCAL_FUNDS
  }
}

function run(input: ReplayInput, world: Map<string, AccountCopy>, steps: Step[], code: Uint8Array, signers: Set<string>): { result: RunResult; state: string; logs: string[] } {
  const svm = new LiteSVM().withSigverify(false).withBlockhashCheck(false)
  svm.warpToSlot(BigInt(input.slot))
  const clock = svm.getClock()
  clock.slot = BigInt(input.slot)
  clock.unixTimestamp = BigInt(input.time)
  svm.setClock(clock)
  svm.setAccount({ address: PAYER as kit.Address, lamports: kit.lamports(10n ** 12n), data: new Uint8Array(), programAddress: SYSTEM as kit.Address, executable: false, space: 0n })
  const pad = (c: Uint8Array) => {
    const out = new Uint8Array(c.length + 64)
    out.set(c)
    return out
  }
  for (const c of input.codes) if (c.program !== input.program) svm.addProgram(c.program as kit.Address, pad(c.code))
  svm.addProgram(input.program as kit.Address, pad(code))
  for (const a of world.values()) {
    if (a.executable || a.owner === UPGRADEABLE_LOADER || a.owner.startsWith('NativeLoader') || isSysvar(a.address)) continue
    svm.setAccount({ address: a.address as kit.Address, lamports: kit.lamports(a.lamports), data: new Uint8Array(a.data), programAddress: a.owner as kit.Address, executable: false, space: BigInt(a.data.length) })
  }
  const limited = steps.some(s => s.program === BUDGET && s.data[0] === 2)
  const role = (a: { signer: boolean; writable: boolean }) => (a.signer ? (a.writable ? 3 : 2) : a.writable ? 1 : 0)
  let msg: any = kit.createTransactionMessage({ version: 0 })
  msg = kit.setTransactionMessageFeePayer(PAYER as kit.Address, msg)
  msg = kit.setTransactionMessageLifetimeUsingBlockhash({ blockhash: svm.latestBlockhash() as kit.Blockhash, lastValidBlockHeight: 10n ** 12n }, msg)
  msg = kit.appendTransactionMessageInstructions(
    [
      ...steps.map(s => ({ programAddress: s.program as kit.Address, accounts: s.accounts.map(a => ({ address: a.address as kit.Address, role: role(a) })), data: s.data })),
      // at the end, so that no other instruction changes its place
      ...(limited ? [] : [{ programAddress: BUDGET as kit.Address, data: FULL_LIMIT }]),
    ],
    msg,
  )
  let out: ReturnType<LiteSVM['sendTransaction']>
  try {
    out = svm.sendTransaction(kit.compileTransaction(msg) as any)
  } catch (e) {
    return { result: { ok: false, error: `could not run: ${String(e).slice(0, 80)}`, compute: 0, tokens: {} }, state: '', logs: [] }
  }
  const failed = out instanceof FailedTransactionMetadata
  const meta = failed ? (out as FailedTransactionMetadata).meta() : (out as Exclude<typeof out, FailedTransactionMetadata>)
  const tokens: Record<string, string> = {}
  const moves = new Map<string, Move>()
  const move = (owner: string, mint: string, amount: bigint, decimals: number) => {
    const m = moves.get(`${owner} ${mint}`) ?? { owner, mint, amount: '0', decimals }
    moves.set(`${owner} ${mint}`, { ...m, amount: (BigInt(m.amount) + amount).toString() })
  }
  let state = ''
  if (!failed) {
    const hash = new StateHash()
    for (const x of [...new Set(steps.flatMap(s => s.accounts.map(a => a.address)))].sort()) {
      const a = svm.getAccount(x as kit.Address)
      hash.add(x)
      hash.add(a.exists ? `${a.lamports}:${Buffer.from(a.data).toString('hex')}` : '-')
      const old = world.get(x)
      const now = a.exists && a.data.length >= 165 && isTokenAccount(old) ? amountOf(new Uint8Array(a.data)) : null
      if (now !== null) {
        const moved = now - amountOf(old!.data)
        if (moved) tokens[x] = moved.toString()
      }
      // Whoever signed: coins, and tokens in accounts that may have been opened or closed on the way.
      if (signers.has(x)) {
        const coins = (a.exists ? BigInt(a.lamports) : 0n) - (old?.lamports ?? 0n)
        if (coins) move(x, 'SOL', coins, 9)
      }
      const data = a.exists ? new Uint8Array(a.data) : null
      const then = isTokenAccount(old) ? old!.data : null
      const later = a.exists && TOKENS.includes(a.programAddress) && data && (data.length === 165 || (data.length > 165 && data[165] === 2)) ? data : null
      const either = later ?? then
      if (either) {
        const owner = base58encode(either.subarray(32, 64))
        const mint = base58encode(either.subarray(0, 32))
        const amount = (later ? amountOf(later) : 0n) - (then ? amountOf(then) : 0n)
        // an account with wrapped coins that was closed gave its coins back to the wallet, and they are counted there
        if (signers.has(owner) && amount) move(owner, mint, amount, decimalsOf(world, input.tx, mint))
      }
    }
    state = hash.done()
  }
  // wrapped and plain coins are the same money
  for (const [k, m] of [...moves])
    if (m.mint === WSOL) {
      moves.delete(k)
      move(m.owner, 'SOL', BigInt(m.amount), 9)
    }
  const by = failed ? meta.logs().map(l => /^Program (\w+) failed/.exec(l)?.[1]).find(Boolean) : undefined
  return { result: { ...(by ? { by } : {}), ok: !failed, error: failed ? errorText(out as FailedTransactionMetadata, meta.logs()) : null, compute: Number(meta.computeUnitsConsumed()), tokens, moves: [...moves.values()].filter(m => m.amount !== '0') }, state, logs: meta.logs() }
}

function decimalsOf(world: Map<string, AccountCopy>, tx: NodeTransaction, mint: string): number {
  const known = [...(tx.meta.preTokenBalances ?? []), ...(tx.meta.postTokenBalances ?? [])].find(b => b.mint === mint)?.uiTokenAmount?.decimals
  if (known !== undefined) return known
  const m = world.get(mint)
  return isMint(m) ? m!.data[44]! : 0
}

class StateHash {
  private h = createHash('sha256')
  add(s: string) {
    this.h.update(`${s.length}:${s}`)
  }
  done() {
    return this.h.digest('hex')
  }
}

function errorText(f: FailedTransactionMetadata, logs: string[]): string {
  const line = logs.find(l => /Error Message: /.test(l)) ?? [...logs].reverse().find(l => /failed: |Error: /.test(l))
  const m = line && (/Error Message: (.*)$/.exec(line)?.[1] ?? /(?:failed|Error): (.*)$/.exec(line)?.[1])
  return (m ?? String(f.toString()).match(/err: ([^}]*?), meta/)?.[1] ?? 'failed').replace(/[^\x20-\x7e]/g, ' ').slice(0, 160)
}
