# Run it yourself

Everything is open source, and the engine needs no account and no key.

```text
git clone https://github.com/ClavisLock/clavis.git
cd clavis
npm install
npm start
```

That starts the engine and the site, and prints their addresses. The first list of all apps is there after about a minute. Saving versions and reading histories goes on in the background for some hours, because public nodes only allow about one old transaction a second.

| Setting | |
|---|---|
| `CLAVIS_RPC` | Solana nodes to use, with commas. Free public ones when empty |
| `CLAVIS_RPC_BACKUP` | nodes that are only asked when all others failed |
| `CLAVIS_DATA_DIR` | where the database and saved versions go |
| `CLAVIS_SITE_URL` | address of your site |
| `OPENROUTER_API_KEY` | lets a language model write explanations. Without it they are written by fixed rules |
| `PORT` | port of the engine |
| `CLAVIS_TOKEN_MINT` | address of the token. The levels for holders are off without it |
| `CLAVIS_LEVELS` | four amounts of whole tokens, lowest first, like `250000,1000000,5000000,10000000` |

The engine makes room by itself before its disk is full. Half uploads go first, then old versions are packed. A version that the feed, a report or a test still points at is never deleted.

The engine needs one small server and a disk. It must run once, not in several copies, because it keeps its own database.

Every free node is asked once a minute for its newest slot, also the ones that are only there for bad times. `/status` shows which of them answer and how far behind they are. The nodes in `CLAVIS_RPC_BACKUP` are left alone until they are needed.
