# @clavis/core

The lock itself: reads Solana transactions of every version, adds the checks, compares approvals with the chain, verifies
team lists and reads `clavis.lock`. It is bundled into `clavis-sdk` and not published on its own.

The rules are written down in [docs/specs/lock.md](../../docs/specs/lock.md).
