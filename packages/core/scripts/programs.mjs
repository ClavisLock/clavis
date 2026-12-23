// Saves the public programs the tests run against: Lighthouse, two versions of the SPL memo program, SPL token and its associated account program. Reads only.
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { hashCode, LIGHTHOUSE, programDataAddress, trimCode } from '../dist/index.js'
const RPC = process.env.CLAVIS_RPC ?? 'https://api.mainnet-beta.solana.com'
const account = async a => {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [a, { encoding: 'base64' }] }) })
  const v = (await r.json()).result.value
  return { owner: v.owner, data: Buffer.from(v.data[0], 'base64') }
}
const save = (name, code) => {
  const c = trimCode(new Uint8Array(code))
  writeFileSync(new URL(`../test/fixtures/${name}.bin.gz`, import.meta.url), gzipSync(c, { level: 9 }))
  console.log(name, c.length, hashCode(c))
}
save('lighthouse', (await account(programDataAddress(LIGHTHOUSE))).data.subarray(45))
save('memo-old', (await account('Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo')).data)
save('memo-new', (await account('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')).data)
save('token', (await account('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')).owner.startsWith('BPFLoaderU')
  ? (await account(programDataAddress('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'))).data.subarray(45)
  : (await account('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')).data)
save('ata', (await account('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')).data)
