'use client'
import type { AppLabel, CodeComparison, ExplainedChange, TransactionTest, VersionInfo } from 'clavis-sdk'
import { useState } from 'react'
import { bytes, number, plural, short } from '@/lib/format'
import { AppName } from './bits'

/** Sentences on the left, their evidence on the right. Pointing at a sentence marks what it rests on. */
export function Explained({ explanation: x }: { explanation: ExplainedChange }) {
  const [on, set] = useState<string[]>([])
  const n = new Map(x.evidence.map((e, i) => [e.id, i + 1]))
  return (
    <div className="expl">
      <div className="plain">
        <span className="label">In plain English</span>
        {x.sentences.map((s, i) => (
          <p key={i} className={on.length && s.evidence.some(e => on.includes(e)) ? 'hit' : ''} onMouseEnter={() => set(s.evidence)} onMouseLeave={() => set([])}>
            {s.text}{' '}
            {s.evidence.map(e => <a key={e} href={`#ev-${n.get(e)}`} aria-label={`Evidence ${n.get(e)}`}>{n.get(e)}</a>)}
          </p>
        ))}
        <small className="mut">{x.by === 'model' ? 'Written by a language model from the findings. Every sentence was held against the evidence, and those without any were left out.' : 'Written from the findings by fixed rules.'}</small>
      </div>
      <div className="evid">
        <span className="label">The evidence</span>
        <ol>
          {x.evidence.map((e, i) => (
            <li key={e.id} id={`ev-${i + 1}`} className={on.includes(e.id) ? 'hit' : ''}>
              <b><i>{i + 1}</i>{e.title}</b>
              {e.detail.length > 0 && <ul className="mono">{e.detail.map((d, k) => <li key={k} className={/^\+|^added/i.test(d) ? 'add' : /^-|^removed/i.test(d) ? 'del' : ''}>{d}</li>)}</ul>}
              <small>{e.where}</small>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

function List({ title, added, removed, code }: { title: string; added: string[]; removed: string[]; code?: boolean }) {
  const [all, set] = useState(false)
  if (!added.length && !removed.length) return null
  const lines = [...removed.map(t => ['del', '-', t] as const), ...added.map(t => ['add', '+', t] as const)]
  return (
    <div className="dif">
      <h3>{title}<small>{[added.length && `${added.length} new`, removed.length && `${removed.length} gone`].filter(Boolean).join(', ')}</small></h3>
      <div className={`code${code ? '' : ' wrapt'}`}>{(all ? lines : lines.slice(0, 14)).map(([k, s, t], i) => <div key={i} className={k}>{s} {t}</div>)}</div>
      {lines.length > 14 && !all && <button className="tlink" onClick={() => set(true)}>Show all {lines.length}</button>}
    </div>
  )
}
const Apps = ({ list }: { list: AppLabel[] }) => <>{list.map(a => <AppName key={a.program} app={a} />)}</>

/** Everything that differs between two versions. */
export function Differences({ comparison: c, from, to }: { comparison: CodeComparison; from: VersionInfo | null; to: VersionInfo | null }) {
  const f = c.functions
  return (
    <>
      <div className="vers">
        {([['Before', from, c.size.from, f.from], ['After', to, c.size.to, f.to]] as const).map(([t, v, size, fn]) => (
          <div key={t}>
            <span className="label">{t}</span>
            <b className="mono">{v ? short(v.hash) : 'unknown'}</b>
            <dl>
              <div><dt>Deploy</dt><dd className="mono">{v?.slot ?? 'unknown'}</dd></div>
              <div><dt>Size</dt><dd>{bytes(size)}</dd></div>
              <div><dt>Functions</dt><dd>{number(fn)}</dd></div>
              <div><dt>Where it comes from</dt><dd>{v?.source === 'rebuilt' ? 'put together from its upload' : 'saved from Solana'}</dd></div>
            </dl>
          </div>
        ))}
      </div>
      {!c.sameCode && (
        <div className="fbar" role="img" aria-label={`${f.same} functions are the same, ${f.changed} changed, ${f.added} are new, ${f.removed} are gone`}>
          <div className="bars">
            {([['same', f.same], ['chg', f.changed], ['add', f.added], ['del', f.removed]] as const).map(([k, v]) => (v ? <i key={k} className={k} style={{ flexGrow: v }} /> : null))}
          </div>
          <ul><li className="same">{number(f.same)} the same</li>{f.lines ? <li className="same">{number(f.lines)} with moved line numbers</li> : null}<li className="chg">{number(f.changed)} changed</li><li className="add">{number(f.added)} new</li><li className="del">{number(f.removed)} gone</li></ul>
          {c.rebuilt && <p>Most of the machine code moved because the program was built with another compiler. The function numbers say little here. Instructions, texts and tests say more.</p>}
        </div>
      )}
      <div className="difs">
        {c.where && <div className="dif"><h3>Where the changed code is<small>{c.where.instructions.length ? plural(c.where.instructions.length, 'instruction') : 'shared code'}</small></h3><p className="chips mono-c">{c.where.instructions.map(n => <code key={n}>{n}</code>)}{c.where.shared > 0 && <span>{plural(c.where.shared, 'changed function')} shared by many instructions</span>}</p></div>}
        <List title="Instructions" added={c.instructions.added} removed={c.instructions.removed} code />
        {c.shape.map(s => <List key={s.name} title={`Inputs of ${s.name}`} added={[...(s.accounts?.added ?? []).map(a => `account ${a}`), ...(s.args?.added ?? []).map(a => `value ${a}`)]} removed={[...(s.accounts?.removed ?? []).map(a => `account ${a}`), ...(s.args?.removed ?? []).map(a => `value ${a}`)]} code />)}
        <List title="Texts in the program" added={c.texts.added} removed={c.texts.removed} />
        <List title="Numbers in the code" added={c.numbers.map(n => `${n.from} is now ${n.to}${n.texts.length ? `, near "${n.texts[0]!.slice(0, 80)}"` : ''}`)} removed={[]} />
        <List title="Long constants" added={c.constants.map(n => n.to)} removed={c.constants.map(n => n.from)} code />
        <List title="Solana functions it calls" added={c.syscalls.added} removed={c.syscalls.removed} code />
        <List title="Its own security entry" added={c.security.filter(s => s.to !== null).map(s => `${s.field}: ${s.to}`)} removed={c.security.filter(s => s.from !== null).map(s => `${s.field}: ${s.from}`)} />
        {(c.mentions.added.length > 0 || c.mentions.removed.length > 0) && (
          <div className="dif"><h3>Other apps it names<small>{[c.mentions.added.length && `${c.mentions.added.length} new`, c.mentions.removed.length && `${c.mentions.removed.length} gone`].filter(Boolean).join(', ')}</small></h3>
            {c.mentions.added.length > 0 && <p className="chips"><span>New</span><Apps list={c.mentions.added} /></p>}
            {c.mentions.removed.length > 0 && <p className="chips"><span>Gone</span><Apps list={c.mentions.removed} /></p>}
          </div>
        )}
      </div>
    </>
  )
}

export function Tests({ tests }: { tests: TransactionTest[] }) {
  if (!tests.length) return null
  const run = (r: TransactionTest['before']) => (r.ok ? 'went through' : `failed${r.error ? `, ${r.error}` : ''}`)
  return (
    <div className="tests">
      <h2 className="h2s">The same transactions, before and after</h2>
      <p className="lead">{plural(tests.length, 'real transaction')} of this app, run on both versions with the same accounts, on a small local Solana.</p>
      <div className="tgrid">
        {tests.map(t => (
          <div className="run" key={t.signature + t.instruction}>
            <div className="rh"><b className="mono">{t.instruction}</b> from <a className="mono" href={`https://explorer.solana.com/tx/${t.signature}`} rel="noreferrer">{short(t.signature)}</a></div>
            <div className="rr"><span>Old code</span><b>{run(t.before)}</b></div>
            <div className={`rr${t.same === false ? ' new' : ''}`}><span>New code</span><b>{run(t.after)}</b></div>
            {t.differences.slice(0, 4).map((d, i) => <div className="rr new" key={i}><span>{d.mine ? 'The user has' : 'Another account has'}</span><b>{d.before} before, {d.after} after</b></div>)}
            <div className="rr"><span>Result</span><b>{t.same === null ? 'could not be compared' : t.same ? 'no difference' : 'different'}</b></div>
          </div>
        ))}
      </div>
    </div>
  )
}
