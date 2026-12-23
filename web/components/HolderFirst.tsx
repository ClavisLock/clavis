'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { API } from '@/lib/config'
import { holderPass } from '@/lib/holder'

/** On a page Clavis is still reading for. A holder who opens it moves the app to the front of the line. */
export function HolderFirst({ program }: { program: string }) {
  const [first, setFirst] = useState(false)
  useEffect(() => {
    const p = holderPass()
    if (!p) return
    let here = true
    fetch(`${API}/v1/apps/${program}`, { headers: { 'x-clavis-holder': p.pass } }).then(r => here && setFirst(r.ok), () => {})
    return () => {
      here = false
    }
  }, [program])
  return first ? <p className="first">You hold <Link className="tlink" href="/token">$CLAVIS</Link>, so this app is read first.</p> : null
}
