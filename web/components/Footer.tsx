import Link from 'next/link'
import { GITHUB, SITE, X } from '@/lib/config'
import { FOOTER } from '@/lib/nav'
import { Logo } from './Logo'

export function Footer() {
  const host = new URL(SITE).host
  return (
    <footer>
      <div className="wrap">
        <div className="f1">
          <Link className="brand" href="/"><Logo />Clavis</Link>
          <nav aria-label="Footer">
            {FOOTER.map(([title, links]) => (
              <div key={title}>
                <b>{title}</b>
                {links.map(([href, name]) => <Link key={href} href={href}>{name}</Link>)}
              </div>
            ))}
            <div>
              <b>Follow</b>
              <a href={GITHUB} rel="noreferrer">GitHub</a>
              <a href={X} rel="noreferrer">X</a>
            </div>
          </nav>
        </div>
        <div className="f2">
          <p>Clavis is software you use at your own risk. It never holds your money. It cannot add a lock to every transaction, and it does not say whether an app is good. Nothing here is financial advice.</p>
          {!host.startsWith('localhost') && <p>{host}</p>}
        </div>
      </div>
    </footer>
  )
}
