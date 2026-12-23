'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

export function GroupLinks({ links }: { links: readonly (readonly [string, string])[] }) {
  const path = usePathname()
  const best = links.filter(([h]) => path === h || path.startsWith(`${h}/`)).sort((a, b) => b[0].length - a[0].length)[0]?.[0]
  return (
    <nav className="subnav" aria-label="Pages in this part">
      <div className="wrap">{links.map(([href, name]) => <Link key={href} href={href} aria-current={href === best ? 'page' : undefined}>{name}</Link>)}</div>
    </nav>
  )
}
