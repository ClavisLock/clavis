import { MAX_SYNC_BOX, type SyncBox, verifySyncBox } from '@clavis/core'
import { type Db, now } from '../db.ts'
import { ApiError } from './http.ts'

/** Keeps the newest box of every shared list. It cannot open one. It only checks that the owner of the list made it. */
export class SyncLists {
  constructor(private readonly db: Db) {}

  read(id: string, after = 0): SyncBox | { seq: number } {
    const r = this.db.prepare('select seq, box, signature from sync_lists where id = ?').get(id) as SyncBox | undefined
    if (!r) throw new ApiError(404, 'not-found', 'There is no shared list with this id.')
    return r.seq <= after ? { seq: r.seq } : r
  }

  save(id: string, input: any): { seq: number } {
    const b: SyncBox = { seq: input?.seq, box: input?.box, signature: input?.signature }
    if (typeof b.box === 'string' && b.box.length > MAX_SYNC_BOX) throw new ApiError(400, 'too-big', 'This list is too long to be shared.')
    if (!verifySyncBox(id, b)) throw new ApiError(400, 'bad-signature', 'This list was not signed by its owner.')
    const last = this.db.prepare('select seq, box from sync_lists where id = ?').get(id) as { seq: number; box: string } | undefined
    if (last && last.box === '') throw new ApiError(410, 'ended', 'Sharing this list was ended.')
    if (last && b.seq <= last.seq) throw new ApiError(409, 'newer-exists', 'Another device saved this list in the meantime.')
    this.db.prepare('insert into sync_lists (id, seq, box, signature, saved_at) values (?, ?, ?, ?, ?) on conflict (id) do update set seq = excluded.seq, box = excluded.box, signature = excluded.signature, saved_at = excluded.saved_at').run(id, b.seq, b.box, b.signature, now())
    return { seq: b.seq }
  }
}
