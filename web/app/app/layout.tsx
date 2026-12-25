import type { Metadata, Viewport } from 'next'
import { Frame } from '@/components/phone/Frame'
import './phone.css'

export const metadata: Metadata = {
  title: { default: 'Clavis', template: '%s. Clavis' },
  description: 'The Clavis lock on your phone.',
  manifest: '/app/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Clavis', statusBarStyle: 'default' },
  robots: { index: false },
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: [{ media: '(prefers-color-scheme: light)', color: '#ECE4D2' }, { media: '(prefers-color-scheme: dark)', color: '#111511' }] }
export default function Layout({ children }: { children: React.ReactNode }) {
  return <Frame>{children}</Frame>
}
