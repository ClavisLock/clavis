# Team locks

A team lock is one approved list that several people share. Everyone who uses it signs only for the versions on the list.

## How it stays yours

- The list is a chain of changes. Each one is signed by a member with their wallet.
- The address of the list is made from its first version, so another list cannot take its place.
- Every client checks all signatures from the first one on. Our server stores the list. It cannot change it.
- A client remembers the newest version it has seen and refuses an older one.

## Make one

Open Team locks on the site, name the list, add the wallets of the members and sign. Share the link. Any member can add an app, approve a new version, or change the members, always with a signature.

## Use one

In the browser and in the extension, open the link once. In code, name the list.

```ts
import { Clavis } from 'clavis-sdk'

const clavis = new Clavis({ teams: ['4f1c0d9a7be35826e1f04c97ab5d3f682c19e07b8a64d2f35c0b7e918da62f43'] })
```

When you approved an app yourself and the team did too, both approvals are checked and the stricter one decides.

`CLAVIS_TEAMS` does the same for the MCP server.
