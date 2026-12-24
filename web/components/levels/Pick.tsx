'use client'
import { type AppLabel, isAddress } from 'clavis-sdk'
import { useEffect, useState } from 'react'
import { api } from '@/lib/client'
import { short } from '@/lib/format'

/** Finds an app and hands it on. */
export function Pick({ text, busy, onPick }: { text: string; busy?: boolean; onPick(program: string): void }) {
  const [typed, setTyped] = useState('')
  const [hits, setHits] = useState<{ for: string; list: AppLabel[] } | null>(null)
  const q = typed.trim()
  useEffect(() => {
    if (q.length < 2) return
    const t = setTimeout(() => void api.search(q).then(list => setHits({ for: q, list }), () => setHits({ for: q, list: [] })), 180)
    return () => clearTimeout(t)
  }, [q])
  const take = (p: string) => {
    setTyped('')
    onPick(p)
  }
  const list = q.length >= 2 ? hits?.list ?? [] : []
  return (
    <form className="find" onSubmit={e => { e.preventDefault(); const p = list[0]?.program ?? (isAddress(q) ? q : null); if (p) take(p) }}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9 3a6 6 0 1 0 0 12A6 6 0 0 0 9 3Zm4.3 10.3L17 17" /></svg>
      <input value={typed} onChange={e => setTyped(e.target.value)} placeholder={text} aria-label={text} disabled={busy} spellCheck={false} autoComplete="off" onKeyDown={e => e.key === 'Escape' && setTyped('')} />
      {q.length >= 2 && hits && (
        <ul>
          {list.slice(0, 6).map(a => <li key={a.program}><button type="button" onClick={() => take(a.program)}><b>{a.name ?? 'No public name'}</b><small className="mono">{short(a.program)}</small></button></li>)}
          {!list.length && <li className="none">{isAddress(q) ? 'Press enter to choose this address.' : 'No app with this name. Try its address.'}</li>}
        </ul>
      )}
    </form>
  )
}
