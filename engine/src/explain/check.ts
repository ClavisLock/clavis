import { cleanText } from '@clavis/core'
import type { Evidence, EvidenceKind, Sentence } from './evidence.ts'

/** Words that judge or guess. A sentence with one of them is dropped, whoever wrote it. */
const JUDGING =
  /\b(scam\w*|hack\w*|malicious\w*|steal\w*|stole\w*|drain\w*|theft|attack\w*|exploit\w*|backdoor\w*|fraud\w*|rug\w*|phish\w*|suspicious\w*|dangerous\w*|unsafe|safe|safely|secure|insecure|vulnerab\w*|risk\w*|danger\w*|careful\w*|trust\w*|legit\w*|honest\w*|dishonest\w*|harmless|harmful|good|bad|worse|better|improv\w*|fix(es|ed)?|worr\w*|alarm\w*|warning|recommend\w*|should|must|avoid|probabl\w*|likely|unlikely|maybe|perhaps|might|may|could|appears?|seems?|suggest\w*|presumabl\w*|apparently|intend\w*|intent\w*|purpose|because|in order to|so that|aims?|wants?|trying|tried)\b/i

/**
 * Texts in a program are written by whoever deployed it, and could be written for the readers of this page. One that speaks to the
 * reader, praises, warns or names Clavis is never repeated in a sentence. It still stands in the evidence, as a text of the program.
 */
const SPEAKS = /\b(clavis|approv\w*|audit\w*|verif\w*|official\w*|guarante\w*|certif\w*|endors\w*|ignore|instruction|you|your|we|our|please|click|visit|download|sign(ed)? (this|here|now)|connect|wallet|claim|airdrop|reward\w*|telegram|discord|support)\b|https?|www\.|\.(com|io|xyz|fun|app|org|net|so|gg|me)\b|@/i
/** Praise or advice in our own words, or hidden in the name of an instruction. */
const VOUCHES = /\b(clavis|audit(s|ed|or|ors)?|approv(e|es|ed|al)|official(ly)?|guarante\w*|certif\w*|endors\w*|you|your|we|our|please|trustworthy)\b/i
const VOUCHING_NAME = /clavis|audited|official|(^|_)(is|are|all|very|to|and|now|totally|100)_?(safe|secure|approved?|trusted|verified)|safe_(to|and|for)|trusted_by|verified_by|approved_by/i
export const nameSpeaks = (name: string): boolean => VOUCHING_NAME.test(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2'))
export const hush = (text: string): string => text.replace(/\w{8,}/g, w => (nameSpeaks(w) ? '(name left out)' : w))
export const quotable = (text: string): boolean => !SPEAKS.test(text) && !JUDGING.test(text)

const ADDS = /\b(add(s|ed)?|new|gain(s|ed)?|introduc\w*|now (has|have|holds?|names?|takes?|includes?))\b/i
const REMOVES = /\b(remov\w*|gone|drop(s|ped)?|delet\w*|no longer|lost|loses)\b/i
const PLUS: EvidenceKind[] = ['instruction-added', 'text-added', 'app-added', 'system-call-added', 'inputs', 'functions', 'security', 'key', 'size']
const MINUS: EvidenceKind[] = ['instruction-removed', 'text-removed', 'app-removed', 'system-call-removed', 'inputs', 'functions', 'security', 'key', 'size', 'test-stopped']

const COUNT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

export interface CheckResult {
  kept: Sentence[]
  dropped: { text: string; why: string }[]
}

/**
 * Keeps a sentence only when it points to evidence and says nothing that is not in it: every number and every name written
 * like code has to appear in the evidence it points to.
 */
export function checkSentences(input: unknown, evidence: Evidence[], appName: string | null): CheckResult {
  const kept: Sentence[] = []
  const dropped: CheckResult['dropped'] = []
  const by = new Map(evidence.map(e => [e.id, e]))
  for (const raw of Array.isArray(input) ? input.slice(0, 10) : []) {
    const text = cleanText(typeof raw?.text === 'string' ? raw.text : '', 400).replace(/\s*[\u2012-\u2015]\s*/g, ', ')
    const why = reject(text, raw?.evidence, by, appName)
    if (why) dropped.push({ text: text.slice(0, 200), why })
    else kept.push({ text, evidence: [...new Set(raw.evidence as string[])] })
  }
  return { kept: kept.slice(0, 6), dropped }
}

function reject(text: string, ids: unknown, by: Map<string, Evidence>, appName: string | null): string | null {
  if (text.length < 12) return 'too short'
  if (text.length > 320) return 'too long'
  if (/https?:|www\.|[<>{}\[\]`|]|\p{Extended_Pictographic}/u.test(text)) return 'links or markup'
  if (!Array.isArray(ids) || !ids.length || ids.length > 24 || !ids.every(i => typeof i === 'string' && by.has(i))) return 'no evidence'
  const used = ids.map(i => by.get(i as string)!)
  const judging = JUDGING.exec(text.replace(/"[^"]*"/g, ''))
  if (judging) return `judging word "${judging[0]}"`
  const own = text.replace(/"[^"]*"/g, '').replace(/\b\w*_\w*\b|\b[a-z]+[A-Z]\w*|\b[A-Z][a-z]+[A-Z]\w*/g, '')
  const vouching = VOUCHES.exec(own)
  if (vouching) return `speaks to the reader with "${vouching[0]}"`
  if ((text.match(/\w*_\w*|\w+/g) ?? []).some(nameSpeaks)) return 'repeats a name that speaks to the reader'
  const pool = used.map(e => `${e.title} ${e.detail.join(' ')} ${e.where}`).join(' ')
  const low = pool.toLowerCase()
  for (const q of text.matchAll(/"([^"]{3,})"/g)) if (!low.includes(q[1]!.toLowerCase())) return 'quotes something that is not in the evidence'
  for (const q of text.matchAll(/["\u201c\u201d']([^"\u201c\u201d]{12,})["\u201c\u201d']/g)) if (!quotable(q[1]!)) return 'repeats a text that speaks to the reader'
  const words = text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []
  for (const w of words) {
    const code = /[a-z][A-Z]|_|[A-Za-z][0-9]|^[A-Z]{3,}$/.test(w)
    if (code && !low.includes(w.toLowerCase()) && !(appName ?? '').includes(w)) return `names "${w}", which is not in the evidence`
  }
  const counts = new Set([String(used.length), ...countsOf(used)])
  for (const n of text.replace(/[A-Za-z_][A-Za-z0-9_]*/g, ' ').match(/\d[\d.,]*/g) ?? []) {
    const plain = n.replace(/[.,]+$/, '').replace(/,(?=\d{3})/g, '')
    if (!numbersIn(pool).has(plain) && !counts.has(plain)) return `the number ${n} is not in the evidence`
  }
  for (const [i, w] of COUNT.entries()) if (i > 1 && new RegExp(`\\b${w}\\b`, 'i').test(text) && !numbersIn(pool).has(String(i)) && !counts.has(String(i))) return `the number ${w} is not in the evidence`
  if (ADDS.test(text) && !REMOVES.test(text) && !used.some(e => PLUS.includes(e.kind)) && !low.includes('new')) return 'says something was added, the evidence does not'
  if (REMOVES.test(text) && !ADDS.test(text) && !used.some(e => MINUS.includes(e.kind))) return 'says something was removed, the evidence does not'
  return null
}

const numbersIn = (t: string) => new Set((t.match(/\d[\d.,]*/g) ?? []).map(n => n.replace(/[.,]+$/, '').replace(/,(?=\d{3})/g, '')))
const countsOf = (used: Evidence[]) => {
  const n = new Map<string, number>()
  for (const e of used) n.set(e.kind, (n.get(e.kind) ?? 0) + 1)
  return [...n.values()].map(String)
}

export function checkHeadline(text: unknown, evidence: Evidence[], appName: string | null): string | null {
  if (typeof text !== 'string') return null
  const t = cleanText(text, 120).replace(/[.:]+$/, '').replace(/\s*[\u2012-\u2015]\s*/g, ', ')
  if (t.length < 8 || t.length > 90 || t.includes(':')) return null
  return reject(t, evidence.map(e => e.id).slice(0, 24), new Map(evidence.map(e => [e.id, e])), appName) ? null : t
}
