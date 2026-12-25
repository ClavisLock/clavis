import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import { Footer } from '@/components/Footer'
import { Around, Header, Reveal } from '@/components/Chrome'
import { InStep } from '@/components/InStep'
import { WalletProvider } from '@/components/Wallet'
import { SITE } from '@/lib/config'
import './site.css'
import './pages.css'

const about = 'Clavis is a lock for Solana apps. Approve an app as it is today. If its code changes, your next transaction stops until you have read what changed.'
export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: 'Clavis. A lock for Solana apps.', template: '%s. Clavis' },
  description: about,
  openGraph: { type: 'website', siteName: 'Clavis', title: 'If the code changes, the gate stays shut.', description: about },
  twitter: { card: 'summary_large_image', site: '@ClavisLock' },
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: [{ media: '(prefers-color-scheme: light)', color: '#ECE4D2' }, { media: '(prefers-color-scheme: dark)', color: '#111511' }] }

const FIRST = `(function(){try{var t=localStorage.getItem('clavis-theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t)}catch(e){}document.documentElement.classList.add('js')})()`

export default async function Layout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined
  return (
    <html lang="en" data-theme="light" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <link rel="preload" href="/fonts/Newsreader-normal.woff2" as="font" type="font/woff2" crossOrigin="" />
        <link rel="preload" href="/fonts/AlbertSans-normal.woff2" as="font" type="font/woff2" crossOrigin="" />
        <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: FIRST }} />
      </head>
      <body>
        <WalletProvider>
          <Around><Header /></Around>
          <main id="top">{children}</main>
          <Around><Footer /></Around>
          <Reveal />
          <InStep />
        </WalletProvider>
      </body>
    </html>
  )
}
