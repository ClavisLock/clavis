# How changes are read

## Finding them

The engine asks Solana for the list of all apps and compares it with the one before. Code changes are asked for every 15 seconds, open uploads every 20 seconds, keys and closed apps every 10 minutes. It needs no help from the teams that make the apps.

## Saving them

Every version is saved when it goes live. The version before is put together again from its public upload transactions when it was not saved. For apps with a very long upload that can take a while, or fail when a piece is missing. Then the page says so.

## Comparing them

Two versions are compared by what is in the files. The instructions the program logs, its texts, its functions, numbers and addresses in the code, the other apps it names, its own security entry and its interface file on Solana. By following the calls in the new version, Clavis can often say which instructions the changed code belongs to.

Some numbers in a program are only addresses inside the file or line numbers of its source. They move with every small edit, so they are left out or named as such.

Then real transactions of the app are run on both versions, side by side, on a small local Solana with the same accounts. When the results differ you see by how much. Flash loans are tried as a whole transaction, borrow and repay together. Transactions that no longer run on the old code are left out, because markets move on.

If a team changed its compiler, most of the machine code moves although little else did. The page says so, and rests on the instructions, texts and tests instead.

## Levels

| Level | Meaning |
|---|---|
| Same code | deployed again, or room was added |
| Control changed | the upgrade key moved, or instructions whose names speak of control came or went |
| Instructions changed | instructions came or went, or take other inputs |
| Behaviour changed | the same transactions gave other results |
| Logic changed | functions, numbers or texts changed |
| Rebuilt | another compiler, or another file with every function, text and number the same |
| Not compared | the version before is not saved |

A level says what kind of change it is. It never says that an app or a team is good or bad.

## Explaining them

Each sentence of an explanation points to its evidence, and the evidence says where it was seen. A sentence without evidence is not shown. Some explanations are written by a language model. It only gets the findings, never decides a level, and every number and name it writes has to be in the evidence. Without a model the same findings are put into sentences by fixed rules.

Texts inside programs are written by strangers. They are treated as data everywhere.

## Before it goes live

New code has to be uploaded before it can go live, and uploads are public. Clavis shows them. How much time that gives depends on the team. When new code is handed to a team wallet, it is often hours. When one wallet does everything, it is often less than 30 seconds. Sometimes one key holds several apps, and then the page says that it is for one of them until the code is matched.

Anyone can send an upload to a key they do not hold. An upload therefore never names an app until its code looks like that app, and at most three a day become an alert for one app. Only the holder of the key can switch it on.

The lock does not depend on any of this. It stops the transaction either way.

## Names

A name is shown when the app itself gives one in its security entry or its interface file, or when it is on a short list that was checked by hand. Names that copy a well known app are not shown. When there is no name you see the address.
