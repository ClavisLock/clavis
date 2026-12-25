'use client'
import { useEffect, useState } from 'react'

/** The extension answers this page when it is installed. It never sends its approvals here. */
export function useExtension(): string | null {
  const [version, set] = useState<string | null>(null)
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (e.source === window && e.origin === location.origin && e.data?.clavis === 'extension-here' && typeof e.data.version === 'string') set(e.data.version.slice(0, 20))
    }
    addEventListener('message', hear)
    postMessage({ clavis: 'extension-there' }, location.origin)
    return () => removeEventListener('message', hear)
  }, [])
  return version
}
/** Hands approvals to the extension. It opens its own window and asks before it takes them. */
export const giveToExtension = (lockFile: string) => postMessage({ clavis: 'take-approvals', lockFile }, location.origin)
export const giveTeam = (id: string) => postMessage({ clavis: 'take-team', id }, location.origin)
/** The extension joins the list that is shared with the phone, after it asked in its own window. */
export const giveSync = (code: string) => postMessage({ clavis: 'take-sync', code }, location.origin)
