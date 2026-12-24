import type { Metadata } from 'next'
import { WalletCheck } from '@/components/levels/WalletCheck'
import { popular } from '@/lib/server'

export const metadata: Metadata = { title: 'Wallet check', description: 'Paste a Solana address and see the apps it used, who can change each of them, and which ones changed lately.' }
export default async function Page() {
  const apps = await popular(8)
  return <WalletCheck popular={(apps ?? []).filter(a => a.key && a.key.kind !== 'nobody')} now={Math.floor(Date.now() / 1000)} />
}
