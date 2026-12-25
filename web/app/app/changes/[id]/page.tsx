import { notFound } from 'next/navigation'
import { ChangeScreen } from '@/components/phone/App'

export const metadata = { title: 'A change' }
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^\d{1,12}$/.test(id)) notFound()
  return <ChangeScreen key={id} id={Number(id)} />
}
