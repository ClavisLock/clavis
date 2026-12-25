import { ClavisApi, mergeApprovals, parseLockFile, sameApprovals, SyncError, SyncKey, syncApprovals, writeLockFile } from 'clavis-sdk'
import { API } from './shared.ts'
import { ownApprovals, saveApprovals } from './store.ts'

/*
 * One list with the person's phone and the Clavis site. The worker alone does the rounds, so two windows never save at once. The
 * code is kept next to the approvals, out of reach of every page.
 */
interface Saved {
  code: string
  base: string
  seq: number
  at: number
}
export interface SyncView {
  on: boolean
  code: string
  at: number
  error: string
}
const KEY = 'sync'
const EMPTY = writeLockFile({ apps: [] })
const FRESH = 10_000
/** A signature does not wait longer than this for the shared list. The list that is here counts then. */
const PATIENCE = 2500
const now = () => Math.floor(Date.now() / 1000)
const read = async (): Promise<Saved | null> => ((await chrome.storage.local.get(KEY))[KEY] as Saved | undefined) ?? null
const write = (s: Saved | null) => (s ? chrome.storage.local.set({ [KEY]: s }) : chrome.storage.local.remove(KEY))
export async function syncView(): Promise<SyncView> {
  const [s, e] = await Promise.all([read(), chrome.storage.local.get('syncError')])
  return { on: !!s, code: s?.code ?? '', at: s?.at ?? 0, error: (e.syncError as string | undefined) ?? '' }
}

let line: Promise<unknown> = Promise.resolve()
let last = 0
/** Rounds and changes of the code, one after the other. */
function next<T>(f: () => Promise<T>): Promise<T> {
  const r = line.then(f, f)
  line = r.catch(() => {})
  return r
}
async function round() {
  const api = new ClavisApi(API)
  for (let i = 0; i < 4; i++) {
    const s = await read()
    if (!s) return
    const mine = await ownApprovals()
    const r = await syncApprovals(api, SyncKey.parse(s.code), { base: parseLockFile(s.base).apps, seq: s.seq }, mine)
    if (!r) {
      await chrome.storage.local.set({ syncError: 'Sharing was ended on another device. The list stays here as it is.' })
      return write(null)
    }
    const here = await ownApprovals()
    const quiet = sameApprovals(here, mine)
    const list = quiet ? r.list : mergeApprovals(mine, here, r.list)
    await write({ code: s.code, base: writeLockFile({ apps: r.base }), seq: r.seq, at: now() })
    if (!sameApprovals(list, here)) await saveApprovals(list)
    if (quiet) break
  }
  last = Date.now()
  await chrome.storage.local.remove('syncError')
}
const told = (f: () => Promise<void>) => next(f).catch(async e => {
  const text = e instanceof Error ? e.message : 'The shared list could not be reached.'
  if (await read()) await chrome.storage.local.set({ syncError: text })
  throw new Error(text)
})

// ---- what the worker does ----

export type SyncAsk = 'round' | 'share' | 'leave' | 'end' | { join: string }
export async function doSync(ask: SyncAsk): Promise<void> {
  if (ask === 'round') return told(round)
  if (ask === 'leave') return next(async () => (await write(null), await chrome.storage.local.remove('syncError')))
  if (ask === 'share')
    return told(async () => {
      if (!(await read())) await write({ code: SyncKey.create().code, base: EMPTY, seq: 0, at: 0 })
      await round()
    })
  const api = new ClavisApi(API)
  if (ask === 'end')
    return told(async () => {
      const s = await read()
      if (!s) return
      const key = SyncKey.parse(s.code)
      let seq = s.seq
      for (let i = 0; i < 5; i++) {
        if (await api.saveSync(key.id, key.end(seq + 1))) return write(null)
        seq = (await api.readSync(key.id))?.seq ?? seq
      }
      throw new SyncError('Another device is saving right now. Try again in a moment.')
    })
  return told(async () => {
    const key = SyncKey.parse(ask.join)
    if ((await read())?.code !== key.code) {
      const box = await api.readSync(key.id)
      if (!box || !('box' in box) || !(await key.open(box))) throw new SyncError('There is no shared list behind this code. Make a new one on your other device.')
      await write({ code: key.code, base: EMPTY, seq: 0, at: 0 })
    }
    await round()
  })
}
/** Before a transaction is locked: the newest list, when it can be had quickly. */
export async function inStep(): Promise<void> {
  if (Date.now() - last < FRESH || !(await read())) return
  await Promise.race([doSync('round').catch(() => {}), new Promise(r => setTimeout(r, PATIENCE))])
}
/** The list changed in one of the extension's windows. */
export async function afterChange(): Promise<void> {
  const s = await read()
  if (s && !sameApprovals(await ownApprovals().catch(() => []), parseLockFile(s.base).apps)) await doSync('round').catch(() => {})
}

// ---- what the windows ask of it ----

export async function askSync(ask: SyncAsk): Promise<void> {
  const r = (await chrome.runtime.sendMessage({ type: 'sync', ask })) as { error?: string } | undefined
  if (r?.error) throw new Error(r.error)
}
