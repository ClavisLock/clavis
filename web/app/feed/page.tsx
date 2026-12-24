import type { Metadata } from 'next'
import { NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { FeedList } from '@/components/Feed'
import { number } from '@/lib/format'
import { feed, status } from '@/lib/server'

export const metadata: Metadata = { title: 'Live feed', description: 'Every code change on Solana as it happens, compared and explained with the evidence.' }
export default async function Page() {
  const [first, now] = await Promise.all([feed('used=1&limit=30'), status()])
  return (
    <>
      <PageHead label="The feed" title="Every code change on Solana." lead="New code, changed settings, keys that move and uploads that are not live yet, soon after they happen." group="watch">
        {now && (
          <dl className="nums">
            <div><dd>{number(now.freshCode.day)}</dd><dt>apps got new code in 24 hours</dt></div>
            <div><dd>{number(now.apps)}</dd><dt>apps watched</dt></div>
            <div><dd>{now.noticeSeconds === null ? '15 s' : `${now.noticeSeconds} s`}</dd><dt>{now.noticeSeconds === null ? 'between two looks' : 'until a change is noticed'}</dt></div>
            <div><dd>{number(now.versions.count)}</dd><dt>versions saved</dt></div>
          </dl>
        )}
      </PageHead>
      <section className="band tight"><div className="wrap"><Boundary>{first ? <FeedList first={first.events} next={first.next} reading={Boolean(now?.startedAt && Date.now() / 1000 - now.startedAt < 86_400)} /> : <NoEngine what="the feed" />}</Boundary></div></section>
    </>
  )
}
