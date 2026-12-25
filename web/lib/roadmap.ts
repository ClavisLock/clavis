/** What is built next, in order. Every step has four parts. No dates, a step is done when it works. */
export interface Step {
  id: string
  name: string
  why: string
  parts: readonly (readonly [title: string, text: string])[]
  /** Where to read about it, once it works. */
  done?: string
}

export const TODAY: readonly (readonly [href: string, title: string, text: string])[] = [
  ['/docs/lock', 'The lock', 'Your transaction stops if the code is not what you approved.'],
  ['/feed', 'The feed', 'Every code change on Solana, taken apart and explained.'],
  ['/extension', 'The extension', 'Adds the lock before your wallet shows the transaction.'],
  ['/docs/sdk', 'SDK and MCP', 'The same lock for apps, bots and AI agents.'],
]

export const STEPS: readonly Step[] = [
  {
    id: 'settings-lock',
    name: 'Settings lock',
    done: '/docs/settings',
    why: 'An app can change its fees or its admin without any new code. The lock covers that too.',
    parts: [
      ['Fees and limits', 'Approve the numbers an app runs on. If one of them moves, your transaction stops.'],
      ['Admin keys', 'See who can change the settings of an app, and stop when that key changes hands.'],
      ['Price sources', 'See which price feed an app reads, and stop when it is switched for another one.'],
      ['Before and after', 'Every change of settings in the feed, with the old value next to the new one.'],
    ],
  },
  {
    id: 'phone-app',
    name: 'Phone app',
    done: '/phone',
    why: 'Most people sign on their phone, so the lock belongs there as well.',
    parts: [
      ['iPhone and Android', 'The same lock and the same rules as on your computer.'],
      ['One list everywhere', 'Phone and computer share your approvals, encrypted so that only you can read them.'],
      ['Word when it counts', 'A message on your phone when an app you approved gets new code.'],
      ['Approve anywhere', 'Read what changed and decide on the spot, on a screen made for it.'],
    ],
  },
  {
    id: 'wallet-kit',
    name: 'Wallet kit',
    why: 'The best place for a lock is inside the wallet. This lets every wallet build it in.',
    parts: [
      ['One call', 'A wallet adds the lock with one function, before it shows you the transaction.'],
      ['Finished screens', 'Approve, compare and stop, ready to use and open to any design.'],
      ['Hardware wallets', 'The version you approved on the display of the device itself, away from any website.'],
      ['Test kit', 'Real transactions a wallet can run to prove that its lock stops what it should.'],
    ],
  },
  {
    id: 'treasury-locks',
    name: 'Treasury locks',
    why: 'Teams vote first and pay later. The code can change in between.',
    parts: [
      ['Votes tied to code', 'A team votes on one exact version. If the app changes before the money moves, it stays where it is.'],
      ['Wallets teams have', 'Works with the shared wallets teams use already, with nothing to move.'],
      ['Planned payments', 'Payouts and swaps that run on a timer, each one locked to approved code.'],
      ['A signed record', 'Who approved which version and when, ready to export.'],
    ],
  },
  {
    id: 'agent-rules',
    name: 'Agent rules',
    why: 'An AI agent with a wallet needs more than approved code. It needs limits you set.',
    parts: [
      ['Spending limits', 'How much an agent may move in a day, for each app.'],
      ['Allowed actions', 'Let it swap but not lend, or lend but not withdraw.'],
      ['Ask me first', 'Above your limit the agent waits, and you get the question on your phone.'],
      ['A full diary', 'Every transaction the agent signed, next to the rule that let it through.'],
    ],
  },
  {
    id: 'smart-approvals',
    name: 'Smart approvals',
    why: 'Many updates never touch the part you use. You should only be asked when one does.',
    parts: [
      ['By function', 'Approve the parts of an app you use, and Clavis follows them from version to version.'],
      ['Rebuilt, not changed', 'New files that do the same as before are recognised, so they do not stop you.'],
      ['Your circle', 'Wait until people you picked have approved the same version.'],
      ['Rules of your own', 'Write a rule once, such as three days live and two reviews, and use it for every app.'],
    ],
  },
  {
    id: 'full-replay',
    name: 'Full replay',
    why: 'Today a few real transactions run on the old and the new code. This makes it thousands.',
    parts: [
      ['Thousands of runs', 'Every new version of a big app against thousands of its own past transactions.'],
      ['Your whole history', 'All your swaps on the new code, where today it is the last ones.'],
      ['Odd cases on purpose', 'Strange inputs that nobody has sent yet, on both versions, to see where they differ.'],
      ['Repeat it yourself', 'Every test comes as a file, so anyone can run it and get the same result.'],
    ],
  },
  {
    id: 'signed-reviews',
    name: 'Signed reviews',
    why: 'A review is worth little if the code was replaced the week after.',
    parts: [
      ['One review, one version', 'A review belongs to the exact code that was read. New code needs a new one.'],
      ['You pick the reviewers', 'Choose whose word counts for you, and see at once what they signed.'],
      ['Kept on Solana', 'The signatures live on chain, where everyone can check them.'],
      ['From source to code', 'Proof that the public source really makes the code that runs.'],
    ],
  },
  {
    id: 'open-watchers',
    name: 'Open watchers',
    why: 'Watching Solana should not depend on one server, and not on us.',
    parts: [
      ['Run one at home', 'One download starts a watcher on your computer and connects it to the others.'],
      ['They check each other', 'Watchers compare what they saw. If one says something else, everybody can see it.'],
      ['No single server', 'The feed goes on when ours is down.'],
      ['A shared archive', 'Old versions of apps kept in many places, each one proven by its hash.'],
    ],
  },
  {
    id: 'lock-standard',
    name: 'Lock standard',
    why: 'This is the goal. One open lock for every wallet on Solana, no matter who made it.',
    parts: [
      ['An open standard', 'The rules written down so well that anyone can build the lock without us.'],
      ['One approval format', 'A file that every wallet, bot and agent can read.'],
      ['Apps take part', 'An app announces its next version early, and your wallet shows you before it is live.'],
      ['On from day one', 'New wallets that come with the lock already switched on.'],
    ],
  },
]
