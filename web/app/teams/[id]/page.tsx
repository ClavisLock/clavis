import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { Team } from '@/components/Teams'

export const metadata: Metadata = { title: 'Team lock', robots: { index: false } }
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f]{64}$/.test(id)) notFound()
  return (
    <>
      <PageHead label="Team lock" title="Shared by your team." lead="Everybody who uses this list signs only for the versions on it." group="yours" photo="bolt" />
      <section className="band tight"><div className="wrap"><Boundary><Team id={id} /></Boundary></div></section>
    </>
  )
}
