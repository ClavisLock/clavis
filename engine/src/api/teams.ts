import { type TeamBody, TeamError, type TeamRevision, verifyStep } from '@clavis/core'
import { type Db, now } from '../db.ts'
import { ApiError } from './http.ts'

/** Keeps team lists. It checks what it is given, but clients check everything again and do not have to trust it. */
export class Teams {
  constructor(private readonly db: Db) {}

  read(team: string): TeamRevision[] {
    return (this.db.prepare('select body, signature from teams where team = ? order by seq').all(team) as { body: string; signature: string }[]).map(r => ({ body: JSON.parse(r.body) as TeamBody, signature: r.signature }))
  }

  add(team: string, input: any): { seq: number } {
    if (!/^[0-9a-f]{64}$/.test(team)) throw new ApiError(400, 'bad-team', 'That is not a list id.')
    if (typeof input?.signature !== 'string' || input.signature.length > 200) throw new ApiError(400, 'bad-signature', 'The signature is missing.')
    const last = this.db.prepare('select body from teams where team = ? order by seq desc limit 1').get(team) as { body: string } | undefined
    const before = last ? (JSON.parse(last.body) as TeamBody) : null
    if (before && input?.body?.seq !== undefined && input.body.seq <= before.seq) throw new ApiError(409, 'newer-exists', 'Somebody changed this list in the meantime. Load it again and repeat your change.')
    let body: TeamBody
    try {
      body = verifyStep(before, { body: input.body, signature: input.signature }, team)
    } catch (e) {
      if (e instanceof TeamError || (e as Error).name === 'ApprovalError') throw new ApiError(400, 'bad-revision', `This change was refused: ${(e as Error).message}.`)
      throw e
    }
    if (body.at > now() + 600) throw new ApiError(400, 'bad-time', 'The clock of this computer is ahead. Set it right and try again.')
    const r = this.db.prepare('insert or ignore into teams (team, seq, body, signature, added_at) values (?, ?, ?, ?, ?)').run(team, body.seq, JSON.stringify(body), input.signature, now())
    if (!r.changes) throw new ApiError(409, 'newer-exists', 'Somebody changed this list in the meantime. Load it again and repeat your change.')
    return { seq: body.seq }
  }
}
