# Levels for holders

People who hold $CLAVIS get more done for them. The lock, the feed, early warnings, alerts, the extension, the packages and the one-time wallet check are free for everybody and stay that way.

| Level | Holds | On top of the level below |
|---|---|---|
| Latch | 250,000 | a vote on which apps are read first, a weekly report on every app the wallet used, a holder card, 3 times the API room |
| Bolt | 1,000,000 | the wallet watch with alerts, the last swaps of the wallet on new code, its apps are read first, 2 votes, 10 times the API room |
| Gate | 5,000,000 | the launch radar and the key watch without delay, new code tested before it goes live, deep tests on 5 apps, 3 watched wallets, 25 times the API room |
| Keystone | 10,000,000 | one app under constant tests with its own weekly report, a live stream, 10 watched wallets, first in the test queue, 5 votes, a name on the wall, 50 times the API room |

`GET /v1/levels` has the amounts that count right now.

## Signing in

Your wallet signs a text. It says which site it is for, that it proves the wallet is yours for one day, and that it moves nothing. Clavis never asks for a transaction, and the tokens stay in the wallet.

The balance is read when you sign in and again every few hours. If it falls below a level, the level falls and its work rests, while your settings are kept. When it is back, everything goes on. A Solana node that does not answer never takes a level away.

## Votes

Votes are counted every six hours with the balance each wallet holds at that moment, so the same tokens cannot vote twice. The ten apps with the most votes go to the front of the queue. A vote is about order. It says nothing about how good an app is.

## The wallet watch

Clavis reads the last transactions of a watched wallet and lists every app in them. When one of those apps gets new code or a new key holder, or when new code is waiting, you are told. You can watch any wallet, because all of this is public on Solana. Your list is only shown to you.

## Your last swaps on new code

Clavis keeps the last swaps of a watched wallet with the accounts they used. When an app in them has new code, the same transaction runs on the old and on the new version, on a machine of Clavis. Nothing is sent to Solana. You see what was paid and received in each.

- Accounts are used as they were when the transaction was saved, a few minutes after it happened. If it does not run that way, the pools are set back to what they held right before it, and the page says so.
- SOL amounts are what the wallet gained or lost. Deposits for new coin accounts are part of them, the network fee is not.
- Some transactions cannot be run again, for example when the price has moved past their limit. Then you read why, and there is no result.
- The same result means the same coins moved and the same accounts were written for these transactions. Others can behave differently.

## The launch radar

A key belongs to a known team when it can change an app that has a public name and that people were seen using. A new app is on the radar when such a key signed its deploy. If an app was only handed to the key, the entry says so, because anybody can do that.

New does not mean good, and a known key can be stolen. The radar has no opinion about any app.

Everybody sees the radar one day later. From Gate up it is live.

## Tests before code goes live

New code has to be uploaded before it can go live. When an upload can be matched to one app by its texts and functions, the last transactions of that app run on it. When it fits several apps, the page says that it is for one of them, and nothing is tested.

## Pace

Tests take real computing, so one runs at a time. Every result is kept, and the same transaction never runs twice on the same code. Fresh code and higher levels go first.

## Removing everything

The button on your level page deletes your level, card, name, vote, watched wallets, reports and alerts from the server and ends every pass of your wallet.
