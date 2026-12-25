'use client'
import { useEffect } from 'react'

/** Only for people who share their list between devices. Everybody else loads nothing here. */
export function InStep() {
  useEffect(() => {
    try {
      if (localStorage.getItem('clavis-sync')) void import('@/lib/sync').then(s => s.keepInStep())
    } catch {
      /* a browser without storage has no list to share */
    }
  }, [])
  return null
}
