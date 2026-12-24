import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { hashCode, trimCode } from '@clavis/core'
import { type Db, now } from './db.ts'

/** Large enough to look back over a whole program and the one before it. */
const WINDOW = 25

/** Saved program files, one per SHA-256, compressed. Two apps or versions with the same code share one file. */
export class CodeStore {
  /** The disk is nearly full: only apps people use are saved. */
  tight = false
  constructor(private readonly db: Db, readonly dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  private file(hash: string, end: 'zst' | 'part' | 'diff') {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('not a code hash')
    return join(this.dir, hash.slice(0, 2), `${hash}.${end}`)
  }

  /** Where the file is. One that was packed away is put back first. */
  path(hash: string) {
    const path = this.file(hash, 'zst')
    if (!existsSync(path) && existsSync(this.file(hash, 'diff'))) this.unpack(hash)
    return path
  }

  has(hash: string): boolean {
    return existsSync(this.file(hash, 'zst')) || existsSync(this.file(hash, 'diff'))
  }

  /** The file an old version was packed against, or null when it stands on its own. */
  packedOn(hash: string): string | null {
    return (this.db.prepare('select base from packed where hash = ?').get(hash) as { base: string } | undefined)?.base ?? null
  }

  /**
   * Packs an old version as the difference to a newer one of the same app, which takes about a fifth of the room. Nothing is
   * lost: the file is put together again and compared before the big one goes. Returns the bytes that were saved.
   */
  pack(hash: string, base: string): number {
    if (hash === base || !existsSync(this.file(hash, 'zst')) || !this.has(base)) return 0
    // never in a circle: an app can go back to code it had before
    for (let b: string | null = base; b; b = this.packedOn(b)) if (b === hash) return 0
    const code = this.get(hash)
    const against = this.get(base)
    if (!code || !against) return 0
    const diff = zstdCompressSync(code, { dictionary: against, params: { [constants.ZSTD_c_compressionLevel]: 17, [constants.ZSTD_c_enableLongDistanceMatching]: 1, [constants.ZSTD_c_windowLog]: WINDOW } })
    const before = statSync(this.file(hash, 'zst')).size
    if (diff.length > before * 0.8 || hashCode(this.undo(diff, against)) !== hash) return 0
    writeFileSync(this.file(hash, 'part'), diff)
    renameSync(this.file(hash, 'part'), this.file(hash, 'diff'))
    this.db.transaction(() => {
      this.db.prepare('insert or replace into packed (hash, base, at) values (?, ?, ?)').run(hash, base, now())
      this.db.prepare('update codes set stored = ? where hash = ?').run(diff.length, hash)
    })()
    rmSync(this.file(hash, 'zst'))
    return before - diff.length
  }

  private undo = (diff: Uint8Array, base: Uint8Array) => new Uint8Array(zstdDecompressSync(diff, { dictionary: base, params: { [constants.ZSTD_d_windowLogMax]: WINDOW }, maxOutputLength: 12 * 1024 * 1024 }))

  private unpack(hash: string) {
    const base = this.packedOn(hash)
    const against = base && this.get(base)
    if (!against) throw new Error(`saved file ${hash.slice(0, 12)} cannot be put back`)
    const code = this.undo(readFileSync(this.file(hash, 'diff')), against)
    if (hashCode(code) !== hash) throw new Error(`saved file ${hash.slice(0, 12)} is damaged`)
    const packed = this.write(hash, code)
    this.db.transaction(() => {
      this.db.prepare('delete from packed where hash = ?').run(hash)
      this.db.prepare('update codes set stored = ?, back_at = ? where hash = ?').run(packed, now(), hash)
    })()
    rmSync(this.file(hash, 'diff'))
  }

  private write(hash: string, code: Uint8Array): number {
    const path = this.file(hash, 'zst')
    const packed = zstdCompressSync(code, { params: { [constants.ZSTD_c_compressionLevel]: 17, [constants.ZSTD_c_enableLongDistanceMatching]: 1 } })
    mkdirSync(join(this.dir, hash.slice(0, 2)), { recursive: true })
    writeFileSync(this.file(hash, 'part'), packed)
    renameSync(this.file(hash, 'part'), path)
    return packed.length
  }

  /** Seconds since the file was written. */
  age(hash: string): number {
    const f = (['zst', 'diff'] as const).map(end => this.file(hash, end)).find(existsSync)
    return f ? (Date.now() - statSync(f).mtimeMs) / 1000 : Infinity
  }

  /** Whether something still points at this file: a version of an app, an upload that is open, a kept transaction, or a file packed against it. */
  needed(hash: string, but: { upload?: string } = {}): boolean {
    return !!this.db
      .prepare(
        `select 1 where exists (select 1 from versions where hash = @hash) or exists (select 1 from uploads where hash = @hash and gone = 0 and address <> @upload)
         or exists (select 1 from capture_codes where hash = @hash) or exists (select 1 from packed where base = @hash)`,
      )
      .get({ hash, upload: but.upload ?? '' })
  }

  /** Deletes a file nothing points at. Returns the bytes that came free. */
  drop(hash: string, but: { upload?: string } = {}): number {
    if (this.needed(hash, but)) return 0
    let n = 0
    for (const end of ['zst', 'diff'] as const) {
      const f = this.file(hash, end)
      if (!existsSync(f)) continue
      n += statSync(f).size
      rmSync(f)
    }
    this.db.transaction(() => {
      this.db.prepare('delete from packed where hash = ?').run(hash)
      this.db.prepare('delete from codes where hash = ?').run(hash)
    })()
    return n
  }

  put(raw: Uint8Array): { hash: string; size: number; fresh: boolean } {
    const code = trimCode(raw)
    const hash = hashCode(code)
    const old = (['zst', 'diff'] as const).map(end => this.file(hash, end)).find(existsSync)
    if (old) {
      this.db.prepare('insert or ignore into codes (hash, size, stored) values (?, ?, ?)').run(hash, code.length, statSync(old).size)
      return { hash, size: code.length, fresh: false }
    }
    this.db.prepare('insert or replace into codes (hash, size, stored) values (?, ?, ?)').run(hash, code.length, this.write(hash, code))
    return { hash, size: code.length, fresh: true }
  }

  get(hash: string): Uint8Array | null {
    const path = this.path(hash)
    if (!existsSync(path)) return null
    const code = new Uint8Array(zstdDecompressSync(readFileSync(path), { maxOutputLength: 12 * 1024 * 1024 }))
    if (hashCode(code) !== hash) throw new Error(`saved file ${hash.slice(0, 12)} is damaged`)
    return code
  }

  addVersion(program: string, slot: number, raw: Uint8Array, source: 'chain' | 'rebuilt' | 'upload'): string {
    const { hash, size } = this.put(raw)
    this.db.prepare('insert or ignore into versions (program, slot, hash, size, source, saved_at) values (?, ?, ?, ?, ?, ?)').run(program, slot, hash, size, source, now())
    return hash
  }

  usage(): { files: number; raw: number; stored: number; versions: number } {
    const c = this.db.prepare('select count(*) files, coalesce(sum(size), 0) raw, coalesce(sum(stored), 0) stored from codes').get() as { files: number; raw: number; stored: number }
    const v = this.db.prepare('select count(*) n from versions').get() as { n: number }
    return { ...c, versions: v.n }
  }
}
