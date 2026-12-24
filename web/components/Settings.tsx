import { type AppSettings, type SettingChange, type SettingKind, settingLabel, settingText } from 'clavis-sdk'
import Link from 'next/link'
import { short } from '@/lib/format'

const KIND: Record<SettingKind, string> = { fee: 'Fee', limit: 'Limit', switch: 'Switch', admin: 'Key', price: 'Price feed' }
const GROUPS: [string, SettingKind[]][] = [['Fees and limits', ['fee', 'limit', 'switch']], ['Admin keys', ['admin']], ['Price sources', ['price']]]

function Value({ field, value }: { field: { name: string; type: string }; value: string | null }) {
  const text = settingText(field, value)
  if (field.type === 'pubkey' && text.length > 20) return <a className="mono" href={`https://explorer.solana.com/address/${text}`} rel="noreferrer" title={text}>{short(text)}</a>
  return <span className="mono">{text}</span>
}

/** Old value next to the new one. */
export function Changes({ list, more = 0, wide }: { list: SettingChange[]; more?: number; wide?: boolean }) {
  return (
    <ul className={`chg${wide ? ' wide' : ''}`}>
      {list.map((c, i) => (
        <li key={i}>
          <span className="nm">{wide && c.kind && <em>{KIND[c.kind]}</em>}<b>{c.name ? settingLabel(c.name) : c.of}</b></span>
          <span className="old">{c.name ? <Value field={c} value={c.from} /> : 'approved'}</span>
          <i aria-label="is now" />
          <span className="now">{c.name ? <Value field={c} value={c.to} /> : c.to === null ? 'gone' : 'other bytes'}</span>
        </li>
      ))}
      {more > 0 && <li className="mr">and {more} more</li>}
    </ul>
  )
}

const ROWS = 12
type One = { address: string; rows: { name: string; type: string; kind: SettingKind; value: string | null }[] }
function Rows({ rows }: { rows: One['rows'] }) {
  return <dl className="set-r">{rows.map((r, i) => <div key={i}><dt>{settingLabel(r.name)}</dt><dd><Value field={r} value={r.value} /></dd></div>)}</dl>
}

/** What a team can change in its app without new code: fees and limits, keys, price feeds. */
export function SettingsOf({ settings: s }: { settings: AppSettings }) {
  // One account of each kind is drawn. An app with one account for each fee tier has the others below.
  const types = s.types.map((t, i) => ({ t, accounts: s.accounts.filter(a => a.type === i).map((a): One => ({ address: a.address, rows: t.fields.map((f, k) => ({ ...f, value: a.values[k] ?? null })) })) })).filter(x => x.accounts.length)
  const first = types.flatMap(x => x.accounts[0]!.rows)
  const others = types.filter(x => x.accounts.length > 1)
  return (
    <>
      <div className="set-g">
        {GROUPS.map(([title, kinds]) => {
          const rows = first.filter(r => kinds.includes(r.kind)).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind))
          return (
            <section key={title}>
              <h3 className="label">{title}</h3>
              {rows.length ? <Rows rows={rows.slice(0, ROWS)} /> : <p className="mut">None named by this app.</p>}
              {rows.length > ROWS && <details><summary className="tlink">{rows.length - ROWS} more</summary><Rows rows={rows.slice(ROWS)} /></details>}
            </section>
          )
        })}
      </div>
      {others.map(({ t, accounts }) => (
        <details key={t.tag} className="set-o">
          <summary><b>{accounts.length} sets of {t.name}</b><span>The first one is shown above. A transaction checks the one it uses.</span></summary>
          <div className="panel scroll">
            <table>
              <thead><tr><th>Account</th>{t.fields.slice(0, 7).map(f => <th key={f.at}>{settingLabel(f.name)}</th>)}</tr></thead>
              <tbody>{accounts.map(a => <tr key={a.address}><td><Value field={{ name: '', type: 'pubkey' }} value={a.address} /></td>{a.rows.slice(0, 7).map((r, i) => <td key={i}><Value field={r} value={r.value} /></td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
      ))}
      <p className="set-n">Read from Solana every few minutes. Clavis finds them through the interface file the team put on chain and leaves out what belongs to a single pool. <Link className="tlink" href="/docs/settings">How the settings lock works</Link></p>
    </>
  )
}
