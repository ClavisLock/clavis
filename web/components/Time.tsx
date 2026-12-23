'use client'
import { useEffect, useState } from 'react'
import { ago, moment } from '@/lib/format'

/** "3 minutes ago", kept up to date. The exact time is in the tooltip. */
export function Ago({ at, className }: { at: number; className?: string }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 20_000)
    return () => clearInterval(t)
  }, [])
  return <time className={className} dateTime={new Date(at * 1000).toISOString()} title={moment(at)} suppressHydrationWarning>{ago(at)}</time>
}
