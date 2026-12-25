# Phone app

Clavis on an iPhone or an Android phone: your approved apps, what changed in them, and a swap with the lock inside. It is installed from the site and needs no store.

## Put it on your phone

Open `clavislock.app/app` on the phone.

- **iPhone.** Tap the share button of Safari, choose Add to Home Screen, and open Clavis from there.
- **Android.** Choose Install app in the menu of the browser, or the button in the settings of Clavis.

It opens in the browser as well. On an iPhone, messages only reach an app that is on the home screen.

## One list on all your devices

1. On your computer open My apps, or the settings of the extension, and choose Your phone. A code appears.
2. Scan it in the phone app. On an iPhone put Clavis on the home screen first, because an app there keeps its things apart from Safari. The code can be copied and pasted too.

From then on both have the same list. Approve an app on one and the other knows it, usually within a minute. If both changed the same app, the later approval counts. An app you took off on one device goes from the other as well, unless you approved it again since.

The code holds a random secret. From it your devices make a key that closes the list and a key that signs it. The list is closed before it leaves the device, so the server keeps a box it cannot open. It can neither change the list nor make one up, because every device checks the signature, and a device never takes an older list than it has seen.

Whoever has the code can read and change your list. Show it to nobody. If somebody saw it, stop sharing on all devices and start again with a new code.

## Messages

Switch them on in the settings of the phone app. You are told when an app on your list gets new code, other settings or a new key holder, and again when the change is explained. A touch opens the change.

To send them, the engine has to know which apps to watch and where your phone's notification service is. It keeps those two until you switch messages off. They are not tied to a name or a wallet.

## Decide on the phone

The gate of an app is open when it runs what you approved, and shut when it does not. Open a shut one and you see what changed in plain words, with the evidence, and the old and the new value of every setting. Then approve the new version or keep it shut. The rules are the same as on your computer.

## Sign with the lock

A phone has no browser extensions, so Clavis makes the transaction itself.

1. In Swap, choose two tokens and an amount. Clavis looks for a way that only goes through apps you approved, and shows them.
2. If the way needs an app you have not approved, you can read about it and approve it, or leave it.
3. Choose your wallet. It opens the last step in its own browser. There the transaction is made again with a fresh price, the lock goes in, and only then your wallet is asked to sign.

If one of the apps changes in between, the transaction fails and no tokens move. The network fee is still paid.

The scanner in Swap also reads Solana Pay codes and action links. Their transaction gets the lock in the same way.

The way through the pools comes from Jupiter's public service, which sees the tokens, the amount and your wallet address. Clavis takes no fee.

## Limits

- The lock covers what you start in the phone app. A site you open directly in the browser of your wallet gets no lock on a phone. On a computer the extension does that.
- A transaction that somebody signed before you cannot get a lock. The app says so.
- The lock says which code runs. It does not say whether a token or an app is good.
