import { type Approval, parseApproval } from './approvals.js'

export const LOCK_FILE = 'clavis.lock'
export class LockFileError extends Error {
  override name = 'LockFileError'
}

export interface LockFile {
  apps: Approval[]
}

/** Reads `clavis.lock`. Everything unexpected is an error: a lock file that is only half understood is worse than none. */
export function parseLockFile(text: string): LockFile {
  if (text.length > 2_000_000) throw new LockFileError('the file is too large')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new LockFileError('the file is not valid JSON')
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new LockFileError('the file must hold an object')
  const o = raw as Record<string, unknown>
  for (const k of Object.keys(o)) if (k !== 'clavis' && k !== 'apps') throw new LockFileError(`unknown field "${k.slice(0, 40)}"`)
  if (o.clavis !== 1) throw new LockFileError('unknown file version')
  if (!Array.isArray(o.apps)) throw new LockFileError('"apps" must be a list')
  const apps = o.apps.map((a, i) => {
    try {
      return parseApproval(a)
    } catch (e) {
      throw new LockFileError(`app ${i + 1}: ${(e as Error).message}`)
    }
  })
  const seen = new Set<string>()
  for (const a of apps) {
    if (seen.has(a.program)) throw new LockFileError(`${a.program} is listed twice`)
    seen.add(a.program)
  }
  return { apps }
}

const ORDER: (keyof Approval)[] = ['v', 'name', 'program', 'slot', 'codeHash', 'authority', 'rule', 'approvedAt', 'expiresAt', 'settings']

/** Writes the file the same way every time, sorted by address, so that a change shows up as a small diff. */
export function writeLockFile(file: LockFile): string {
  const apps = [...file.apps].sort((a, b) => (a.program < b.program ? -1 : 1)).map(a => Object.fromEntries(ORDER.filter(k => a[k] !== undefined).map(k => [k, a[k]])))
  return `${JSON.stringify({ clavis: 1, apps }, null, 2)}\n`
}

export interface LockFileChange {
  program: string
  name?: string
  /** `label` is the name or the approval date, which the lock does not use. */
  kind: 'added' | 'removed' | 'version' | 'key' | 'rule' | 'time-limit' | 'settings' | 'label'
  before?: Approval
  after?: Approval
}

/** Every difference between two lock files, one entry per fact, so that a review cannot miss one. */
export function compareLockFiles(before: LockFile, after: LockFile): LockFileChange[] {
  const out: LockFileChange[] = []
  const old = new Map(before.apps.map(a => [a.program, a]))
  const now = new Map(after.apps.map(a => [a.program, a]))
  for (const program of [...new Set([...old.keys(), ...now.keys()])].sort()) {
    const a = old.get(program)
    const b = now.get(program)
    const base = { program, ...((b ?? a)?.name ? { name: (b ?? a)!.name! } : {}), ...(a ? { before: a } : {}), ...(b ? { after: b } : {}) }
    if (!a) out.push({ ...base, kind: 'added' })
    else if (!b) out.push({ ...base, kind: 'removed' })
    else {
      if (a.slot !== b.slot || a.codeHash !== b.codeHash) out.push({ ...base, kind: 'version' })
      if (a.authority !== b.authority) out.push({ ...base, kind: 'key' })
      if (JSON.stringify(a.rule) !== JSON.stringify(b.rule)) out.push({ ...base, kind: 'rule' })
      if (a.expiresAt !== b.expiresAt) out.push({ ...base, kind: 'time-limit' })
      if (JSON.stringify(a.settings) !== JSON.stringify(b.settings)) out.push({ ...base, kind: 'settings' })
      if (a.name !== b.name || a.approvedAt !== b.approvedAt) out.push({ ...base, kind: 'label' })
    }
  }
  return out
}
