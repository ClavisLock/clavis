# Change levels

A level says what kind of change it is. It is not an opinion about a team or a version, and it never says that an app
is good or bad. The level is computed from findings by fixed rules, never by a language model.

| Level | Name shown | Rule (first that matches, from the top) |
|---|---|---|
| `same` | Same code | the code hash is identical (redeployed, or room added) |
| `control` | Control changed | the upgrade key moved or was removed, or instructions whose names speak of control (admin, authority, owner, pause, freeze, sweep, migrate, rescue, emergency, upgrade, governance, or withdraw outside the everyday user actions) were added or removed |
| `interface` | Instructions changed | any instruction was added or removed, or its accounts or arguments changed |
| `behaviour` | Behaviour changed | the same transactions gave different results on the old and the new code |
| `logic` | Logic changed | functions or text changed |
| `rebuild` | Rebuilt | a different compiler moved most of the machine code and no instruction or text changed, or the file is another one with every function, text and number in it the same |
| `unknown` | Not compared | the version before is not saved |

A change can carry several facts. The level is the first match, the facts are all listed.

Wording rules: state what is different and where it is seen. Do not state why it was done. Do not use words that judge.

## The side by side test

Up to a handful of real transactions of the app are run again on both versions, with the same accounts, in a small local
Solana. There are three ways, tried in this order until the old code runs:

1. The whole transaction. Every instruction keeps its place, because a flash loan names the place of its borrow. A used up
   nonce and the price per unit are swapped for steps that do nothing.
2. The same transaction, but the instructions of other apps do nothing. This is what makes a flash loan testable when the
   bot that sent it refuses to run a minute later.
3. One instruction of the app, also when another app called it.

A transaction that does not run on the old code is not counted. One that gives two results on the same code is not counted.
