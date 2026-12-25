import { Legal, legalMeta } from '@/components/Legal'

export const metadata = legalMeta('Privacy', 'What Clavis can see and what it keeps.')
export default function Page() {
  return (
    <Legal label="Privacy" title="What we can see." lead="There are no accounts, no emails, no cookies and no trackers." parts={[
      ['Your approvals', ['They are kept in your browser, in the extension or in your clavis.lock. The server never gets them. Only when you make a team lock or switch on alerts do you send a list of apps, and then you see it.']],
      ['One list on several devices', ['If you share your list with your phone, it is closed on your device before it is sent. The key is only in the code you scan. The server keeps a closed box, sees when it changes and cannot read it. When you stop sharing on all devices, the box is emptied.']],
      ['Swaps on the phone', ['A swap is put together by Jupiter\'s public service. Your browser asks it directly, and it sees the tokens, the amount and your wallet address. Clavis does not see the swap. A payment link you scan is asked in the same way.']],
      ['Your wallet address', ['My apps and the wallet check use it in your browser to find its last transactions. For older ones your browser asks the Clavis engine, which passes the question on to a public Solana node. The engine does not store the address.']],
      ['Signing in as a holder', ['Only when you sign in for a level does the engine keep your wallet address. With it go your last balance, your level, vote, card, name, picked apps, the wallets you watch and their names, your weekly reports and where your alerts go. The balance is read again every few hours. The pass stays in your browser for a day.', 'Nobody else can read any of it. A holder card shows your level, since when, and a name if you chose one. It never shows your address or how much you hold.']],
      ['Watched wallets', ['For wallets on a watch list the engine keeps which apps they used and their last swaps. All of that is public on Solana. Who watches a wallet is not. When nobody watches it any more, it is forgotten.']],
      ['Removing it', ['Your level page has a button that removes everything about your wallet at once and ends every pass. What stays is a scrambled mark that keeps old passes from working again. If your wallet holds less than the first level for 30 days, its entry is removed by itself.']],
      ['Public Solana nodes', ['Your browser also asks a public Solana node directly. Whoever runs it can see your internet address and what was asked. With a node of your own it is asked first.']],
      ['Alerts', ['For alerts in your browser we keep the address of its notification service, the apps and the kinds you chose. For a webhook we keep its address and the last deliveries. Switching off removes all of it.']],
      ['Team locks', ['A team lock is public for everybody who has its link. It holds the wallet addresses of the members, the approved apps and all signatures. It stays, because every client checks it from its first version on.']],
      ['Server', ['Internet addresses are used in memory for a minute to slow down floods of requests. They are not written to a file or a database by Clavis. The company that hosts the server may keep its own short logs.']],
      ['Fonts, pictures, scripts', ['All of them come from this site.']],
    ]} />
  )
}
