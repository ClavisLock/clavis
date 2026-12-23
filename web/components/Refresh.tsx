'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/** Loads the page's data again while the engine is still working on it. */
export function Refresh({ every }: { every: number }) {
  const router = useRouter()
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && router.refresh(), every * 1000)
    return () => clearInterval(t)
  }, [router, every])
  return null
}
