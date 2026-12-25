import { type Token, lexer, parser } from 'marked'
import pages from '@/generated/docs.json'

/** Order of the docs, in three parts. */
export const DOCS = [
  ['Understand', ['start', 'lock', 'settings', 'changes', 'teams', 'extension', 'phone', 'security']],
  ['Build', ['sdk', 'cli', 'agents', 'github', 'python']],
  ['Data', ['api', 'webhooks', 'levels', 'run']],
] as const
const text = pages as Record<string, string>
export const titleOf = (slug: string) => /^# (.+)$/m.exec(text[slug] ?? '')?.[1] ?? slug
export const ORDER = DOCS.flatMap(([, l]) => l as readonly string[])

export type Part = { kind: 'html'; html: string } | { kind: 'code'; lang: string; text: string } | { kind: 'h2'; id: string; text: string }
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export function readDoc(name: string): { title: string; lead: string; parts: Part[]; heads: { id: string; text: string }[] } | null {
  if (!Object.hasOwn(text, name)) return null
  const tokens = lexer(text[name]!)
  const title = titleOf(name)
  const rest = tokens.filter((t, i) => !(t.type === 'heading' && t.depth === 1 && i < 2) && t.type !== 'space')
  let lead = ''
  const parts: Part[] = []
  for (const t of rest) {
    if (!lead && !parts.length && t.type === 'paragraph' && !/[`[]/.test(t.raw)) {
      lead = (t as { text: string }).text
      continue
    }
    if (t.type === 'code') parts.push({ kind: 'code', lang: t.lang ?? '', text: t.text })
    else if (t.type === 'heading' && t.depth === 2) parts.push({ kind: 'h2', id: slug(t.text), text: t.text })
    else {
      // tables scroll on their own on a phone
      const html = parser([t as Token]).replace(/<table>/g, '<div class="tbl"><table>').replace(/<\/table>/g, '</table></div>').replace(/<thead>\s*<tr>\s*(<th>\s*<\/th>\s*)+<\/tr>\s*<\/thead>/g, '')
      parts.push({ kind: 'html', html })
    }
  }
  return { title, lead, parts, heads: parts.flatMap(p => (p.kind === 'h2' ? [{ id: p.id, text: p.text }] : [])) }
}
