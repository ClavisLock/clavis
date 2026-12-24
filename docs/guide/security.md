# Security

## What you trust

| Part | What happens if it lies |
|---|---|
| The Clavis server | You may read something wrong about a change. The lock still compares with your own approval, so changed code still fails. It could leave out a settings account, so look at the list before you approve. |
| A Solana node | A wrong answer can make a transaction fail. It cannot make changed code pass, because the check runs on Solana. |
| Lighthouse | It runs the check. It has no upgrade key, so it cannot change. |
| A pass for holders | Whoever has it can read and change the settings of your level for a day. It cannot move anything. Remove everything on your level page ends all passes at once. |
| Your browser or lock file | Your approvals live there. Whoever can change them can change what you approved. |

## Limits

- Transactions that are signed before your wallet sees them cannot be locked.
- The lock is about code and, where they can be read, the [settings](/docs/settings) of an app. It does not look at prices, pools or other data.
- An explanation can miss something. The evidence is there so you can look yourself.
- The first time you open a team lock, your client has nothing to compare its age with.

## Report a problem

Use private vulnerability reporting on the GitHub page of the project. Please do not open a public issue for something that can hurt people before it is fixed.
