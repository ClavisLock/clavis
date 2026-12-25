'use client'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useApprovals } from '@/lib/approvals'
import { call, change, lookUp, PHONE_LINE, same } from '@/lib/push'
import { Logo } from '../Logo'
import { BackIcon, GateIcon, NewsIcon, SetIcon, SwapIcon } from './icons'

const TABS = [
  ['/app/home', 'Apps', GateIcon],
  ['/app/news', 'News', NewsIcon],
  ['/app/swap', 'Swap', SwapIcon],
  ['/app/settings', 'Settings', SetIcon],
] as const

/** The frame of the phone app: the tabs, and what runs behind every screen. */
export function Frame({ children }: { children: React.ReactNode }) {
  const path = usePathname()
  const list = useApprovals()
  useEffect(() => {
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {})
  }, [])
  // messages follow the list, without anybody having to think of it
  useEffect(() => {
    if (!list) return
    const t = setTimeout(async () => {
      const has = await lookUp(PHONE_LINE).catch(() => null)
      const programs = [...new Set(list.map(a => a.program))].slice(0, 500)
      if (!has?.shown || same(has.shown.programs, programs)) return
      if (programs.length) await change(has.sub, programs, has.shown.kinds).catch(() => {})
      else await call(`/v1/alerts/${has.sub.id}`, 'DELETE', undefined, has.sub.secret).then(() => localStorage.removeItem(PHONE_LINE.key)).catch(() => {})
    }, 1500)
    return () => clearTimeout(t)
  }, [list])
  const wallet = path.startsWith('/app/wallet')
  return (
    <div className={`pa${wallet ? ' alone' : ''}`}>
      {children}
      {!wallet && (
        <nav className="ptabs" aria-label="Clavis">
          {TABS.map(([href, name, Icon]) => {
            const on = path === href || (href === '/app/home' && path.startsWith('/app/apps')) || (href === '/app/news' && path.startsWith('/app/changes')) || (href === '/app/settings' && path === '/app/link')
            return <Link key={href} href={href} aria-current={on ? 'page' : undefined}><Icon /><span>{name}</span></Link>
          })}
        </nav>
      )}
    </div>
  )
}

export function Bar({ title, back, right }: { title?: string; back?: boolean; right?: React.ReactNode }) {
  const router = useRouter()
  return (
    <header className="pbar">
      {back ? <button className="pback" onClick={() => (history.length > 1 ? router.back() : router.push('/app/home'))} aria-label="Back"><BackIcon /></button> : <span className="brand"><Logo />Clavis</span>}
      {title && <b>{title}</b>}
      <span className="r">{right}</span>
    </header>
  )
}

/** The gate from the front page. It opens when everything is what the person approved. */
export function Door({ open, bar, small }: { open: boolean; bar?: string; small?: boolean }) {
  // the words stay on the bar while it is taken off
  const [words, setWords] = useState(bar)
  if (bar && bar !== words) setWords(bar)
  return (
    <div className={`pdoor${small ? ' sm' : ''}`} data-open={open ? 1 : 0} aria-hidden="true">
      <div className="stage">
        <img className="only-day" src="/photos/hero-day-1920.webp" width={1920} height={1280} alt="" />
        <img className="only-night" src="/photos/hero-night-1920.webp" width={1920} height={1280} alt="" loading="lazy" />
        <div className="gate"><div className="beyond" /><div className="leaf l" /><div className="leaf r" /></div>
        <div className={`bar${bar ? ' on' : ''}`}><i />{bar ?? words}</div>
      </div>
    </div>
  )
}
