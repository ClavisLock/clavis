# Clavis for the browser

Adds the lock to transactions before your wallet shows them. Works next to Phantom and other Solana wallets, in Chrome and browsers built on it.

## Build it

```bash
node extension/scripts/build.mjs
```

The folder `extension/dist` is the extension. The same files are packed into `web/public/clavis-extension.zip`, where the site offers them. The same source always gives the same file.

To try it, open `chrome://extensions`, switch on developer mode, choose Load unpacked and pick `extension/dist`.

Three settings are read while it is built.

| Setting | Meaning |
|---|---|
| `CLAVIS_API_URL` | address of the engine that says what changed |
| `CLAVIS_SITE_URL` | address of the site that may offer its list of approvals |
| `CLAVIS_NODES` | Solana nodes to ask, separated by commas. Without it the public ones |

## How it is put together

| File | Where it runs | What it does |
|---|---|---|
| `src/page.ts` | in the page, before its scripts | stands between the site and the wallet, for Phantom's own object and for the Wallet Standard |
| `src/bridge.ts` | next to the page | passes questions and answers on. No approval ever goes through it |
| `src/worker.ts` | in the background | compares the transaction with your approvals and adds the lock |
| `src/window.ts` | in the extension's own window | asks you. The only place where an app can be approved |
| `src/popup.ts`, `src/options.ts` | in the extension's own windows | your list, your team lists, your node, what it does on which site |

It asks for two permissions, to keep your list and to see the address of the tab whose small window you open. When you name your own Solana node it asks for that one address.

## Tests

`npm test -w extension` starts Chromium without a window, with the extension next to a wallet that behaves like Phantom, on a site, with a local Solana and a local engine. It needs a Chromium. Name one with `CLAVIS_CHROME` when none is found.
