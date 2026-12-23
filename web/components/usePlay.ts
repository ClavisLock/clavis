'use client'
import { useEffect, useRef, useState } from 'react'

export type PlayState = 'done' | 'ready' | 'play'

/**
 * A figure that plays once when it comes into view. The page is served with it finished, so it is right without
 * scripts and for people who asked for less motion.
 */
export function usePlay<T extends HTMLElement>(after = 0) {
  const box = useRef<T>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [state, setState] = useState<PlayState>('done')
  const start = (ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('play'), ms)
  }
  useEffect(() => {
    const el = box.current
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e) return
        setState('ready')
        if (e.intersectionRatio < 0.35) return
        io.disconnect()
        // below each other on a phone, every figure is on its own and does not have to wait for the one before it
        start(350 + (innerWidth > 760 ? after : 0))
      },
      { threshold: [0, 0.35] },
    )
    io.observe(el)
    return () => {
      io.disconnect()
      clearTimeout(timer.current)
    }
  }, [after])
  const again = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || state !== 'play' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setState('ready')
    start(200)
  }
  return { box, state, again }
}
