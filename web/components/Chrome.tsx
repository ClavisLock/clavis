'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { GITHUB, X } from '@/lib/config'
import { MAIN } from '@/lib/nav'
import { GitHubMark, XMark } from './marks'
import { Logo } from './Logo'

function Theme() {
  const turn = () => {
    const root = document.documentElement
    const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'
    root.setAttribute('data-theme', next)
    try {
      localStorage.setItem('clavis-theme', next)
    } catch {
      /* the choice then lasts for this page */
    }
  }
  return (
    <button className="theme" onClick={turn} aria-label="Switch between light and dark"><i /></button>
  )
}

/** The phone app has its own frame. */
export const inApp = (path: string) => path === '/app' || path.startsWith('/app/')
/** Parts of the site around a page, left out in the phone app. */
export function Around({ children }: { children: React.ReactNode }) {
  return inApp(usePathname()) ? null : children
}

export function Header() {
  const path = usePathname()
  const [open, setOpen] = useState<string | null>(null)
  const shown = open === path
  useEffect(() => {
    if (!shown) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [shown])
  const on = (href: string) => (path === href || path.startsWith(`${href}/`) ? 'page' : undefined)
  return (
    <header className={`top${shown ? ' menu-on' : ''}`}>
      <div className="wrap">
        <Link className="brand" href="/" aria-label="Clavis home"><Logo /></Link>
        <nav className="nav" aria-label="Main">
          {MAIN.map(([href, name]) => <Link key={href} href={href} aria-current={on(href)}>{name}</Link>)}
        </nav>
        <div className="top-r">
          <a className="ico" href={GITHUB} aria-label="GitHub" rel="noreferrer"><GitHubMark /></a>
          <a className="ico" href={X} aria-label="X" rel="noreferrer"><XMark /></a>
          <Theme />
          <Link className="btn btn-saffron" href="/token">Buy $CLAVIS</Link>
          <button className="burger" aria-label="Menu" aria-expanded={shown} onClick={() => setOpen(shown ? null : path)}><i /><i /></button>
        </div>
      </div>
      {shown && (
        <nav className="sheet" aria-label="Menu">
          {[...MAIN, ['/phone', 'Phone app'], ['/wallet', 'Wallet check'], ['/radar', 'Launch radar'], ['/holder', 'Your level'], ['/check', 'Check a transaction'], ['/teams', 'Team locks'], ['/alerts', 'Alerts'], ['/early', 'Early warning'], ['/agents', 'AI agents'], ['/status', 'Status']].map(([href, name]) => (
            <Link key={href} href={href!} aria-current={on(href!)} onClick={() => setOpen(null)}>{name}</Link>
          ))}
        </nav>
      )}
    </header>
  )
}

/** Fades sections in when they come into view, on every page, also for parts that arrive later. */
export function Reveal() {
  const path = usePathname()
  useEffect(() => {
    const io = new IntersectionObserver(
      list => {
        for (const e of list)
          if (e.isIntersecting) {
            e.target.classList.add('in')
            io.unobserve(e.target)
          }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    )
    const look = () => document.querySelectorAll('[data-r]:not(.in)').forEach(e => io.observe(e))
    look()
    const mo = new MutationObserver(look)
    mo.observe(document.body, { childList: true, subtree: true })
    return () => {
      io.disconnect()
      mo.disconnect()
    }
  }, [path])
  return null
}
