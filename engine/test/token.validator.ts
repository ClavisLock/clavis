// The token keeper against the real programs of Pump.fun, on a local Solana. The programs are read from mainnet, nothing is ever sent there.
// Needs the Solana command line tools (CLAVIS_SOLANA_BIN can name their folder). Run with: npm run test:token
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addressBytes, base58encode, concat, PROGRAM_DATA_HEADER, programDataAddress, serializeMessage, serializeTransaction, SYSTEM_PROGRAM, toBase64, u32le, u64le } from '@clavis/core'
import { ed25519 } from '@noble/curves/ed25519.js'
import { SolanaNode } from '../src/chain/node.ts'
import { getMeta, openDb } from '../src/db.ts'
import { compile, Keeper } from '../src/token/keeper.ts'
import * as P from '../src/token/pump.ts'

const MAYHEM = 'MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e'
const cache = process.env.CLAVIS_CACHE ?? join(tmpdir(), 'clavis-pump')
mkdirSync(cache, { recursive: true })
const dir = mkdtempSync(join(tmpdir(), 'clavis-token-'))
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
const main = new SolanaNode(['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'])
const text = (t: string) => new TextEncoder().encode(t)

// what the local Solana starts with
async function account(address: string): Promise<{ owner: string; lamports: number; data: [string, string]; executable: boolean; space: number } | null> {
  const file = join(cache, `${address}.raw.json`)
  if (!existsSync(file)) writeFileSync(file, JSON.stringify((await main.call('getAccountInfo', [address, { encoding: 'base64' }], 0)).value))
  return JSON.parse(readFileSync(file, 'utf8'))
}
const flags: string[] = []
for (const p of [P.PUMP, P.PUMP_AMM, P.PUMP_FEES, MAYHEM, P.TOKEN_2022, P.TOKEN, P.ATA]) {
  const a = await account(p)
  assert.ok(a?.executable, p)
  const body = a.owner.startsWith('BPFLoaderUpgradeab1e') ? Buffer.from((await account(programDataAddress(p)))!.data[0], 'base64').subarray(PROGRAM_DATA_HEADER) : Buffer.from(a.data[0], 'base64')
  const so = join(dir, `${p}.so`)
  writeFileSync(so, body)
  flags.push('--bpf-program', p, so)
}
const settings = Buffer.from((await account(P.GLOBAL))!.data[0], 'base64')
const withdraw = base58encode(settings.subarray(113, 145))
const wallets = P.buybackWallets(settings)
assert.equal(wallets.length, 8)
for (const a of [P.GLOBAL, P.AMM_CONFIG, P.PUMP_FEE_CONFIG, P.AMM_FEE_CONFIG, P.WSOL, withdraw, P.pda(MAYHEM, 'global-params'), P.pda(MAYHEM, 'sol-vault'), P.pda(P.PUMP, 'global_volume_accumulator'), P.pda(P.PUMP_AMM, 'global_volume_accumulator'), P.pda(P.PUMP_FEES, 'fee-program-global'), ...wallets, ...wallets.map(b => P.ata(b, P.WSOL, P.TOKEN))]) {
  const x = await account(a)
  if (!x) continue
  const file = join(dir, `${a}.json`)
  writeFileSync(file, JSON.stringify({ pubkey: a, account: { lamports: x.lamports, data: x.data, owner: x.owner, executable: false, rentEpoch: 0, space: x.space } }))
  flags.push('--account', a, file)
}

const newKey = () => {
  const seed = ed25519.utils.randomSecretKey()
  return { seed, address: base58encode(ed25519.getPublicKey(seed)) }
}
const trader = newKey()
const creator = newKey()
let port = 0
while (!port || port > 60000) port = await new Promise<number>(done => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => done(p)) }) })
const bin = process.env.CLAVIS_SOLANA_BIN ? join(process.env.CLAVIS_SOLANA_BIN, 'solana-test-validator') : 'solana-test-validator'
const validator = spawn('nice', ['-n', '10', bin, '--ledger', join(dir, 'ledger'), '--rpc-port', String(port), '--faucet-port', String(port + 2), '--bind-address', '127.0.0.1', '--gossip-port', String(port + 3), '--dynamic-port-range', '20050-20090', '--mint', trader.address, '--ticks-per-slot', '16', '--reset', '--quiet', ...flags], { env: { ...process.env, COPYFILE_DISABLE: '1', HOME: dir }, stdio: 'ignore' })
process.on('exit', () => { validator.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }) })
const node = new SolanaNode([`http://127.0.0.1:${port}`], [], undefined, 0)
const call = <T = any>(m: string, ...p: unknown[]) => node.call<T>(m, p, 0)

type Key = ReturnType<typeof newKey>
async function send(who: Key, steps: P.Step[], more: Key[] = []) {
  const { value } = await call('getLatestBlockhash', { commitment: 'confirmed' })
  const tx = compile(who.address, [...P.compute(1_000_000, 0), ...steps].map(s => ({ ...s, accounts: s.accounts.map(a => (more.some(k => k.address === a.address) ? { ...a, signer: false } : a)) })), value.blockhash)
  // further signers come right after the first one
  for (const k of more) {
    const i = tx.accounts.indexOf(k.address)
    const n = tx.signerCount
    const order = tx.accounts.map((_, x) => x)
    order.splice(i, 1)
    order.splice(n, 0, i)
    tx.accounts = order.map(x => tx.accounts[x]!)
    const to = new Map(order.map((old, now) => [old, now]))
    for (const ins of tx.instructions) { ins.program = to.get(ins.program)!; ins.accounts = Array.from(ins.accounts, a => to.get(a)!) }
    tx.signerCount++
    tx.signatures.push(new Uint8Array(64))
  }
  const keys = [who, ...more]
  tx.signatures = tx.accounts.slice(0, tx.signerCount).map(a => ed25519.sign(serializeMessage(tx), keys.find(k => k.address === a)!.seed))
  const wire = toBase64(serializeTransaction(tx))
  const t = await call('simulateTransaction', wire, { encoding: 'base64', commitment: 'confirmed' })
  if (t.value.err) throw new Error(`${JSON.stringify(t.value.err)}\n${t.value.logs.slice(-12).join('\n')}`)
  const sig = await call('sendTransaction', wire, { encoding: 'base64', skipPreflight: true })
  for (let i = 0; i < 200; i++) {
    const st = (await call('getSignatureStatuses', [sig])).value[0]
    if (st && st.confirmationStatus !== 'processed') return assert.equal(st.err, null)
    await sleep(100)
  }
  throw new Error('did not land')
}
const supply = async (mint: string) => BigInt((await call('getTokenSupply', mint, { commitment: 'confirmed' })).value.amount)
const balance = async (a: string) => BigInt((await call('getBalance', a, { commitment: 'confirmed' })).value)
const held = async (owner: string, mint: string) => { try { return BigInt((await call('getTokenAccountBalance', P.ata(owner, mint, P.TOKEN_2022), { commitment: 'confirmed' })).value.amount) } catch { return 0n } }
const curve = async (mint: string) => P.readCurve(Buffer.from((await call('getAccountInfo', P.curveOf(mint), { encoding: 'base64', commitment: 'confirmed' })).value.data[0], 'base64'))
const str = (t: string) => concat(u32le(text(t).length), text(t))
const w = (address: string) => ({ address, writable: true })
const r = (address: string) => ({ address })

async function makeCoin(owner: Key): Promise<string> {
  const mint = newKey()
  const c = P.curveOf(mint.address)
  await send(owner, [{
    program: P.PUMP, data: concat(new Uint8Array([214, 144, 76, 236, 95, 139, 49, 180]), str('Local'), str('LOCAL'), str('https://localhost/none.json'), addressBytes(owner.address), new Uint8Array([0])),
    accounts: [{ ...w(mint.address), signer: true }, r(P.pda(P.PUMP, 'mint-authority')), w(c), w(P.ata(c, mint.address, P.TOKEN_2022)), r(P.GLOBAL), { ...w(owner.address), signer: true }, r(SYSTEM_PROGRAM), r(P.TOKEN_2022), r(P.ATA), w(MAYHEM), r(P.pda(MAYHEM, 'global-params')), w(P.pda(MAYHEM, 'sol-vault')), w(P.pda(MAYHEM, 'mayhem-state', addressBytes(mint.address))), w(P.ata(P.pda(MAYHEM, 'sol-vault'), mint.address, P.TOKEN_2022)), r(P.PUMP_EVENTS), r(P.PUMP)],
  },
  // a fresh local Solana still asks for the higher rent of earlier years, mainnet does not
  P.sendSol(owner.address, mint.address, 5_000_000n)], [mint])
  return mint.address
}
/** Buys on the curve for about this many SOL. */
async function trade(mint: string, sol: number) {
  const c = await curve(mint)
  const net = BigInt(Math.round(sol * 1e9))
  await send(trader, [P.makeAta(trader.address, trader.address, mint, P.TOKEN_2022), P.buyOnCurve(trader.address, mint, P.TOKEN_2022, wallets[0]!, (c.tokens * net) / (c.quote + net), (net * 11n) / 10n)])
}
async function migrate(coin: string) {
  const pool = P.poolOf(coin)
  const auth = P.pda(P.PUMP, 'pool-authority', addressBytes(coin))
  const lp = P.pda(P.PUMP_AMM, 'pool_lp_mint', addressBytes(pool))
  const cv = P.curveOf(coin)
  const boost = P.pda(P.PUMP_AMM, 'boost_vault', addressBytes(pool))
  await send(trader, [{
    program: P.PUMP, data: new Uint8Array([187, 203, 18, 31, 206, 237, 254, 41]),
    accounts: [r(P.GLOBAL), w(withdraw), r(coin), r(P.WSOL), w(cv), w(P.ata(cv, coin, P.TOKEN_2022)), w(P.ata(cv, P.WSOL, P.TOKEN)), { ...w(trader.address), signer: true }, r(SYSTEM_PROGRAM), r(P.PUMP_AMM), w(pool), w(auth), w(P.ata(auth, coin, P.TOKEN_2022)), w(P.ata(auth, P.WSOL, P.TOKEN)), r(P.AMM_CONFIG), w(lp), w(P.ata(auth, lp, P.TOKEN_2022)), w(P.ata(pool, coin, P.TOKEN_2022)), w(P.ata(pool, P.WSOL, P.TOKEN)), r(P.TOKEN_2022), r(P.TOKEN), r(P.TOKEN_2022), r(P.ATA), r(P.AMM_EVENTS), r('SysvarRent111111111111111111111111111111111'), r(P.PUMP_EVENTS), r(P.PUMP), r(boost), w(P.ata(boost, P.WSOL, P.TOKEN))],
  }])
}
const finish = async (mint: string) => send(trader, [P.makeAta(trader.address, trader.address, mint, P.TOKEN_2022), P.buyOnCurve(trader.address, mint, P.TOKEN_2022, wallets[2]!, (await curve(mint)).tokens - 279_900_000_000_000n, 400_000_000_000n)])
const keeperOf = (mint: string, key: Key, share: number | null = 100, name = mint) => {
  const db = openDb(join(dir, `${name}.db`))
  return { db, keeper: new Keeper(db, node, { mint, key: base58encode(concat(key.seed, addressBytes(key.address))), share, least: 0.02 }) }
}
const actions = (db: ReturnType<typeof openDb>) => db.prepare('select kind, amount, signature from keeper_actions order by id').all() as { kind: string; amount: string; signature: string }[]
let passed = 0
const ok = (name: string) => console.log(`ok   ${name}`, ++passed ? '' : '')

for (let i = 0; ; i++) { try { await call('getLatestBlockhash'); break } catch (e) { if (i > 200) throw e; await sleep(300) } }
await sleep(1500)
await send(trader, [P.sendSol(trader.address, creator.address, 5_000_000_000n)])

// 1. on the curve
const coin = await makeCoin(creator)
const { db, keeper } = keeperOf(coin, creator, 80)
await keeper.round()
assert.equal(actions(db).length, 0)
assert.equal(getMeta(db, 'token_supply'), '1000000000')
assert.equal(getMeta(db, 'token_burned'), '0')
ok('a new coin without trades is left alone, and its supply is read')

await trade(coin, 20)
const waiting = (await curve(coin)).waiting
assert.ok(waiting > 20_000_000n)
const before = { supply: await supply(coin), sol: await balance(creator.address) }
await keeper.round()
let list = actions(db)
assert.deepEqual(list.map(a => a.kind), ['claim', 'buy', 'burn'])
assert.ok(Math.abs(Number(list[0]!.amount) * 1e9 - Number(waiting)) < 1_000_000, 'the claim is what was waiting')
const bought = BigInt(Math.round(Number(list[1]!.amount) * 1e6))
assert.equal(before.supply - (await supply(coin)), bought)
assert.equal(await held(creator.address, coin), 0n)
assert.equal(getMeta(db, 'token_burned'), list[2]!.amount)
ok('fees that wait on the curve are claimed, used to buy, and what was bought is burned: the supply is lower by exactly that')
const spent = before.sol + waiting - (await balance(creator.address))
assert.ok(keeper.budget < 0n, 'the accounts of the first purchase are owed to the next one')
assert.ok(spent + keeper.budget <= (waiting * 80n) / 100n + 1_000_000n && spent > (waiting * 60n) / 100n, `${spent} ${keeper.budget} of ${waiting}`)
ok('only the set share of the fees is used, the rest stays in the wallet')

const quiet = await supply(coin)
await keeper.round()
assert.equal(await supply(coin), quiet)
ok('without new fees nothing happens')

// a restart in the middle
await trade(coin, 20)
{
  const first = keeperOf(coin, creator, 80)
  first.db.prepare("insert into keeper_sent (signature, kind, detail, last_height, status, at) values (?, 'claim', '{}', ?, 'sent', 0)").run(base58encode(ed25519.sign(text('never sent'), creator.seed)), await call('getBlockHeight') + 100000)
  const n = actions(first.db).length
  await first.keeper.round()
  assert.equal(actions(first.db).length, n)
  ok('while an earlier transaction is still open, nothing new is sent')
  first.db.prepare("update keeper_sent set last_height = 0 where status = 'sent'").run()
  while ((await call('getBlockHeight', { commitment: 'finalized' })) < 35) await sleep(300)
  await first.keeper.round()
  assert.equal(actions(first.db).length, n + 3)
  ok('after it ran out, the keeper goes on')
}

// tokens the creator holds are not touched
await send(creator, [P.makeAta(creator.address, creator.address, coin, P.TOKEN_2022), P.buyOnCurve(creator.address, coin, P.TOKEN_2022, wallets[1]!, 5_000_000_000_000n, 1_000_000_000n)])
await trade(coin, 10)
await keeper.round()
assert.equal(await held(creator.address, coin), 5_000_000_000_000n)
ok('tokens the wallet held before are not burned')

// a wrong key, no share
{
  const stranger = newKey()
  await send(trader, [P.sendSol(trader.address, stranger.address, 1_000_000_000n)])
  const s = keeperOf(coin, stranger, 100, 'stranger')
  await s.keeper.round()
  assert.equal(actions(s.db).length, 0)
  assert.equal(await balance(stranger.address), 1_000_000_000n)
  ok('a key the fees do not belong to does nothing')
  for (const share of [null, 0, 101]) assert.equal(keeperOf(coin, creator, share, `none${share}`).keeper.wallet, null)
  ok('a key without a share between 0 and 100 only reads')
}

// 2. in the pool
await finish(coin)
assert.equal((await curve(coin)).complete, true)
const n0 = actions(db).filter(a => a.kind === 'buy').length
await keeper.round()
assert.equal(actions(db).filter(a => a.kind === 'buy').length, n0)
ok('between curve and pool the keeper waits with buying')
await migrate(coin)
const readPool = async (mint: string) => P.readPool(Buffer.from((await call('getAccountInfo', P.poolOf(mint), { encoding: 'base64', commitment: 'confirmed' })).value.data[0], 'base64'))
const swapInPool = async (mint: string, sol: number) => {
  const p = await readPool(mint)
  const [b, q] = await Promise.all([p.baseVault, p.quoteVault].map(async a => BigInt((await call('getTokenAccountBalance', a, { commitment: 'confirmed' })).value.amount)))
  const net = BigInt(Math.round(sol * 1e9))
  const own = P.ata(trader.address, P.WSOL, P.TOKEN)
  const most = (net * 11n) / 10n
  await send(trader, [P.makeAta(trader.address, trader.address, P.WSOL, P.TOKEN), P.sendSol(trader.address, own, most), P.syncSol(own), P.buyInPool(trader.address, P.poolOf(mint), p, P.TOKEN_2022, wallets[3]!, (b! * net) / (q! + p.extra + net), most), P.closeSol(trader.address)])
}
await swapInPool(coin, 30)
assert.ok((await readPool(coin)).waiting > 20_000_000n)
{
  const n = actions(db).length
  const s0 = await supply(coin)
  const own = await held(creator.address, coin)
  // wrapped SOL the owner has lying around is not a fee
  await send(creator, [P.makeAta(creator.address, creator.address, P.WSOL, P.TOKEN), P.sendSol(creator.address, P.ata(creator.address, P.WSOL, P.TOKEN), 500_000_000n), P.syncSol(P.ata(creator.address, P.WSOL, P.TOKEN))])
  const fee = (await readPool(coin)).waiting
  await keeper.round()
  const now = actions(db).slice(n)
  assert.ok(now.some(a => a.kind === 'claim') && now.some(a => a.kind === 'burn'), JSON.stringify(now))
  const claimed = now.filter(a => a.kind === 'claim').map(a => Number(a.amount) * 1e9)
  assert.ok(claimed.some(x => Math.abs(x - Number(fee)) < 3_000_000), `${claimed} ${fee}`)
  const burned = now.filter(a => a.kind === 'burn').reduce((x, a) => x + BigInt(Math.round(Number(a.amount) * 1e6)), 0n)
  assert.equal(s0 - (await supply(coin)), burned)
  assert.equal(await held(creator.address, coin), own)
  ok('after the move to the pool, fees are claimed there, used to buy there, and the purchase is burned')
  ok('wrapped SOL that was already in the wallet is not counted as a fee')
}
assert.equal(Number(getMeta(db, 'token_burned')) + Number(getMeta(db, 'token_supply')), 1e9)
ok('supply and burned add up to the first supply')

// 3. a coin that splits its fees on Solana: the key of the keeper is one of the receivers and not the creator
{
  const team = newKey()
  const helper = newKey()
  await send(trader, [P.sendSol(trader.address, team.address, 1_000_000_000n), P.sendSol(trader.address, helper.address, 1_000_000_000n)])
  const mint = await makeCoin(team)
  const config = P.sharingOf(mint)
  const feesEvents = P.pda(P.PUMP_FEES, '__event_authority')
  await send(team, [
    { program: P.PUMP_FEES, data: new Uint8Array([195, 78, 86, 76, 111, 52, 251, 213]), accounts: [r(feesEvents), r(P.PUMP_FEES), { ...w(team.address), signer: true }, r(P.GLOBAL), r(mint), w(config), r(SYSTEM_PROGRAM), w(P.curveOf(mint)), r(P.PUMP), r(P.PUMP_EVENTS), r(P.PUMP_FEES), r(P.PUMP_FEES), r(P.PUMP_FEES)] },
  ])
  const vault = P.curveVault(config)
  const pv = P.poolVault(config)
  await send(team, [
    { program: P.PUMP_FEES, data: concat(new Uint8Array([111, 251, 49, 6, 78, 78, 106, 18]), u32le(2), addressBytes(team.address), new Uint8Array([4000 & 255, 4000 >> 8]), addressBytes(helper.address), new Uint8Array([6000 & 255, 6000 >> 8])),
      accounts: [r(feesEvents), r(P.PUMP_FEES), { ...w(team.address), signer: true }, r(P.GLOBAL), r(mint), w(config), r(P.curveOf(mint)), w(vault), w(P.ata(vault, P.WSOL, P.TOKEN)), r(SYSTEM_PROGRAM), r(P.PUMP), r(P.PUMP_EVENTS), r(P.PUMP_AMM), r(P.AMM_EVENTS), r(P.WSOL), r(P.TOKEN), r(P.ATA), w(pv), w(P.ata(pv, P.WSOL, P.TOKEN)), w(team.address)] },
  ])
  await trade(mint, 25)
  const k = keeperOf(mint, helper, 100)
  const teamBefore = await balance(team.address)
  const s0 = await supply(mint)
  await k.keeper.round()
  const done = actions(k.db)
  assert.deepEqual(done.map(a => a.kind), ['claim', 'buy', 'burn'])
  assert.ok((await balance(team.address)) > teamBefore)
  assert.equal(s0 - (await supply(mint)), BigInt(Math.round(Number(done[2]!.amount) * 1e6)))
  await finish(mint)
  await k.keeper.round()
  await migrate(mint)
  await swapInPool(mint, 25)
  const n = actions(k.db).length
  const s1 = await supply(mint)
  await k.keeper.round()
  const later = actions(k.db).slice(n)
  assert.ok(later.some(a => a.kind === 'claim'), JSON.stringify(later))
  assert.equal(s1 - (await supply(mint)), later.filter(a => a.kind === 'burn').reduce((x, a) => x + BigInt(Math.round(Number(a.amount) * 1e6)), 0n))
  assert.ok(later.some(a => a.kind === 'burn'))
  ok('the same after the move to the pool')
  ok('a coin that splits its fees: everybody on the list is paid, and only the part of the keeper buys and burns')
}
console.log(`\n${passed} checks passed`)
process.exit(0)
