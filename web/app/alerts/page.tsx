import type { Metadata } from 'next'
import { PageHead } from '@/components/bits'
import { Alerts } from '@/components/Alerts'
import { Boundary } from '@/components/Boundary'

export const metadata: Metadata = { title: 'Alerts', description: 'Be told when an app you use gets new code, in your browser or on your own server.' }
export default function Page() {
  return (
    <>
      <PageHead label="Alerts" title="Know when one of them changes." lead="A note in your browser or a call to your server when one of your apps changes, moves its key or uploads new code." group="yours" />
      <section className="band tight"><div className="wrap"><Boundary><Alerts /></Boundary></div></section>
    </>
  )
}
