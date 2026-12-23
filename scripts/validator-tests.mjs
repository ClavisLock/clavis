// Proves the lock on a real local Solana: real deploys, real code swaps, real key hand-overs. Nothing leaves this machine.
// Needs the Solana command line tools, version 4 or newer (CLAVIS_SOLANA_BIN can name their folder). Run with: npm run test:validator
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { ed25519 } from '@noble/curves/ed25519'
import * as C from '@clavis/core'

const bin = name => (process.env.CLAVIS_SOLANA_BIN ? join(process.env.CLAVIS_SOLANA_BIN, name) : name)
const major = Number(/ (\d+)\./.exec(spawnSync(bin('solana'), ['--version'], { encoding: 'utf8' }).stdout ?? '')?.[1] ?? 0)
// v1 transactions need a node from version 4
const VERSIONS = major >= 4 ? ['legacy', 0, 1] : ['legacy', 0]
const dir = mkdtempSync(join(tmpdir(), 'clavis-validator-'))
const env = { ...process.env, COPYFILE_DISABLE: '1', HOME: dir }
const saved = n => Buffer.concat([gunzipSync(readFileSync(new URL(`../packages/core/test/fixtures/${n}.bin.gz`, import.meta.url))), Buffer.alloc(64)])
// Version B is the memo program with one of its log texts changed, so the two versions differ in what they do.
const fixture = n => {
  if (n !== 'app-b') return saved(n === 'app-a' ? 'memo-new' : n)
  const b = saved('memo-new')
  const at = b.indexOf('Memo (len ')
  if (at < 0) throw new Error('text to change not found')
  b.write('Note', at)
  return b
}
const file = n => { const p = join(dir, `${n}.so`); if (!existsSync(p)) writeFileSync(p, fixture(n)); return p }
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
const newKey = name => {
  const secret = ed25519.utils.randomPrivateKey()
  const pub = ed25519.getPublicKey(secret)
  const path = join(dir, `${name}.json`)
  writeFileSync(path, JSON.stringify([...secret, ...pub]))
  return { address: C.base58encode(pub), secret, path }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'

const payer = newKey('payer'), team = newKey('team'), other = newKey('other'), appKey = newKey('app')
const APP = appKey.address
// the node also takes the port after this one, so ask for a place with room
let port = await freePort()
while (port > 60000) port = await freePort()
const url = `http://127.0.0.1:${port}`
const validator = spawn('nice', ['-n', '10', bin('solana-test-validator'), '--ledger', join(dir, 'ledger'), '--rpc-port', String(port), '--faucet-port', String(port + 2), '--bind-address', '127.0.0.1',
  '--gossip-port', String(port + 3), '--dynamic-port-range', '20000-20040', '--mint', payer.address, '--ticks-per-slot', '8', '--reset', '--quiet',
  '--bpf-program', C.LIGHTHOUSE, file('lighthouse'), '--bpf-program', ATA, file('ata'), '--upgradeable-program', TOKEN, file('token'), team.path,
  // the small test app is an old build; current networks only accept new builds, which makes no difference to the lock
  ...(major >= 4 ? ['--deactivate-feature', 'B8JJXCy5amZyWG9r7EnUYLwzXSXTxG7GZ1qZ1qggo83g'] : [])], { env, stdio: 'ignore' })
const stop = () => { validator.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }) }
process.on('exit', stop)
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1))

const rpc = new C.Rpc(url, { retries: 1 })
const cli = (...args) => {
  const r = spawnSync(bin('solana'), [...args, '--url', url, '--keypair', payer.path, '--commitment', 'confirmed'], { env, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`solana ${args.join(' ')}\n${r.stderr}${r.stdout}`)
  return r.stdout
}
let passed = 0, failed = 0
const check = (name, ok, more = '') => { ok ? passed++ : failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  ${more}`}`) }

const blockhash = async () => (await rpc.call('getLatestBlockhash', [{ commitment: 'confirmed' }])).value.blockhash
async function build(accounts, readonlyOthers, instructions, version = 0) {
  return { version, signatures: [new Uint8Array(64)], signerCount: 1, readonlySigners: 0, readonlyOthers, accounts: [payer.address, ...accounts], blockhash: await blockhash(), instructions, lookups: [], config: version === 1 ? { computeUnitLimit: 100_000, loadedDataLimit: 2_000_000 } : {} }
}
let n = 0
const memo = async (version) => build([APP], 1, [{ program: 1, accounts: [], data: new TextEncoder().encode(`note ${++n}`) }], version)
/** Signs with the test wallet and sends. Returns null or the error of the transaction. */
async function send(bytes) {
  const tx = C.parseTransaction(bytes)
  tx.signatures[0] = ed25519.sign(C.serializeMessage(tx), payer.secret)
  const sig = await rpc.call('sendTransaction', [C.toBase64(C.serializeTransaction(tx)), { encoding: 'base64', skipPreflight: true }])
  for (let i = 0; i < 150; i++) {
    const s = (await rpc.call('getSignatureStatuses', [[sig]])).value[0]
    if (s && (s.err || s.confirmationStatus !== 'processed')) return s.err ?? null
    await sleep(100)
  }
  throw new Error('transaction did not land')
}
async function locked(tx, locks) {
  const r = C.lockTransaction(tx, locks)
  if (!r.ok) throw new Error(JSON.stringify(r))
  const err = await send(r.transaction)
  return { passed: !err, stop: err && C.readStop(err, C.parseTransaction(r.transaction), locks), err }
}
const deploy = async (name) => { cli('program', 'deploy', file(name), '--program-id', appKey.path, '--upgrade-authority', team.path); await sleep(400) }

try {
  for (let i = 0; ; i++) { try { await rpc.call('getHealth'); break } catch { if (i > 200) throw new Error('validator did not start'); await sleep(300) } }
  await sleep(1500)

  cli('program', 'deploy', file('app-a'), '--program-id', appKey.path, '--upgrade-authority', team.path, '--max-len', '120000')
  await sleep(500)
  const first = await C.readCode(rpc, APP)
  check('the deployed code hashes to the same value as the file', first.codeHash === C.hashCode(fixture('app-a')))
  check('the key holder is read from the chain', first.authority === team.address)
  const approval = C.makeApproval(first)
  for (const v of VERSIONS) {
    check(`${v === 'legacy' ? v : `v${v}`}: approved code goes through`, (await locked(await memo(v), [C.lockFor(approval)])).passed)
  }

  await deploy('app-b')
  const second = await C.readCode(rpc, APP)
  check('the swap is real: new slot, new hash', second.slot > first.slot && second.codeHash === C.hashCode(fixture('app-b')))
  check('without the lock the new code just runs', (await send(C.serializeTransaction(await memo(0)))) === null)
  for (const v of VERSIONS) {
    const r = await locked(await memo(v), [C.lockFor(approval)])
    check(`${v === 'legacy' ? v : `v${v}`}: changed code is stopped, and named`, !r.passed && r.stop?.program === APP && r.stop.reason === 'code', JSON.stringify(r))
  }
  const report = await C.checkTransaction(rpc, await memo(0), [approval])
  check('the change is known before signing', report.stopped[0]?.status.status === 'changed')
  const approval2 = C.makeApproval(second)
  check('approving the new version opens it again', (await locked(await memo(0), [C.lockFor(approval2)])).passed)

  await deploy('app-a')
  check('old code put back is still a new deploy and is stopped', !(await locked(await memo(0), [C.lockFor(approval)])).passed)

  // wait rule: 60 seconds are 300 slots, this validator makes them quickly
  const wait = C.makeApproval(first, { rule: { code: 'wait', key: false, waitSeconds: 60 } })
  const state = (await C.readStates(rpc, [APP])).get(APP)
  const early = await locked(await memo(0), [C.lockFor(wait, state)])
  check('wait: new code is stopped while it is young', !early.passed && early.stop?.reason === 'wait', JSON.stringify(early))
  const need = state.slot + C.slotsForWait(60)
  while ((await rpc.call('getSlot', [{ commitment: 'confirmed' }])) < need + 2) await sleep(300)
  check('wait: the same code goes through after the wait', (await locked(await memo(0), [C.lockFor(wait, state)])).passed)

  // time limit
  const chainTime = async () => { const s = await rpc.call('getSlot', [{ commitment: 'confirmed' }]); return rpc.call('getBlockTime', [s]) }
  const third = await C.readCode(rpc, APP)
  check('time limit: passes before it', (await locked(await memo(0), [C.lockFor(C.makeApproval(third, { expiresAt: (await chainTime()) + 600 }))])).passed)
  const late = await locked(await memo(0), [C.lockFor(C.makeApproval(third, { expiresAt: (await chainTime()) - 60 }))])
  check('time limit: stopped after it', !late.passed && late.stop?.reason === 'time-limit', JSON.stringify(late))

  // key hand-over: same code, same slot, other key
  const withKey = C.makeApproval(third, { rule: { code: 'exact', key: true } })
  const keyOnly = C.makeApproval(third, { rule: { code: 'any', key: true } })
  check('key rule: passes while the key stays', (await locked(await memo(0), [C.lockFor(withKey)])).passed)
  cli('program', 'set-upgrade-authority', APP, '--upgrade-authority', team.path, '--new-upgrade-authority', other.path)
  await sleep(500)
  const moved = await locked(await memo(0), [C.lockFor(withKey)])
  check('key rule: stopped when the key moved, and says so', !moved.passed && moved.stop?.reason === 'key', JSON.stringify(moved))
  const movedOnly = await locked(await memo(0), [C.lockFor(keyOnly)])
  check('key holder only: stopped when the key moved, and says so', !movedOnly.passed && movedOnly.stop?.reason === 'key', JSON.stringify(movedOnly))
  check('exact code rule: a key move alone does not stop it', (await locked(await memo(0), [C.lockFor(C.makeApproval(third))])).passed)

  // only making room for more code
  cli('program', 'extend', APP, '10240')
  await sleep(500)
  const fourth = await C.readCode(rpc, APP)
  check('making room: new slot, same code hash', fourth.slot > third.slot && fourth.codeHash === third.codeHash)
  check('making room: stopped until approved again', !(await locked(await memo(0), [C.lockFor(C.makeApproval(third))])).passed)

  // nobody holds the key any more
  cli('program', 'set-upgrade-authority', APP, '--upgrade-authority', other.path, '--final')
  await sleep(500)
  const frozen = await C.readCode(rpc, APP)
  check('frozen: the key is gone', frozen.authority === null)
  check('frozen: an approval with the key rule passes', (await locked(await memo(0), [C.lockFor(C.makeApproval(frozen, { rule: { code: 'exact', key: true } }))])).passed)

  // an app that is reached through another app: the associated account program calls the token program
  // (deployed once more first, because programs the local node starts with have slot 0)
  const redeploy = async () => { cli('program', 'deploy', file('token'), '--program-id', TOKEN, '--upgrade-authority', team.path); await sleep(500) }
  await redeploy()
  const token = await C.readCode(rpc, TOKEN)
  const mint = newKey('mint')
  const u32 = C.u32le
  const rent = await rpc.call('getMinimumBalanceForRentExemption', [82])
  const mk = await build([mint.address, C.SYSTEM_PROGRAM, TOKEN], 2, [
    { program: 2, accounts: [0, 1], data: C.concat(u32(0), C.u64le(rent), C.u64le(82), C.addressBytes(TOKEN)) },
    { program: 3, accounts: [1], data: C.concat(new Uint8Array([20, 6]), C.addressBytes(payer.address), new Uint8Array([0])) },
  ])
  mk.signerCount = 2
  mk.signatures = [new Uint8Array(64), new Uint8Array(64)]
  const msg = C.serializeMessage(mk)
  mk.signatures = [ed25519.sign(msg, payer.secret), ed25519.sign(msg, mint.secret)]
  await rpc.call('sendTransaction', [C.toBase64(C.serializeTransaction(mk)), { encoding: 'base64', skipPreflight: true }])
  await sleep(1500)
  const holder = async () => {
    const owner = newKey(`o${++n}`).address
    const [account] = C.findProgramAddress([C.addressBytes(owner), C.addressBytes(TOKEN), C.addressBytes(mint.address)], ATA)
    return build([account, owner, mint.address, C.SYSTEM_PROGRAM, TOKEN, ATA], 5, [{ program: 6, accounts: [0, 1, 2, 3, 4, 5], data: new Uint8Array([1]) }])
  }
  const tx = await holder()
  const inner = await C.checkTransaction(rpc, tx, [C.makeApproval(token)])
  check('an app behind another app is found', inner.apps.some(a => a.program === TOKEN && !a.direct && a.approval), JSON.stringify(inner.apps))
  const innerLock = [C.lockFor(C.makeApproval(token))]
  const ok = await locked(tx, innerLock)
  check('inner app: approved code goes through', ok.passed, JSON.stringify(ok))
  await redeploy()
  check('inner app: the call still works without the lock', (await send(C.serializeTransaction(await holder()))) === null)
  const st = await locked(await holder(), innerLock)
  check('inner app: a swap one level down stops the transaction', !st.passed && st.stop?.program === TOKEN, JSON.stringify(st))
} catch (e) {
  failed++
  console.error(e)
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
stop()
