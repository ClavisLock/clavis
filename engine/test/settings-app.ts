// An app with settings, for the tests: an interface file on chain, and accounts that hold a fee, a switch, an admin key and a price feed.
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { addressBytes, concat, type ParsedTransaction, u32le, u64le } from '@clavis/core'
import { metadataAddress, METADATA_PROGRAM } from '../src/sources.ts'
import { type FakeChain, wallet } from './fake-chain.ts'
import { callApps } from './world.ts'

export const CONFIG = wallet('settings account')
export const CONFIG2 = wallet('second settings account')
export const ADMIN = wallet('settings admin')
export const FEED = wallet('price feed')
export const TAG = [...createHash('sha256').update('account:Config').digest().subarray(0, 8)]

const field = (name: string, type: unknown) => ({ name, type })
export const FIELDS = [field('trade_fee_bps', 'u16'), field('paused', 'bool'), field('admin', 'pubkey'), field('total_volume', 'u64'), field('price_feed', 'pubkey'), field('max_leverage', 'u32'), field('crank_rate', 'u64')]
/** `modern`: the form Anchor writes since 0.30. */
export const idl = (fields = FIELDS, more: { name: string; fields: unknown[] }[] = [], modern = true) => {
  const all = [{ name: 'Config', fields }, ...more]
  const tag = (n: string) => [...createHash('sha256').update(`account:${n}`).digest().subarray(0, 8)]
  const type = (f: unknown[]) => ({ kind: 'struct', fields: f })
  return modern
    ? { address: '', metadata: { name: 'memo', version: '0.1.0', spec: '0.1.0' }, instructions: [], accounts: all.map(a => ({ name: a.name, discriminator: tag(a.name) })), types: all.map(a => ({ name: a.name, type: type(a.fields) })) }
    : { version: '0.1.0', name: 'memo', instructions: [], accounts: all.map(a => ({ name: a.name, type: type(a.fields.map((f: any) => ({ ...f, type: f.type === 'pubkey' ? 'publicKey' : f.type }))) })) }
}

export function publish(chain: FakeChain, program: string, file: unknown = idl()) {
  const packed = new Uint8Array(deflateSync(JSON.stringify(file)))
  const head = new Uint8Array(96)
  head[0] = 2
  head[84] = 2
  head.set(u32le(packed.length), 87)
  chain.accounts.set(metadataAddress(program, 'idl'), { owner: METADATA_PROGRAM, data: concat(head, packed) })
}

export interface Values {
  fee?: number
  paused?: boolean
  admin?: string
  volume?: number
  feed?: string
  leverage?: number
  crank?: number
}
const held = new WeakMap<FakeChain, Map<string, Values>>()
/** Writes the settings account. Values that are not named stay as they are. */
export function setSettings(chain: FakeChain, program: string, change: Values = {}, address = CONFIG) {
  const all = held.get(chain) ?? held.set(chain, new Map()).get(chain)!
  const v = { ...all.get(address), ...change }
  all.set(address, v)
  chain.accounts.set(address, {
    owner: program,
    data: concat(new Uint8Array(TAG), u32le(v.fee ?? 30).subarray(0, 2), new Uint8Array([v.paused ? 1 : 0]), addressBytes(v.admin ?? ADMIN), u64le(v.volume ?? 0), addressBytes(v.feed ?? FEED), u32le(v.leverage ?? 20), u64le(v.crank ?? 1)),
  })
  chain.tick()
}

/** A call of an app that lists its settings account, the way a swap does. */
export function callWith(program: string, accounts = [CONFIG], options: Parameters<typeof callApps>[1] = {}): ParsedTransaction {
  const tx = callApps([program], options)
  return { ...tx, accounts: [...tx.accounts, ...accounts], readonlyOthers: tx.readonlyOthers + accounts.length }
}
