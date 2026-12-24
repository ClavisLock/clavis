# Engine

Watches every app on Solana, saves each version, compares it with the one before, explains the change and serves the API.

```text
npm start -w engine
```

It polls public nodes and needs no key. It keeps an SQLite database and the saved versions in `CLAVIS_DATA_DIR`, and must run once, not in several copies. The rules it follows are in [docs/specs/feed.md](../docs/specs/feed.md) and [docs/specs/change-levels.md](../docs/specs/change-levels.md).

| Setting | |
|---|---|
| `PORT` | port of the API, 8787 when empty |
| `CLAVIS_DATA_DIR` | database and saved versions |
| `CLAVIS_RPC` | nodes with commas between them, free public ones when empty |
| `CLAVIS_RPC_BACKUP` | nodes that are only asked when all others failed |
| `CLAVIS_SITE_URL` | address of the site, for links in webhooks and badges |
| `CLAVIS_SITE_SECRET` | shared with the site's server, whose requests stand for many visitors |
| `OPENROUTER_API_KEY` | lets a language model write explanations. Every sentence is still held against the evidence |
| `CLAVIS_MODEL_SMALL`, `CLAVIS_MODEL_LARGE` | the models for all apps and for much used ones |
| `CLAVIS_TOKEN_MINT`, `CLAVIS_LEVELS` | the token and the four amounts for the [levels](../docs/guide/levels.md). Levels are off without the token |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | for alerts in the browser |
