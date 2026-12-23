import { cleanText } from '@clavis/core'
import type { Comparison } from '../program/compare.ts'
import type { ReplayResult } from '../program/replay.ts'
import type { EventRow } from '../watch.ts'
import { type Holder, holderText } from '../holders.ts'
import { hush, quotable } from './check.ts'
import { isControlName } from './levels.ts'

export type EvidenceKind =
  | 'same-code' | 'instruction-added' | 'instruction-removed' | 'inputs' | 'text-added' | 'text-removed' | 'number' | 'address' | 'constants' | 'functions' | 'where' | 'size' | 'system-call-added' | 'system-call-removed'
  | 'app-added' | 'app-removed' | 'key' | 'test-same' | 'test-different' | 'test-stopped' | 'rebuilt' | 'source' | 'security'

/** One fact, found by reading or running code. Sentences may only say what is in one of these. */
export interface Evidence {
  id: string
  kind: EvidenceKind
  /** One line for people. */
  title: string
  /** What was seen, in the program's own words where possible. */
  detail: string[]
  /** Where it was seen. */
  where: string
}

const LIMIT = 24
const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const s = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
export const kb = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000)).toLocaleString('en-US')} KB`)

export function buildEvidence(e: Pick<EventRow, 'kind' | 'from_key' | 'to_key'> & { program?: string }, c: Comparison | null, replays: ReplayResult[], more: { from?: Holder | null; to?: Holder | null; names?: Map<string, string> } = {}): Evidence[] {
  const out: Evidence[] = []
  const add = (kind: EvidenceKind, title: string, detail: string[], where: string) => out.push({ id: `e${out.length + 1}`, kind, title, detail: detail.map(d => cleanText(d, 300)), where })
  if (e.kind === 'key' || e.kind === 'frozen' || (e.kind === 'change' && e.from_key && e.from_key !== e.to_key))
    add('key', e.to_key === null ? 'The upgrade key was removed' : 'The upgrade key moved', [`Before: ${holderText(more.from ?? null)}`, `Now: ${holderText(more.to ?? null)}`], 'Upgrade key in the app\'s ProgramData account')
  if (!c) return out
  if (c.sameCode) {
    add('same-code', 'The code is the same as before', [`${kb(c.size.to)} of code, same SHA-256`], 'SHA-256 of both versions')
    return out
  }
  const where = 'Names the program logs, checked in both versions'
  for (const n of c.instructions.added.slice(0, LIMIT)) add('instruction-added', `New instruction ${n}`, [n], where)
  for (const n of c.instructions.removed.slice(0, LIMIT)) add('instruction-removed', `Instruction ${n} is gone`, [n], where)
  for (const x of c.shape.slice(0, 12)) {
    const d = [
      ...(x.args?.added.map(a => `new input ${a}`) ?? []), ...(x.args?.removed.map(a => `input gone ${a}`) ?? []), ...(x.accounts?.added.map(a => `new account ${a}`) ?? []), ...(x.accounts?.removed.map(a => `account gone ${a}`) ?? []),
    ]
    add('inputs', `${x.name} takes different inputs`, d.slice(0, 12), 'Interface file on chain, before and after')
  }
  const tested = replays.filter(r => r.before.ok)
  const same = tested.filter(r => r.same === true || (r.after.ok && !r.differences.length))
  const stopped = tested.filter(r => !r.after.ok)
  const different = tested.filter(r => r.after.ok && r.differences.length)
  const run = 'Same accounts, old code and new code, run side by side in a local Solana'
  if (different.length) add('test-different', `${s(different.length, 'of', 'of')} ${s(tested.length, 'real transaction')} gave other amounts`, different.slice(0, 6).flatMap(describeDifference), run)
  if (stopped.length)
    add('test-stopped', `${stopped.length} of ${s(tested.length, 'real transaction')} ran on the old code and stopped on the new code`, [...new Set(stopped.map(r => `${label(r)}: ${r.after.error ?? 'stopped'}`))].slice(0, 6), run)
  if (same.length) add('test-same', `${same.length} of ${s(tested.length, 'real transaction')} gave the same result on both versions`, named(same), run)
  for (const n of c.numbers.slice(0, 8)) add('number', `The number ${n.from} became ${n.to}`, [n.texts.length ? `In a function that also holds the text "${n.texts[0]}"` : 'In a function that is otherwise the same'], 'Machine code of both versions')
  const name = (a: string) => (more.names?.get(a) ? `${more.names.get(a)} (${a})` : a)
  for (const x of (c.addresses ?? []).slice(0, 8)) add('address', 'An address in the code changed', [`Before: ${name(x.from)}`, `Now: ${name(x.to)}`], 'Same place of the same function in both versions')
  if (c.constants.length) add('constants', `${s(c.constants.length, 'long constant')} changed`, [...c.constants.slice(0, 8).map(x => `${x.from} became ${x.to}`), c.constants.length === 4 ? 'Four constants of this length together are as long as one address' : 'Constants this long are mostly parts of addresses or fingerprints'], 'Machine code of both versions')
  if (c.texts.added.length) add('text-added', `${s(c.texts.added.length, 'new text')} in the program`, readable(c.texts.added).slice(0, 14), 'Text inside the program file, new version only')
  if (c.texts.removed.length) add('text-removed', `${s(c.texts.removed.length, 'text')} no longer in the program`, readable(c.texts.removed).slice(0, 14), 'Text inside the program file, old version only')
  const others = (l: string[]) => l.filter(a => a !== e.program)
  const apps = (n: number) => (n === 1 ? 'another app' : `${n} other apps`)
  if (others(c.mentions.added).length) add('app-added', `The program now names ${apps(others(c.mentions.added).length)}`, others(c.mentions.added).slice(0, 10).map(name), 'App addresses written into the program')
  if (others(c.mentions.removed).length) add('app-removed', `The program no longer names ${apps(others(c.mentions.removed).length)}`, others(c.mentions.removed).slice(0, 10).map(name), 'App addresses written into the program')
  if (!c.rebuilt && c.syscalls.added.length) add('system-call-added', 'It uses more of Solana\'s own functions', c.syscalls.added, 'System calls in the machine code')
  if (!c.rebuilt && c.syscalls.removed.length) add('system-call-removed', 'It uses fewer of Solana\'s own functions', c.syscalls.removed, 'System calls in the machine code')
  for (const x of c.security) add('security', `The app's own ${x.field.replace(/_/g, ' ')} entry changed`, [`Before: ${x.from ?? 'none'}`, `Now: ${x.to ?? 'none'}`], 'security.txt inside the program')
  if (c.rebuilt) add('rebuilt', 'Rebuilt with a different compiler', [`Program format ${c.sbpf.from} before, ${c.sbpf.to} now`, `${c.functions.same} of ${c.functions.to} functions are exactly the same`], 'Machine code of both versions')
  else add('functions', functionsLine(c.functions), [`${c.functions.same} of ${c.functions.to} functions are exactly the same`, ...(c.functions.lines ? [`${s(c.functions.lines, 'function')} differ${c.functions.lines === 1 ? 's' : ''} only in numbers that look like line numbers of the source`] : [])], 'Machine code of both versions')
  if (c.where) {
    const { instructions: l, shared } = c.where
    const title = l.length ? `The changed code is in ${l.length <= 4 ? list([...l, ...(shared ? ['parts that many instructions share'] : [])]) : `${s(l.length, 'instruction')}${shared ? ' and parts that many instructions share' : ''}`}` : 'The changed code is shared by many instructions'
    add('where', title, [...l.slice(0, 12), ...(shared ? [`${s(shared, 'changed function')} shared by many instructions`] : [])], 'Followed the calls from each instruction in the new version')
  }
  if (Math.abs(c.size.to - c.size.from) > 400) add('size', `The program ${c.size.to > c.size.from ? 'grew' : 'shrank'} ${kb(c.size.from) === kb(c.size.to) ? `by ${Math.abs(c.size.to - c.size.from).toLocaleString('en-US')} bytes` : `from ${kb(c.size.from)} to ${kb(c.size.to)}`}`, [`${c.size.from} bytes before, ${c.size.to} bytes now`], 'Size of both versions')
  return out
}

/** Whole sentences first. Many texts in a program are cut into pieces, and a piece tells nobody anything. */
const isSentence = (t: string) => t.split('(').length === t.split(')').length && /[a-z0-9.!?]$/i.test(t) && (/^[A-Z][a-z]+(?:[ '_-][\w'"(),.-]+){1,}$/.test(t) || /^[A-Za-z][a-z]+(?: [\w'"(),.-]+){2,}$/.test(t))
const example = (t: string) => isSentence(t) && quotable(t)
const readable = (l: string[]) => [...l.filter(example), ...l.filter(t => !example(t))]

/** "3 functions changed, 1 added", without the counts that are zero. */
function functionsLine(f: Comparison['functions']): string {
  const parts = ([['changed', f.changed], ['added', f.added], ['removed', f.removed]] as const).filter(p => p[1] > 0)
  if (!parts.length) return f.lines ? 'Only line numbers of the source moved' : 'Every function is the same as before'
  return parts.map(([word, n], i) => (i ? `${n.toLocaleString('en-US')} ${word}` : `${s(n, 'function')} ${word}`)).join(', ')
}

const label = (r: ReplayResult) => (r.instruction === 'unnamed' ? 'An instruction without a logged name' : r.instruction)
const named = (l: ReplayResult[]) => {
  const names = [...new Set(l.map(r => r.instruction))].filter(n => n !== 'unnamed').slice(0, 6)
  return [names.length ? list(names) : 'The app does not log the names of its instructions']
}

function describeDifference(r: ReplayResult): string[] {
  return r.differences.slice(0, 2).map(d => {
    const a = BigInt(d.before)
    const b = BigInt(d.after)
    const share = a !== 0n ? Number(((b - a) * 1_000_000n) / (a < 0n ? -a : a)) / 10_000 : null
    return `${label(r)}: ${d.mine ? 'the user\'s account' : 'an account of the app'} moved by ${d.before} on the old code and ${d.after} on the new code${share !== null && share !== 0 ? ` (${share > 0 ? '+' : ''}${share}%)` : ''}`
  })
}

export interface Sentence {
  text: string
  evidence: string[]
}
export interface Explanation {
  headline: string
  sentences: Sentence[]
  evidence: Evidence[]
  /** `rules`: written from the findings by fixed rules. `model`: written by a language model and checked against the evidence. */
  by: 'rules' | 'model'
}

/** A complete explanation without any language model. */
export function explainByRules(evidence: Evidence[]): Explanation {
  const of = (...k: EvidenceKind[]) => evidence.filter(e => k.includes(e.kind))
  const ids = (l: Evidence[]) => l.map(e => e.id)
  const out: Sentence[] = []
  const push = (text: string, l: Evidence[]) => l.length && out.push({ text: hush(text), evidence: ids(l) })
  const added = of('instruction-added')
  const removed = of('instruction-removed')
  const some = (l: Evidence[]) => (l.length > 5 ? `, among them ${list(l.slice(0, 4).map(e => e.detail[0]!))}` : `: ${list(l.map(e => e.detail[0]!))}`)
  const names = (l: Evidence[]) => list(l.map(e => e.detail[0]!))
  const key = of('key')[0]
  if (key?.title === 'The upgrade key was removed') push('Nobody can change this app any more, because its upgrade key was removed.', [key])
  else if (key) {
    const now = key.detail[1]!.replace(/^Now: /, '')
    push(`The key that can change this app moved.${now === 'Not known' ? '' : ` It is now held by ${lower(now)}.`}`, [key])
  }
  if (of('same-code').length) push('This deploy holds exactly the same code as before.', of('same-code'))
  if (added.length) push(`${added.length === 1 ? 'One instruction was' : `${added.length} instructions were`} added${some(added)}.`, added)
  if (removed.length) push(`${removed.length === 1 ? 'One instruction was' : `${removed.length} instructions were`} removed${some(removed)}.`, removed)
  const control = [...added, ...removed].filter(e => isControlName(e.detail[0]!)).slice(0, 5)
  if (control.length) push(`${control.length === 1 ? 'The name' : 'The names'} ${names(control)} ${control.length === 1 ? 'speaks' : 'speak'} of control over the app.`, control)
  const inputs = of('inputs')
  if (inputs.length) push(`${inputs.length === 1 ? 'One instruction takes' : `${inputs.length} instructions take`} different inputs: ${list(inputs.slice(0, 5).map(e => e.title.replace(/ takes different inputs$/, '')))}.`, inputs)
  for (const t of of('test-different')) push(`The same transactions did not all give the same result: ${lower(t.title)}.`, [t])
  for (const t of of('test-stopped')) push(`${t.title}.`, [t])
  for (const t of of('test-same')) push(`In a side by side test, ${lower(t.title)}.`, [t])
  const numbers = of('number')
  if (numbers.length) push(`${numbers.length === 1 ? 'A number' : `${numbers.length} numbers`} in the code changed: ${list(numbers.slice(0, 3).map(n => n.title.replace(/^The number (\S+) became (\S+)$/, '$1 became $2')))}.`, numbers)
  const moved = of('address')
  if (moved.length === 1) push(`An address in the code changed. It was ${moved[0]!.detail[0]!.replace('Before: ', '')} and is now ${moved[0]!.detail[1]!.replace('Now: ', '')}.`, moved)
  else if (moved.length) push(`${moved.length} addresses in the code changed.`, moved)
  for (const k of of('constants')) push(`${k.title} in the code, ${/^Four constants/.test(k.detail.at(-1)!) ? 'together as long as one address' : 'the kind that is mostly part of an address or a fingerprint'}.`, [k])
  const ta = of('text-added')
  if (ta.length) push(`The program holds ${lower(ta[0]!.title.replace(/ in the program$/, ''))}${forExample(ta[0]!)}.`, ta)
  const tr = of('text-removed')
  if (tr.length) push(`${tr[0]!.title}${forExample(tr[0]!)}.`, tr)
  for (const a of of('app-added', 'app-removed')) push(`${a.title}${a.detail.length > 3 ? ', among them' : ':'} ${list(a.detail.slice(0, 3))}.`, [a])
  for (const x of of('security')) push(`${x.title}.`, [x])
  const rebuilt = of('rebuilt')
  if (rebuilt.length) push('It was rebuilt with a different compiler, so most of the machine code moved. That alone says nothing about what it does.', rebuilt)
  for (const w of of('where')) push(`${w.title}${/ is in \d+ instructions/.test(w.title) ? `, among them ${list(w.detail.slice(0, 3))}` : ''}.`, [w])
  const fn = of('functions')
  if (fn.length) push(fn[0]!.title.startsWith('Every') ? (evidence.length === 1 ? 'The file is a different one, but every function, text and number in it is the same as before.' : 'Every function is the same as before.') : `In the machine code, ${lower(fn[0]!.title)}.`, fn)
  if (!out.length && evidence[0]) push(`${evidence[0].title}.`, [evidence[0]])
  return { headline: headline(evidence), sentences: out.slice(0, 8), evidence, by: 'rules' }
}

const forExample = (e: Evidence) => (example(e.detail[0]!) ? `, for example "${e.detail[0]}"` : '')
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)

export function headline(evidence: Evidence[]): string {
  const n = (k: EvidenceKind) => evidence.filter(e => e.kind === k).length
  const key = evidence.find(e => e.kind === 'key')
  if (n('same-code')) return key ? key.title : 'Deployed again, same code'
  const added = n('instruction-added')
  const removed = n('instruction-removed')
  const parts: string[] = []
  if (key) parts.push(key.title)
  if (added && removed) parts.push(`${s(added, 'instruction')} added, ${removed} removed`)
  else if (added) parts.push(added === 1 ? `New instruction ${evidence.find(e => e.kind === 'instruction-added')!.detail[0]}` : `${added} new instructions`)
  else if (removed) parts.push(removed === 1 ? `Instruction ${evidence.find(e => e.kind === 'instruction-removed')!.detail[0]} removed` : `${removed} instructions removed`)
  if (parts.length < 2) {
    if (n('test-different')) parts.push('other amounts for the same transaction')
    else if (n('test-stopped')) parts.push('some transactions now stop')
    else if (n('inputs')) parts.push(`${s(n('inputs'), 'instruction')} with different inputs`)
    else if (n('address')) parts.push(n('address') === 1 ? 'An address in the code changed' : `${n('address')} addresses in the code changed`)
    else if (n('number')) parts.push(n('number') === 1 ? evidence.find(e => e.kind === 'number')!.title : `${n('number')} numbers changed`)
    else if (!parts.length && n('constants')) parts.push(evidence.find(e => e.kind === 'constants')!.title)
    else if (!parts.length && n('rebuilt')) parts.push('Rebuilt with a different compiler')
    else if (!parts.length && n('where') && !/shared by| is in \d+ instructions/.test(evidence.find(e => e.kind === 'where')!.title)) parts.push(evidence.find(e => e.kind === 'where')!.title.replace('The changed code is in', 'Changed code in').replace('parts that many instructions share', 'shared parts'))
    else if (!parts.length && (n('text-added') || n('text-removed')) && evidence.find(e => e.kind === 'functions')?.title === 'Every function is the same as before') parts.push('Texts in the program changed')
    else if (!parts.length && n('functions')) parts.push(evidence.find(e => e.kind === 'functions')!.title)
  }
  const text = parts.slice(0, 2).map((p, i) => (i ? lower(p) : p)).join(', ')
  return text ? hush(text.charAt(0).toUpperCase() + text.slice(1)) : 'Code changed'
}
