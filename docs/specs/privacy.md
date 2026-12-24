# Privacy

There are no accounts, no emails, no names and no passwords.

| Data | Where it lives |
|---|---|
| approvals | in the user's browser, extension or `clavis.lock` file. They can be exported and imported as a file |
| team lists | on the server, because a team shares them. They hold the list name, member addresses, approved apps and signatures |
| alert subscriptions | on the server: the browser's push address or a webhook address, and the apps to watch |
| holders who signed in | on the server: the wallet address, its last balance and level, vote, card, name, picked apps, watched wallets with their labels, reports |
| watched wallets | on the server: the apps they used and their last swaps, all from public transactions |
| the pass of a holder | in the browser, for one day |
| theme | in the browser |

## What the server can see

- The apps somebody asks about and the IP address the request comes from, as every web server can. Request addresses are
  kept in memory for fairness limits and are not written to the database or logs.
- "My apps" reads the wallet's recent transactions from a Solana node. The request goes through the site's node relay, which
  does not store the wallet address. A user can set their own node instead.
- The full list of someone's approvals is never sent. The web app asks for the current state of single apps.

- The wallet check reads a wallet from the browser. Older transactions go through the node relay, which does not store the address, and the address
  is only in the part of the link that browsers do not send.
- Settings, watched wallets and reports of a holder are only answered to a pass of that wallet. The card and the wall show a level, a name and a
  date, never the wallet address or the balance.

## What the server cannot do

- Read or change approvals.
- Change a team list, because each client checks the member signatures.
- Move funds. Nothing in Clavis asks for a key, and the lock adds only checks to a transaction the user signs in the wallet.

## Deleting

A holder can remove everything with one button. All rows about the wallet go, its passes end, and wallets that nobody else watches are forgotten. What
stays is a keyed hash of the address with the time, so that an older pass does not work again. A wallet that holds less than the first level for 30 days is removed by itself.

Alert subscriptions are deleted by the person who holds the push address or the webhook's secret. Subscriptions whose address stops
answering are removed. Team lists can be closed by a member with a signed message.
