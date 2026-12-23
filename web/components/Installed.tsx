'use client'
import Link from 'next/link'
import { useExtension } from '@/lib/extension'

export function Installed() {
  const v = useExtension()
  return v ? <span className="chip"><i />Installed, version {v} <Link href="/my-apps">My apps</Link></span> : <Link className="tlink" href="/docs/extension">How it decides</Link>
}
