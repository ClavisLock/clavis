'use client'
import { type AppLabel, isAddress } from 'clavis-sdk'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { api } from '@/lib/client'
import { short } from '@/lib/format'

/** Finds apps by name or address. Arrow keys and enter work. */
export function SearchBox({ large, to = '/apps' }: { large?: boolean; /** Where an app opens. */ to?: string }) {
  const router = useRouter()
  const [text, setText] = useState('')
  const [hits, setHits] = useState<{ for: string; list: AppLabel[]; failed?: boolean } | null>(null)
  const [at, setAt] = useState(0)
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const q = text.trim()
  useEffect(() => {
    if (q.length < 2) return
    const t = setTimeout(() => {
      api.search(q).then(list => { setHits({ for: q, list }); setAt(0) }, () => setHits({ for: q, list: [], failed: true }))
    }, 160)
    return () => clearTimeout(t)
  }, [q])
  const show = q.length >= 2 && hits !== null
  const list = show ? hits.list : []
  // on a phone the results would open under the keyboard, so the field goes to the top
  useEffect(() => {
    if (show && matchMedia('(max-width: 640px)').matches) form.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [show])
  const go = (program: string) => {
    setText('')
    router.push(`${to}/${program}`)
  }
  return (
    <form ref={form} className={`find${large ? ' large' : ''}`} role="search" onSubmit={e => { e.preventDefault(); const a = list[at]?.program ?? (isAddress(q) ? q : null); if (a) go(a) }}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M9 3a6 6 0 1 0 0 12A6 6 0 0 0 9 3Zm4.3 10.3L17 17" /></svg>
      <input value={text} onChange={e => setText(e.target.value)} placeholder="Name or address of an app" aria-label="Find an app" role="combobox" aria-expanded={show} aria-controls={id} aria-autocomplete="list" spellCheck={false} autoComplete="off"
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt(n => Math.min(n + 1, list.length - 1)) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt(n => Math.max(n - 1, 0)) }
          if (e.key === 'Escape') setText('')
        }} />
      {show && (
        <ul id={id} role="listbox">
          {list.map((a, i) => <li key={a.program} role="option" aria-selected={i === at}><button type="button" tabIndex={-1} onMouseEnter={() => setAt(i)} onClick={() => go(a.program)}><b>{a.name ?? 'No public name'}</b><small className="mono">{short(a.program)}</small></button></li>)}
          {!list.length && <li className="none">{hits.failed ? 'The search does not answer right now.' : isAddress(q) ? 'Press enter to open this address.' : 'No app with this name. Try its address.'}</li>}
        </ul>
      )}
    </form>
  )
}
