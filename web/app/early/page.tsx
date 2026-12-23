import type { Metadata } from 'next'
import Link from 'next/link'
import { NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { Refresh } from '@/components/Refresh'
import { UploadRow } from '@/components/Uploads'
import { number } from '@/lib/format'
import { status, uploads } from '@/lib/server'

export const metadata: Metadata = { title: 'Early warning', description: 'New code for Solana apps that is uploaded and not live yet.' }
export default async function Page({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const all = (await searchParams).all === '1'
  const [list, now] = await Promise.all([uploads(60, !all), status()])
  const handed = list?.filter(u => u.handedAt).sort((a, b) => b.handedAt! - a.handedAt!) ?? []
  const rest = list?.filter(u => !u.handedAt) ?? []
  return (
    <>
      <PageHead label="Early warning" title="Uploaded, not live yet." lead="New code has to be uploaded before anyone can switch it on, and uploads are public. These are waiting right now." group="watch" />
      <Refresh every={20} />
      <section className="band tight">
        <div className="wrap">
          {!list ? <NoEngine what="uploads" /> : (
            <Boundary>
              {handed.length > 0 && (
                <div className="panel">
                  <div className="c-bar"><span className="live">Handed over to the key</span><span>The strongest sign that a change is coming</span></div>
                  <ul>{handed.map(u => <UploadRow key={u.address} upload={u} />)}</ul>
                </div>
              )}
              <div className="panel">
                <div className="c-bar"><span>Newest uploads</span><Link href={all ? '/early' : '/early?all=1'} scroll={false}>{all ? 'Only apps people use' : 'Also apps nobody was seen using'}</Link></div>
                {rest.length ? <ul>{rest.map(u => <UploadRow key={u.address} upload={u} />)}</ul> : <div className="quiet in"><b>No upload is waiting for these apps.</b><p>New ones show up here within seconds.</p></div>}
              </div>
            </Boundary>
          )}
          <div className="three">
            <article><h3>How much time is there</h3><p>That depends on the team. Where several people have to sign, it is often hours. Where one wallet does everything, it is often less than 30 seconds.</p></article>
            <article><h3>Which app is it for</h3><p>One key can hold several apps. Then the page says that it is for one of them, until the code is matched with one by its texts and functions. Anyone can send an upload to a key, so only the match and the key holder say more.</p></article>
            <article><h3>What about old uploads</h3><p>Some were never used and stay for years. {now ? `${number(now.openUploads)} are open on Solana in all.` : ''} An upload is not a change. It becomes one when the key holder switches it on.</p></article>
          </div>
          <p className="after">Your lock does not depend on this page. It stops the transaction either way. <Link className="tlink" href="/alerts">Be told about uploads for your apps</Link></p>
        </div>
      </section>
    </>
  )
}
