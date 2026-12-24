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
    ['/check', 'Check a transaction'],
    ['/teams', 'Team locks'],
    ['/alerts', 'Alerts'],
  ],
  watch: [
    ['/feed', 'Live feed'],
    ['/early', 'Early warning'],
    ['/apps', 'All apps'],
    ['/built-on', 'Built on each other'],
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
  ['Use it', [['/my-apps', 'My apps'], ['/check', 'Check a transaction'], ['/teams', 'Team locks'], ['/alerts', 'Alerts'], ['/extension', 'Extension']]],
  ['Watch', [['/feed', 'Live feed'], ['/early', 'Early warning'], ['/apps', 'All apps'], ['/built-on', 'Built on each other'], ['/token', 'Token']]],
  ['Build', [['/docs', 'Docs'], ['/agents', 'AI agents'], ['/docs/api', 'API'], ['/roadmap', 'Roadmap'], ['/status', 'Status']]],
  ['Fine print', GROUPS.legal],
]
