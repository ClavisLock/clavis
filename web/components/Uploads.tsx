import type { OpenUpload } from 'clavis-sdk'
import { bytes, short } from '@/lib/format'
import { AppName, Holder } from './bits'
import { Ago } from './Time'

/** New code that waits in an upload account. */
export function UploadRow({ upload: u, here }: { upload: OpenUpload; here?: string }) {
  const sure = u.app !== null
  return (
    <li className="urow">
      <div className="who">
        {here ? (
          <b>{u.app?.program === here ? 'Matches this app' : u.oneOf.length > 1 ? 'For one of the apps of this key' : 'Not matched yet'}</b>
        ) : sure ? <AppName app={u.app!} /> : (
          <><b>{u.oneOf.length === 1 ? 'Sent to the key of this app' : 'For one of these apps'}</b><span className="oneof">{u.oneOf.slice(0, 4).map(a => <AppName key={a.program} app={a} />)}{u.oneOf.length > 4 && <small>and more</small>}</span></>
        )}
        <p>{u.handedAt ? <>Handed to the key that can switch it on, <Ago at={u.handedAt} /></> : 'Held by the key that can switch it on'}{sure && u.likeness !== null ? `. Matched by its texts and functions, ${Math.round(u.likeness * 100)}% alike` : ''}</p>
      </div>
      <div className="cell2"><span className="label">Can switch it on</span><Holder holder={u.key} small /></div>
      <div className="cell2"><span className="label">First seen</span><b>{u.firstSeen ? <Ago at={u.firstSeen} /> : 'Before Clavis looked'}</b></div>
      <div className="cell2"><span className="label">Upload</span><a className="mono" href={`https://explorer.solana.com/address/${u.address}`} rel="noreferrer">{short(u.address)}</a><small>{bytes(u.size)}</small></div>
    </li>
  )
}
