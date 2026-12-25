'use client'
import Link from 'next/link'
import { useState } from 'react'
import { useApprovalsBroken } from '@/lib/approvals'
import { giveSync, useExtension } from '@/lib/extension'
import { endForAll, leave, share, useSync } from '@/lib/sync'
import { Copy } from '../Copy'
import { Ago } from '../Time'
import { Code } from './Code'

/** Starts sharing, shows the code, and ends it. Used on the site and in the phone app. */
export function ShareCode({ phone }: { phone?: boolean }) {
  const s = useSync()
  const broken = useApprovalsBroken()
  const ext = useExtension()
  const [open, setOpen] = useState(false)
  const [sure, setSure] = useState(false)
  const small = phone ? '' : ' sm'
  if (!s.on)
    return (
      <div className="share">
        <p>{s.ended ? 'Sharing was ended on another device. Your list stays here as it is.' : phone ? 'Use one list on this phone and on your computer. It is closed with a key that only your devices have.' : 'Clavis on your phone has the same list. It is closed with a key that only your devices have.'}</p>
        <div className="cta">
          {phone ? <Link className="btn btn-ink" href="/app/link">Scan the code of my computer</Link> : null}
          <button className={`btn btn-line${small}`} disabled={s.busy || broken} onClick={() => void share().then(ok => setOpen(ok))}>{s.busy ? 'Closing the list' : phone ? 'Show a code here' : 'Show the code'}</button>
        </div>
        {s.error && <p className="err" role="alert">{s.error}</p>}
      </div>
    )
  return (
    <div className="share">
      <p>{s.error ? <span className="err">{s.error}</span> : <>Your devices have one list{s.at ? <>, in step <Ago at={s.at} /></> : ''}.</>}</p>
      {open && (
        <div className="shown">
          <Code text={s.link} label="Code that connects another device" />
          <p>{phone ? 'Scan it with your other phone, or paste the code on your computer.' : 'Scan it with the camera of your phone.'} Whoever has this code can read and change your list, so show it to nobody.</p>
          <Copy className={`btn btn-line${small}`} text={s.code} label="Copy the code" />
        </div>
      )}
      <div className="cta">
        <button className={`btn btn-line${small}`} onClick={() => setOpen(!open)}>{open ? 'Hide the code' : 'Connect another device'}</button>
        {ext && !phone && <button className={`btn btn-line${small}`} onClick={() => giveSync(s.code)}>Connect the extension</button>}
        <button className="tlink quiet-l" onClick={() => setSure(!sure)}>Stop sharing</button>
      </div>
      {sure && <div className="cta"><button className={`btn btn-line${small}`} onClick={() => { leave(); setSure(false) }}>Only on this device</button><button className={`btn btn-line${small}`} disabled={s.busy} onClick={() => void endForAll().then(() => setSure(false))}>On all of them</button></div>}
    </div>
  )
}
