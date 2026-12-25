export const MAIN = [
  ['/my-apps', 'My apps'],
  ['/feed', 'Feed'],
  ['/apps', 'Apps'],
  ['/extension', 'Extension'],
  ['/docs', 'Docs'],
  ['/roadmap', 'Roadmap'],
  ['/token', 'Token'],
] as const

/** Pages that belong together get one row of links under their title. */
export const GROUPS = {
  yours: [
    ['/my-apps', 'My apps'],
    ['/wallet', 'Wallet check'],
    ['/check', 'Check a transaction'],
    ['/teams', 'Team locks'],
    ['/alerts', 'Alerts'],
    ['/phone', 'Phone app'],
  ],
  watch: [
    ['/feed', 'Live feed'],
    ['/early', 'Early warning'],
    ['/apps', 'All apps'],
    ['/built-on', 'Built on each other'],
  ],
  holders: [
    ['/token', 'Token and levels'],
    ['/holder', 'Your level'],
    ['/holder/wallets', 'Wallet watch'],
    ['/holder/tests', 'Tests'],
    ['/radar', 'Launch radar'],
    ['/votes', 'Votes'],
    ['/wall', 'Keystone wall'],
  ],
  build: [
    ['/docs', 'Docs'],
    ['/agents', 'AI agents'],
    ['/status', 'Status'],
  ],
  legal: [
    ['/risk', 'Own risk'],
    ['/terms', 'Terms'],
    ['/privacy', 'Privacy'],
  ],
} as const
export type Group = keyof typeof GROUPS

export const FOOTER: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ['Use it', [['/my-apps', 'My apps'], ['/wallet', 'Wallet check'], ['/check', 'Check a transaction'], ['/teams', 'Team locks'], ['/alerts', 'Alerts'], ['/extension', 'Extension'], ['/phone', 'Phone app']]],
  ['Watch', [['/feed', 'Live feed'], ['/early', 'Early warning'], ['/apps', 'All apps'], ['/built-on', 'Built on each other']]],
  ['Holders', [['/token', 'Token and levels'], ['/holder', 'Your level'], ['/radar', 'Launch radar'], ['/votes', 'Votes'], ['/wall', 'Keystone wall']]],
  ['Build', [['/docs', 'Docs'], ['/agents', 'AI agents'], ['/docs/api', 'API'], ['/roadmap', 'Roadmap'], ['/status', 'Status']]],
  ['Fine print', GROUPS.legal],
]
