import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { Check } from '@/components/Check'

export const metadata: Metadata = { title: 'Check a transaction', description: 'See which apps a Solana transaction reaches and lock it before you sign.' }
export default function Page() {
  return (
    <>
      <PageHead label="Check a transaction" title="Look before you sign." lead="Paste a transaction. Clavis lists every app it can reach, compares them with your approvals and gives it back with the lock in it." group="yours" />
      <section className="band tight">
        <div className="wrap">
          <Boundary><Check /></Boundary>
          <div className="three">
            <article><h3>Every app in it</h3><p>An app can only be called when the transaction lists it. Clavis reads that list, so apps behind apps show up as well.</p></article>
            <article><h3>Not signed yet</h3><p>Once somebody has signed, nothing can be added. Take the transaction before that, or ask the app for an unsigned one.</p></article>
            <article><h3>Without copying</h3><p>The <Link className="tlink" href="/extension">extension</Link> does this on every site you use, and the <Link className="tlink" href="/docs/sdk">SDK</Link> does it in code.</p></article>
          </div>
        </div>
      </section>
    </>
  )
}
