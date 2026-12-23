import type { Metadata } from 'next'
import { PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { MyApps } from '@/components/MyApps'
import { popular } from '@/lib/server'

export const metadata: Metadata = { title: 'My apps', description: 'See the Solana apps you use, who can change them, and approve each one as it is today.' }
export default async function Page() {
  const list = (await popular(24)) ?? []
  return (
    <>
      <PageHead label="My apps" title="The apps you let in." lead="Approve each app as it is today. If one changes, its gate shuts until you say so." group="yours" />
      <Boundary><MyApps popular={list} /></Boundary>
    </>
  )
}
