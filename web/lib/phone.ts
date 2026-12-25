'use client'
import { isAddress } from 'clavis-sdk'
import { useSyncExternalStore } from 'react'

/** The wallet address somebody typed into the phone app. It is only used to look things up. */
const KEY = 'clavis-address'
const listeners = new Set<() => void>()
const read = (): string | null => {
  const a = localStorage.getItem(KEY)
  return a && isAddress(a) ? a : null
}
export function setWallet(address: string | null) {
  if (address) localStorage.setItem(KEY, address)
  else localStorage.removeItem(KEY)
  listeners.forEach(l => l())
}
const subscribe = (f: () => void) => {
  listeners.add(f)
  addEventListener('storage', f)
  return () => {
    listeners.delete(f)
    removeEventListener('storage', f)
  }
}
export const useAddress = (): string | null => useSyncExternalStore(subscribe, read, () => null)

export interface Place {
  apple: boolean
  android: boolean
  /** Opened from the home screen. */
  installed: boolean
}
let place: Place | null = null
const where = (): Place =>
  (place ??= {
    apple: /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1),
    android: /android/i.test(navigator.userAgent),
    installed: matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true,
  })
const never = () => () => {}
/** null until the browser can be asked. */
export const usePlace = (): Place | null => useSyncExternalStore(never, where, () => null)
