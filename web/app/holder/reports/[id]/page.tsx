import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Report } from '@/components/levels/Report'

export const metadata: Metadata = { title: 'Weekly report', robots: { index: false } }
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^\d{1,12}$/.test(id)) notFound()
  return <Report id={Number(id)} />
}
