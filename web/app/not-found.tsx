import Link from 'next/link'
import { PageHead } from '@/components/bits'

export default function NotFound() {
  return (
    <>
      <PageHead label="Not here" title="There is no gate at this address." lead="The page may have moved, or the address has a typo." />
      <section className="band tight"><div className="wrap"><div className="cta"><Link className="btn btn-ink" href="/">Front page</Link><Link className="btn btn-line" href="/feed">Live feed</Link><Link className="btn btn-line" href="/apps">Find an app</Link></div></div></section>
    </>
  )
}
