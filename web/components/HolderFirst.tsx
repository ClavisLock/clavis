'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { atLeast, hold, useHolder } from '@/lib/holder'

/** On a page Clavis is still reading for. When a holder from Bolt up opens it, the app moves to the front of the line. */
export function HolderFirst({ program }: { program: string }) {
  const { home } = useHolder()
  const [first, setFirst] = useState(false)
  const may = atLeast(home, 'bolt')
  useEffect(() => {
    if (!may) return
    let here = true
    hold(`/v1/apps/${program}`).then(() => here && setFirst(true), () => {})
    return () => {
      here = false
    }
  }, [program, may])
  return first ? <p className="first">With your level, <Link className="tlink" href="/holder">{home?.title}</Link>, this app is read first.</p> : null
}
