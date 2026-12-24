# How the lock works

## One small check

The code of an upgradeable Solana app sits in an account called ProgramData. The first bytes of that account hold the slot of the last deploy and the upgrade key. Every new deploy writes a new slot, so the slot names exactly one version of the code.

Clavis adds an instruction to your transaction that says: this slot has to be the one I approved. If it is not, the whole transaction fails.

The check is run by [Lighthouse](https://github.com/Jac0xb/lighthouse), a public Solana program made by others for checks like this one. It has no upgrade key. The idea of checking an account inside a transaction is theirs. Clavis has no program of its own on Solana, so there is none that could be changed.

| | |
|---|---|
| Room | 81 bytes for the first app, 49 for each further one. Settings need about 60 to 130 more for each account |
| Compute | about 1,200 units for each app |
| Extra signatures | none |
| Extra fee | none |

## Rules

| Rule | What it means |
|---|---|
| Only this version | The default. Any new deploy stops the transaction. |
| Wait | Newer code is fine once it has been live as long as you say, such as 24 hours. Others go first. |
| Same key | Also stop when the upgrade key is no longer the one you approved. |
| Time limit | The approval runs out at a time you choose. |
| Same settings | Also stop when a fee, limit, admin key or price feed is another one. More about the [settings lock](/docs/settings). |

All of them are checked on Solana while the transaction runs. They are part of what you sign, so they cannot change afterwards.

## Where the approved version comes from

From your own approval, and nowhere else. The Clavis server can say that an app changed. It cannot say what you approved, because it does not know.

When you approve an app, two Solana nodes are asked where that is possible, and they have to agree.

## Apps inside apps

An app can call other apps. Solana only allows that for apps that are listed in the transaction, so Clavis reads that list and finds all of them. Apps you have not approved are shown before you sign.

## When it does not fit

A transaction has a size limit. When there is no room for the lock you get told how many bytes are missing. You never get a transaction that is only partly locked without being told. Version 1 transactions have more room, and Clavis can move a transaction to version 1 if your wallet can sign it.

## Room for a bigger program

Teams sometimes make room before they deploy. That also writes a new slot, so the lock stops then as well. The code is still the same, and Clavis says so when it asks for a new approval.
