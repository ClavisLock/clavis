import type { Metadata } from 'next'
import { PageHead } from '@/components/bits'
import { Home } from '@/components/levels/Home'
import { Tour } from '@/components/levels/Tour'
import { levels } from '@/lib/server'

export const metadata: Metadata = { title: 'Your level', description: 'Your level, vote, card, watched wallets, reports, tests and alerts, for the wallet that holds $CLAVIS.' }
export default async function Page() {
  const l = await levels()
  return (
    <>
      <PageHead label="For holders" title="Everything your level does for you." group="holders" photo="bolt" />
      <Home levels={l?.levels ?? []} out={<Tour />} />
    </>
  )
}
