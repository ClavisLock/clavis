# Browser extension

The extension adds the lock to transactions before your wallet shows them. It works with Phantom and other Solana wallets, in Chrome and browsers built on it.

## What happens when a site asks for a signature

1. The extension reads which apps the transaction can reach.
2. If all of them are approved and unchanged, it adds the lock and passes the transaction to your wallet. You see nothing extra.
3. If an app is not approved or has changed, a window opens. It says which app, who can change it and what changed. You can approve it, go on without the lock, or stop.
4. If the transaction is already signed by the app, nothing can be added. The window says so, and shows whether the apps are still the ones you approved.

The settings of an app are approved together with its code, where Clavis can read them. When one of them changes, the window shows the old value next to the new one. If a transaction has room for the lock on the code but not for the one on the settings, the window asks whether the code alone is enough. More about the [settings lock](/docs/settings).

A warning can be hidden for one site while its apps stay the same. When one of them changes, the window comes back.

In the small window of the extension you choose what it does on the site you are on. It adds the lock, only warns, or is off.

Your wallet still asks you to confirm at the end, as always. Phantom adds checks of its own for some transactions. They sit next to the lock and do not get in its way.

## What it can see

It reads transactions that sites hand to your wallet. It cannot sign, and it never sees your keys. Approvals are kept in the extension. A site gets back a transaction or a refusal, not your list. A site can notice that an app is approved, because no window opens for it.

It asks a Solana node about the apps in a transaction, and the Clavis engine what changed in an app that is not the one you approved. You can name your own node in the settings.

## One list with your phone

In the settings of the extension, Your phone shows a code. Scan it with the [phone app](/docs/phone) and both have one list. The list is closed with a key that only your devices have. Before a transaction is locked, the extension asks for the newest list, but it does not wait longer than a few seconds for it.

## Limits

The extension helps against code that changes behind your back. It does not help against a site that was made to get around it. The window of your wallet stays the last check.
