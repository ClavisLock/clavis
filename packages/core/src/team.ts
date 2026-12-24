import { ed25519 } from '@noble/curves/ed25519'
import { type Approval, parseApproval } from './approvals.js'
import { cleanText } from './text.js'
import { addressBytes, fromBase64, isAddress, sha256hex } from './bytes.js'
import { canonical } from './canonical.js'

export interface TeamBody {
  v: 1
  /** Id of the list. Empty while revision 0 is hashed. */
  team: string
  seq: number
  prev: string
  name: string
  members: string[]
  approvals: Approval[]
  at: number
  closed?: true
  signer: string
}
export interface TeamRevision {
  body: TeamBody
  /** Base64 ed25519 signature of `teamMessage(body)`. */
  signature: string
}
/** What a client remembers about a list, so that it cannot be shown an older one. */
export interface TeamPin {
  team: string
  seq: number
  hash: string
}

export const TEAM_MAX_MEMBERS = 50
export const TEAM_MAX_APPROVALS = 200

export class TeamError extends Error {
  override name = 'TeamError'
}

export const teamId = (first: TeamBody): string => sha256hex(canonical({ ...first, team: '' }))
export const revisionHash = (body: TeamBody): string => sha256hex(canonical(body))

/** The text the wallet shows and signs. */
export function teamMessage(body: TeamBody): string {
  return [
    'Clavis team lock',
    `List: ${body.name}`,
    `Id: ${body.team}`,
    `Revision: ${body.seq}${body.closed ? ' (closes the list)' : ''}`,
    `Apps: ${body.approvals.length}`,
    `Members: ${body.members.length}`,
    `Content: ${revisionHash(body)}`,
  ].join('\n')
}

const BODY = new Set(['v', 'team', 'seq', 'prev', 'name', 'members', 'approvals', 'at', 'closed', 'signer'])

export function parseTeamBody(input: unknown): TeamBody {
  const bad = (why: string): never => {
    throw new TeamError(why)
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) bad('a revision must be an object')
  const b = input as Record<string, unknown>
  for (const k of Object.keys(b)) if (!BODY.has(k)) bad(`unknown field "${k.slice(0, 40)}"`)
  if (b.v !== 1) bad('unknown version')
  if (typeof b.team !== 'string' || !/^[0-9a-f]{64}$/.test(b.team)) bad('the list id is broken')
  if (typeof b.seq !== 'number' || !Number.isSafeInteger(b.seq) || b.seq < 0) bad('the revision number is broken')
  if (typeof b.prev !== 'string' || !/^([0-9a-f]{64})?$/.test(b.prev)) bad('the link to the revision before is broken')
  if (typeof b.name !== 'string' || !b.name || cleanText(b.name, 60) !== b.name) bad('the name must be 1 to 60 plain characters')
  if (!Array.isArray(b.members) || b.members.length < 1 || b.members.length > TEAM_MAX_MEMBERS || !b.members.every(isAddress)) bad(`a list has 1 to ${TEAM_MAX_MEMBERS} members`)
  if (new Set(b.members as string[]).size !== (b.members as string[]).length) bad('a member is listed twice')
  if (!Array.isArray(b.approvals) || b.approvals.length > TEAM_MAX_APPROVALS) bad(`a list holds at most ${TEAM_MAX_APPROVALS} apps`)
  const approvals = (b.approvals as unknown[]).map(parseApproval)
  if (new Set(approvals.map(a => a.program)).size !== approvals.length) bad('an app is listed twice')
  if (typeof b.at !== 'number' || !Number.isSafeInteger(b.at) || b.at < 0) bad('the time is broken')
  if (b.closed !== undefined && b.closed !== true) bad('closed can only be true')
  if (!isAddress(b.signer)) bad('the signer is not an address')
  return { ...(b as unknown as TeamBody), approvals }
}

export function verifySignature(message: string, signature: string, address: string): boolean {
  try {
    const sig = fromBase64(signature)
    return sig.length === 64 && ed25519.verify(sig, new TextEncoder().encode(message), addressBytes(address), { zip215: false })
  } catch {
    return false
  }
}

/** First revision of a new list. `signer` has to be one of the members. */
export function newTeam(input: { name: string; members: string[]; approvals: Approval[]; signer: string; at?: number }): TeamBody {
  const body: TeamBody = { v: 1, team: '', seq: 0, prev: '', name: cleanText(input.name, 60), members: input.members, approvals: input.approvals, at: input.at ?? now(), signer: input.signer }
  body.team = teamId(body)
  return parseTeamBody(body)
}

export function nextRevision(before: TeamBody, change: { name?: string; members?: string[]; approvals?: Approval[]; signer: string; closed?: true; at?: number }): TeamBody {
  return parseTeamBody({
    v: 1,
    team: before.team,
    seq: before.seq + 1,
    prev: revisionHash(before),
    name: change.name ?? before.name,
    members: change.members ?? before.members,
    approvals: change.approvals ?? before.approvals,
    at: change.at ?? now(),
    ...(change.closed ? { closed: true } : {}),
    signer: change.signer,
  })
}

const now = () => Math.floor(Date.now() / 1000)

/** Checks one step: `next` must follow `before` and be signed by somebody `before` allows. */
export function verifyStep(before: TeamBody | null, next: TeamRevision, team: string): TeamBody {
  const body = parseTeamBody(next.body)
  if (body.team !== team) throw new TeamError('this revision belongs to another list')
  if (!before) {
    if (body.seq !== 0 || body.prev !== '') throw new TeamError('the first revision is missing')
    if (teamId(body) !== team) throw new TeamError('the first revision does not match the list id')
    if (!body.members.includes(body.signer)) throw new TeamError('the first revision was not signed by a member')
  } else {
    if (before.closed) throw new TeamError('this list is closed')
    if (body.seq !== before.seq + 1 || body.prev !== revisionHash(before)) throw new TeamError('a revision is missing or was replaced')
    if (!before.members.includes(body.signer)) throw new TeamError('a revision was signed by somebody who is not a member')
  }
  if (!verifySignature(teamMessage(body), next.signature, body.signer)) throw new TeamError('a signature is not valid')
  return body
}

/**
 * Checks a whole list from its first revision. Returns the newest body and the pin to remember.
 * Throws when anything is off, so nothing from a broken list can reach the lock.
 */
export function verifyTeam(team: string, chain: TeamRevision[], pin?: TeamPin): { body: TeamBody; pin: TeamPin } {
  if (!/^[0-9a-f]{64}$/.test(team)) throw new TeamError('that is not a list id')
  if (!Array.isArray(chain) || !chain.length) throw new TeamError('the list is empty')
  if (pin && pin.team !== team) throw new TeamError('the remembered revision belongs to another list')
  let body: TeamBody | null = null
  let pinSeen = !pin
  for (const step of chain) {
    body = verifyStep(body, step, team)
    if (pin && body.seq === pin.seq) {
      if (revisionHash(body) !== pin.hash) throw new TeamError('the list was replaced by a different one')
      pinSeen = true
    }
  }
  if (!pinSeen) throw new TeamError('the server sent an older version of this list than you have already seen')
  return { body: body!, pin: { team, seq: body!.seq, hash: revisionHash(body!) } }
}
