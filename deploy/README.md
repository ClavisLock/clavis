# Running it on a host

Two services and one volume. Both files are built from the root of the repository.

| Service | File | Needs |
|---|---|---|
| engine | `deploy/engine.Dockerfile` | a volume, about 350 MB of memory, and up to 1 GB while it reads and compares programs |
| site | `deploy/site.Dockerfile` | nothing that lasts |

The engine keeps one database and every program version in its data folder, so run exactly one copy of it.

## Engine

| Setting | |
|---|---|
| `CLAVIS_DATA_DIR` | folder on the volume, `/data` in the image |
| `CLAVIS_SITE_URL` | address of the site, used in links and for the badge |
| `CLAVIS_SITE_SECRET` | the same long random text as on the site. With it the engine counts requests by visitor, without it all visitors of the site share one request limit |
| `CLAVIS_TRUSTED_PROXIES` | number of proxies in front, 1 on most hosts |
| `CLAVIS_RPC` | nodes to ask first, comma separated. Two public ones when empty |
| `CLAVIS_RPC_BACKUP` | nodes that are only asked when all of the others failed |
| `OPENROUTER_API_KEY` | explanations by a language model. Without it fixed rules write them |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | keys for notifications in the browser. Without them the engine makes its own and keeps them in the database |

| `CLAVIS_TOKEN_MINT` | the token the page shows. Empty until there is one. The levels for holders need it |
| `CLAVIS_LEVELS` | four amounts of whole tokens, lowest first. `250000,1000000,5000000,10000000` when empty |
| `CLAVIS_KEEPER_KEY`, `CLAVIS_KEEPER_SHARE`, `CLAVIS_KEEPER_LEAST_SOL` | the settings for buying back and burning. Without all of them the engine only reads |

Health check path: `/health`. A volume that belongs to root needs the service to run as root, which is how the image is set up.

## Site

`NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_SITE_URL` are needed while the image is built. `NEXT_PUBLIC_GITHUB_URL`, `NEXT_PUBLIC_X_URL`, `NEXT_PUBLIC_NODES` and `NEXT_PUBLIC_EXTENSION_URL` are optional. While it runs it reads `CLAVIS_API` when the engine has a private address, `CLAVIS_SITE_SECRET` and `CLAVIS_TRUSTED_PROXIES`.

Start the engine a day before the site opens. It then has a day of changes, and most histories have been read.
