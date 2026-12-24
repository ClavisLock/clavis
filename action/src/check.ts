import { type Approval, Clavis, compareLockFiles, describeStatus, type LockFile, type LockFileChange, memoryStore, parseLockFile, SITE_ADDRESS } from 'clavis-sdk'

export interface CheckInput {
  file: string
  /** Text of the lock file, null when it does not exist. */
  now: string | null
  /** Text of the lock file on the branch this will be merged into, undefined when there is nothing to compare with. */
  before?: string | null
  node?: string[]
  api?: string
  onChange: 'fail' | 'warn'
}
export interface Note {
  level: 'error' | 'warning' | 'notice'
  title: string
  message: string
  line?: number
}
export interface CheckResult {
  ok: boolean
  failed: boolean
  changedApps: string[]
  changes: LockFileChange[]
  notes: Note[]
  summary: string
}

/** Text from a pull request can hold anything, so nothing in it may act as markdown or HTML. */
export const plain = (t: string) => t.replace(/[^\p{L}\p{N} .,_-]/gu, c => `&#${c.codePointAt(0)};`)
const label = (a: { name?: string | undefined; program: string }) => (a.name ? `${plain(a.name)}<br><code>${a.program}</code>` : `<code>${a.program}</code>`)
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10)

const holder = (a: string | null) => (a === null ? 'nobody' : `<code>${a}</code>`)
function changeLine(c: LockFileChange): string {
  const b = c.before as Approval
  const a = c.after as Approval
  switch (c.kind) {
    case 'added':
      return `New approval, deploy slot ${a.slot}, key held by ${holder(a.authority)}, settings: ${settingsLine(a)}`
    case 'removed':
      return `Approval removed, it was deploy slot ${b.slot}`
    case 'version':
      return `Approved version: slot ${b.slot} becomes ${a.slot}<br>code <code>${b.codeHash.slice(0, 16)}</code> becomes <code>${a.codeHash.slice(0, 16)}</code>`
    case 'key':
      return `Approved upgrade key: ${holder(b.authority)} becomes ${holder(a.authority)}`
    case 'rule':
      return `Rule: ${ruleText(b)} becomes ${ruleText(a)}`
    case 'settings':
      return `Approved settings: ${settingsLine(b)} become ${settingsLine(a)}`
    case 'time-limit':
      return `Time limit: ${b.expiresAt ? day(b.expiresAt) : 'none'} becomes ${a.expiresAt ? day(a.expiresAt) : 'none'}`
    case 'label':
      return 'Name or approval date'
  }
}
/** How much of the settings an approval covers. A list that got shorter covers less. */
const settingsLine = (a: Approval) => {
  const n = a.settings?.accounts.reduce((sum, x) => sum + a.settings!.types[x.type]!.fields.length, 0) ?? 0
  return n ? `${n} ${n === 1 ? 'value' : 'values'} in ${a.settings!.accounts.length} ${a.settings!.accounts.length === 1 ? 'account' : 'accounts'}` : 'none'
}
const ruleText = (a: Approval) => `${a.rule.code === 'exact' ? 'only this version' : a.rule.code === 'wait' ? `newer code after ${a.rule.waitSeconds} seconds` : 'any version'}${a.rule.key ? ', same key' : ''}`

export async function check(input: CheckInput, fetcher?: typeof fetch): Promise<CheckResult> {
  const out: CheckResult = { ok: false, failed: true, changedApps: [], changes: [], notes: [], summary: '' }
  const stop = (message: string): CheckResult => {
    out.notes.push({ level: 'error', title: 'clavis.lock', message })
    out.summary = `## Clavis\n\n${plain(message)}\n`
    return out
  }
  if (input.now === null) return stop(`There is no ${input.file} in this repository. Make one with: npx clavis-sdk approve <app>`)
  let file: LockFile
  try {
    file = parseLockFile(input.now)
  } catch (e) {
    return stop(`${input.file} cannot be used: ${(e as Error).message}`)
  }
  let old: LockFile | null = null
  if (input.before !== undefined)
    try {
      old = input.before === null ? { apps: [] } : parseLockFile(input.before)
    } catch {
      old = { apps: [] }
    }
  if (old) out.changes = compareLockFiles(old, file)

  const clavis = new Clavis({ store: memoryStore(file.apps), ...(input.node?.length ? { node: input.node } : {}), ...(input.api ? { api: input.api } : {}), ...(fetcher ? { fetch: fetcher } : {}) })
  const states = await clavis.check()
  const lines = input.now.split('\n')
  const lineOf = (program: string) => lines.findIndex(l => l.includes(program)) + 1 || undefined
  const bad = states.filter(s => s.status.status !== 'same' && s.status.status !== 'accepted')
  out.changedApps = bad.map(s => s.approval.program)
  out.ok = !bad.length
  out.failed = !out.ok && input.onChange === 'fail'
  for (const s of bad) out.notes.push({ level: input.onChange === 'fail' ? 'error' : 'warning', title: `${s.approval.name ?? s.approval.program} is not what you approved`, message: `${s.message} See ${SITE_ADDRESS}/apps/${s.approval.program}`, line: lineOf(s.approval.program) })
  for (const c of out.changes.filter(c => c.kind !== 'label')) out.notes.push({ level: 'notice', title: `This pull request changes an approval`, message: `${c.name ?? c.program}: ${c.kind}`, line: lineOf(c.program) })

  // a new or moved approval is also held against the chain: the hash in the file has to be the code at that slot
  for (const c of out.changes.filter(c => c.kind === 'added' || c.kind === 'version')) {
    const s = states.find(x => x.approval.program === c.program)!
    if (s.state.slot !== c.after!.slot) continue
    const code = await clavis.look(c.program)
    if (code.codeHash === c.after!.codeHash) continue
    out.ok = false
    out.failed = true
    out.notes.push({ level: 'error', title: 'The code hash is not right', message: `${c.name ?? c.program}: the file names a code hash that is not the code at slot ${c.after!.slot}.`, line: lineOf(c.program) })
  }

  const rows = states.map(s => `| ${bad.includes(s) ? 'Stop' : 'Same'} | ${label(s.approval)} | ${plain(describeStatus(s.status))} |`)
  out.summary = [
    '## Clavis', '',
    bad.length ? `${bad.length} of ${states.length} apps are not what you approved.` : `Every app in ${plain(input.file)} is what you approved.`, '',
    ...(rows.length ? ['| | App | |', '|---|---|---|', ...rows, ''] : []),
    ...(old ? (out.changes.length ? ['### Approvals this pull request changes', '', 'Look at each one as closely as at code. An approval decides what your transactions may run.', '', '| App | Change |', '|---|---|', ...out.changes.map(c => `| ${label(c)} | ${changeLine(c)} |`), ''] : ['This pull request changes no approvals.', '']) : []),
  ].join('\n')
  return out
}
