import { isAddress } from 'clavis-sdk'
import { notFound } from 'next/navigation'
import { AppScreen } from '@/components/phone/App'

export const metadata = { title: 'An app' }
export default async function Page({ params }: { params: Promise<{ program: string }> }) {
  const { program } = await params
  if (!isAddress(program)) notFound()
  return <AppScreen key={program} program={program} />
}
