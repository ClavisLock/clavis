import { type Approval, Clavis, ClavisApi, defaultNodes, parseApproval, parseLockFile, TeamError, verifyTeam, writeLockFile } from 'clavis-sdk'
import { API, NODES, type SavedTeam, type Settings } from './shared.ts'

/*
 * Everything the extension keeps, in chrome.storage.local. The worker closes that storage to the scripts that run in pages, so
 * a site can neither read nor change it.
 */
const read = async <T>(key: string): Promise<T | undefined> => (await chrome.storage.local.get(key))[key] as T | undefined

/** Approvals are kept as the text of a lock file, the same form as everywhere else, and read just as strictly. */
export async function ownApprovals(): Promise<Approval[]> {
  const text = await read<string>('approvals')
  return text ? parseLockFile(text).apps : []
}
export const saveApprovals = (list: Approval[]) => chrome.storage.local.set({ approvals: writeLockFile({ apps: list.map(parseApproval) }) })
export async function putApprovals(list: Approval[]) {
  const names = new Set(list.map(a => a.program))
  await saveApprovals([...(await ownApprovals()).filter(a => !names.has(a.program)), ...list])
}
export const removeApproval = async (program: string) => saveApprovals((await ownApprovals()).filter(a => a.program !== program))

export async function settings(): Promise<Settings> {
  const s = await read<Partial<Settings>>('settings')
  return { node: s?.node ?? '', sites: s?.sites ?? {}, quiet: s?.quiet ?? [] }
}
export const changeSettings = async (change: Partial<Settings>) => chrome.storage.local.set({ settings: { ...(await settings()), ...change } })

export const teams = async (): Promise<SavedTeam[]> => (await read<SavedTeam[]>('teams')) ?? []
export const saveTeams = (list: SavedTeam[]) => chrome.storage.local.set({ teams: list })

const FRESH = 60
const OLDEST = 24 * 3600

/** Reads a team list and checks every signature. `before` is what is known already, so an older list is refused. */
export async function readTeam(id: string, before?: SavedTeam, api = new ClavisApi(API)): Promise<SavedTeam> {
  const { body, pin } = verifyTeam(id, await api.team(id), before?.pin)
  return { id, name: body.name, pin, approvals: body.approvals, readAt: Math.floor(Date.now() / 1000), closed: !!body.closed }
}

/** The team lists, read again when they are older than a minute. Without an answer the last checked one counts for a day. */
export async function freshTeams(): Promise<SavedTeam[]> {
  const list = await teams()
  if (!list.length) return []
  const now = Math.floor(Date.now() / 1000)
  let changed = false
  const next = await Promise.all(
    list.map(async t => {
      if (now - t.readAt < FRESH) return t
      try {
        const n = await readTeam(t.id, t)
        changed = true
        return n
      } catch (e) {
        if (e instanceof TeamError) throw new Error(`The team list "${t.name}" did not pass the check. ${e.message}`)
        if (now - t.readAt > OLDEST) throw new Error(`The team list "${t.name}" could not be read for a day.`)
        return t
      }
    }),
  )
  if (changed) await saveTeams(next)
  const closed = next.find(t => t.closed)
  if (closed) throw new Error(`The team list "${closed.name}" was closed by a member. Remove it in the settings.`)
  return next
}

/** The person's own node first, then the ones everybody uses. */
export const nodes = (s: Settings): string[] => [...(s.node ? [s.node] : []), ...(NODES.length ? NODES : defaultNodes(API))]

/** The lock with the person's own approvals and those of their teams. */
export async function openClavis(): Promise<{ clavis: Clavis; teamOf: (program: string) => SavedTeam | null }> {
  const [own, lists, s] = await Promise.all([ownApprovals(), freshTeams(), settings()])
  const all = [...own, ...lists.flatMap(t => t.approvals)]
  const clavis = new Clavis({ api: API, node: nodes(s), store: { read: () => all, write: () => Promise.reject(new Error('read only')) } })
  return { clavis, teamOf: program => (own.some(a => a.program === program) ? null : (lists.find(t => t.approvals.some(a => a.program === program)) ?? null)) }
}
