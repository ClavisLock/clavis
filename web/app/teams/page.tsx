import type { Metadata } from 'next'
import { PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { TeamStart } from '@/components/Teams'

export const metadata: Metadata = { title: 'Team locks', description: 'One approved list for a whole team, changed only with the signature of a member.' }
export default function Page() {
  return (
    <>
      <PageHead label="Team locks" title="One list for everybody." lead="Your team shares one list of approved apps. When one changes, it stops for all of you, until a member has read it and signs." group="yours" photo="bolt" />
      <section className="band tight"><div className="wrap"><Boundary><TeamStart /></Boundary></div></section>
    </>
  )
}
