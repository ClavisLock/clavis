import { Copy } from './Copy'

const NAME: Record<string, string> = { bash: 'Terminal', ts: 'TypeScript', python: 'Python', json: 'JSON', yaml: 'Workflow', text: 'Text', md: 'Rules' }
const RULES: Record<string, RegExp> = {
  ts: /(\/\/[^\n]*)|('(?:[^'\\\n]|\\.)*'|`[^`]*`)|\b(import|from|const|let|await|async|new|if|else|for|of|return|try|catch|throw|export|instanceof)\b/g,
  python: /(#[^\n]*)|("(?:[^"\\\n]|\\.)*")|\b(from|import|def|for|in|try|except|as|return|print|if|else|with)\b/g,
  bash: /(#[^\n]*)|("(?:[^"\\]|\\.)*"|'[^']*')|(?:^|(?<=\n))(npm|npx|pip|curl|clavis|claude)\b/g,
  json: /(?!)()|("(?:[^"\\\n]|\\.)*")(?=\s*:)|\b(true|false|null|\d+)\b/g,
  yaml: /(#[^\n]*)|('[^']*')|(?:^|(?<=\n))(\s*-?\s*[\w-]+)(?=:)/g,
}
function paint(text: string, lang: string): React.ReactNode[] {
  const re = RULES[lang]
  if (!re) return [text]
  const out: React.ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index))
    out.push(<span key={m.index} className={m[1] ? 'cm' : m[2] ? 'st' : 'kw'}>{m[0]}</span>)
    at = m.index + m[0].length
  }
  out.push(text.slice(at))
  return out
}
export function Code({ text, lang = '', title }: { text: string; lang?: string; title?: string }) {
  return (
    <div className="cb">
      <div className="cb-h"><span>{title ?? NAME[lang] ?? lang}</span><Copy text={text} /></div>
      <pre>{paint(text, lang)}</pre>
    </div>
  )
}
