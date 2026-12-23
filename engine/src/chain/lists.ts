import { base58encode, fromBase64, parseLoaderAccount, u32le, u64le, UPGRADEABLE_LOADER } from '@clavis/core'
import type { SolanaNode } from './node.ts'

export interface DataHeader {
  pda: string
  slot: number
  authority: string | null
}
export interface UploadHeader {
  address: string
  authority: string | null
  size: number
}

type Raw = { pubkey: string; account: { data: [string, string]; space?: number } }

const type = (n: number) => ({ memcmp: { offset: 0, bytes: base58encode(u32le(n)) } })
const list = (node: SolanaNode, filters: object[], length: number, priority: number) =>
  node.call<Raw[]>('getProgramAccounts', [UPGRADEABLE_LOADER, { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length }, filters }], priority)

function headers(rows: Raw[]): DataHeader[] {
  return rows.flatMap(r => {
    const h = parseLoaderAccount(fromBase64(r.account.data[0]))
    return h?.kind === 'programData' ? [{ pda: r.pubkey, slot: h.slot, authority: h.authority }] : []
  })
}

export const WINDOW = 65_536

/** Apps whose last deploy lies in one window of 65,536 slots. The filter compares the upper bytes of the slot. */
export async function deployedInWindow(node: SolanaNode, window: number, priority = 1): Promise<DataHeader[]> {
  const upper = u64le(BigInt(window) * BigInt(WINDOW)).slice(2)
  return headers(await list(node, [type(3), { memcmp: { offset: 6, bytes: base58encode(upper) } }], 45, priority))
}

/** Every app that exists, with its deploy slot and key. About 8 MB. */
export const allHeaders = async (node: SolanaNode): Promise<DataHeader[]> => headers(await list(node, [type(3)], 45, 1))

/** Which app each code account belongs to. About 25 MB, most of it closed apps. */
export async function allPrograms(node: SolanaNode): Promise<Map<string, string>> {
  const rows = await list(node, [{ dataSize: 36 }, type(2)], 36, 1)
  const out = new Map<string, string>()
  for (const r of rows) {
    const h = parseLoaderAccount(fromBase64(r.account.data[0]))
    if (h?.kind === 'program') out.set(h.programData, r.pubkey)
  }
  return out
}

export async function programOf(node: SolanaNode, pda: string): Promise<string | null> {
  const rows = await list(node, [{ dataSize: 36 }, type(2), { memcmp: { offset: 4, bytes: pda } }], 0, 1)
  return rows[0]?.pubkey ?? null
}

/** Every open upload. */
export async function openUploads(node: SolanaNode): Promise<UploadHeader[]> {
  const rows = await list(node, [type(1)], 37, 1)
  return rows.flatMap(r => {
    const h = parseLoaderAccount(fromBase64(r.account.data[0]))
    return h?.kind === 'buffer' ? [{ address: r.pubkey, authority: h.authority, size: Math.max(0, (r.account.space ?? 37) - 37) }] : []
  })
}
