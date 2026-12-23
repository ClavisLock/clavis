import { Legal, legalMeta } from '@/components/Legal'

export const metadata = legalMeta('Privacy', 'What Clavis can see and what it keeps.')
export default function Page() {
  return (
    <Legal label="Privacy" title="What we can see." lead="There are no accounts, no emails, no cookies and no trackers." parts={[
      ['Your approvals', ['They are kept in your browser, in the extension or in your clavis.lock. The server never gets them. Only when you make a team lock or switch on alerts do you send a list of apps, and then you see it.']],
      ['Your wallet address', ['It is used in your browser to find your last transactions. For older ones your browser asks the Clavis engine, which passes the question on to a public Solana node. The engine does not store the address.']],
      ['Signing in as a holder', ['Your wallet signs a text and the Clavis engine looks up once how much $CLAVIS it holds. The pass you get stays in your browser for a day. The engine keeps no list of who signed in.']],
      ['Public Solana nodes', ['Your browser also asks a public Solana node directly. Whoever runs it can see your internet address and what was asked. With a node of your own it is asked first.']],
      ['Alerts', ['For alerts in your browser we keep the address of its notification service, the apps and the kinds you chose. For a webhook we keep its address and the last deliveries. Switching off removes all of it.']],
      ['Team locks', ['A team lock is public for everybody who has its link. It holds the wallet addresses of the members, the approved apps and all signatures. It stays, because every client checks it from its first version on.']],
      ['Server', ['Internet addresses are used in memory for a minute to slow down floods of requests. They are not written to a file or a database by Clavis. The company that hosts the server may keep its own short logs.']],
      ['Fonts, pictures, scripts', ['All of them come from this site. No other company is asked when you open a page.']],
    ]} />
  )
}
