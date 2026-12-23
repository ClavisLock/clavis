import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHead } from '@/components/bits'
import { Code } from '@/components/Code'
import { DOCS, titleOf } from '@/lib/docs'

export const metadata: Metadata = { title: 'Docs', description: 'How the lock works and how to use it in code, on the command line, in pull requests and with AI agents.' }
const SHORT: Record<string, string> = {
  start: 'What it is, and the first three steps', lock: 'The check, the rules and the limits', changes: 'How changes are found, compared and explained', teams: 'One signed list for a whole team', extension: 'What it does when a site asks for a signature', security: 'What you trust, and what happens when it lies',
  sdk: 'Lock transactions in Node and in browsers', cli: 'Approve, check and lock from a terminal', agents: 'The MCP server and rules for agents', github: 'Fail a pull request when an app changed', python: 'The same lock with no other packages',
  api: 'The feed, the apps and the comparisons as data', webhooks: 'Signed calls to your server', run: 'The engine and the site on your own machine',
}
export default function Page() {
  return (
    <>
      <PageHead label="Docs" title="From one command to a whole team." lead="Every example on these pages is run by a test before it is published." group="build" photo="bolt" />
      <section className="band tight">
        <div className="wrap">
          <div className="half docs-top">
            <div><h2 className="h2s">Try it in a terminal</h2><p className="lead">Look at an app, approve it, and check it again tomorrow. No account and no key.</p><Link className="btn btn-ink" href="/docs/start">Start here</Link></div>
            <Code lang="bash" text={['npx clavis-sdk find jupiter', 'npx clavis-sdk look JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', 'npx clavis-sdk approve JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', 'npx clavis-sdk check'].join('\n')} />
          </div>
          {DOCS.map(([part, list]) => (
            <div key={part} className="dgroup">
              <h2 className="h2s">{part}</h2>
              <ul className={`dcards n${list.length}`}>{list.map(s => <li key={s}><Link href={`/docs/${s}`}><b>{titleOf(s)}</b><span>{SHORT[s]}</span></Link></li>)}</ul>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}
