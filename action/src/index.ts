import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { check } from './check.js'

const input = (name: string) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim()
const data = (t: string) => t.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
const property = (t: string) => data(t).replace(/:/g, '%3A').replace(/,/g, '%2C')
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8_000_000 })

/** The lock file on the branch this will be merged into. undefined when there is no such branch. */
function onBase(file: string): string | null | undefined {
  const base = process.env.GITHUB_BASE_REF
  if (!base || !/^[\w./-]+$/.test(base) || base.startsWith('-')) return undefined
  try {
    git('fetch', '--no-tags', '--depth=1', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`)
  } catch {
    // already there, or no network. The next line decides.
  }
  try {
    git('rev-parse', '--verify', `refs/remotes/origin/${base}`)
  } catch {
    return undefined
  }
  try {
    return git('show', `refs/remotes/origin/${base}:${file}`)
  } catch {
    return null
  }
}

try {
  const file = (input('file') || 'clavis.lock').replace(/^\.\//, '')
  const r = await check({
    file, now: existsSync(file) ? readFileSync(file, 'utf8') : null, before: onBase(file), node: input('node').split(',').map(s => s.trim()).filter(Boolean), api: input('api'), onChange: input('on-change') === 'warn' ? 'warn' : 'fail',
  })
  for (const n of r.notes) console.log(`::${n.level} file=${property(file)}${n.line ? `,line=${n.line}` : ''},title=${property(n.title)}::${data(n.message)}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, r.summary)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `ok=${r.ok}\nchanged-apps=${r.changedApps.join(',')}\nchanged-approvals=${new Set(r.changes.filter(c => c.kind !== 'label').map(c => c.program)).size}\n`)
  if (!r.notes.length) console.log('Every app runs the code you approved.')
  process.exitCode = r.failed ? 1 : 0
} catch (e) {
  console.log(`::error title=Clavis::${data(e instanceof Error ? e.message : String(e))}`)
  process.exitCode = 1
}
