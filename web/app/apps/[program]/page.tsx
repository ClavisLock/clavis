import type { AppLink, OpenUpload } from 'clavis-sdk'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AppName, Fact, Holder, nameOf, NoEngine, PageHead } from '@/components/bits'
import { Boundary } from '@/components/Boundary'
import { Copy } from '@/components/Copy'
import { EventRow } from '@/components/Feed'
import { HolderFirst } from '@/components/HolderFirst'
import { Links } from '@/components/Links'
import { Refresh } from '@/components/Refresh'
import { Ago } from '@/components/Time'
import { SettingsOf } from '@/components/Settings'
import { UploadRow } from '@/components/Uploads'
import { YourLock } from '@/components/YourLock'
import { API, SITE } from '@/lib/config'
import { bytes, length, number, plural, short } from '@/lib/format'
import { app, settings } from '@/lib/server'

type Props = { params: Promise<{ program: string }> }
const load = async (p: Props['params']) => {
  const { program } = await p
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(program)) notFound()
  return { program, r: await app(program) }
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { r, program } = await load(params)
  const name = r.ok ? nameOf(r.value) : short(program)
  return { title: name, description: `Who can change the code of ${name} on Solana, when it last changed, and what changed.` }
}
const READING: Record<string, string> = { save: 'the code', history: 'the history of its deploys', rebuild: 'an older version', compare: 'the difference between two versions', holder: 'who holds the key', replay: 'transactions on both versions', settings: 'its settings', explain: 'the explanation', upload: 'an open upload' }
const https = (u: string | null) => (u && /^https:\/\//.test(u) ? u : null)

export default async function Page({ params }: Props) {
  const { program, r } = await load(params)
  if (!r.ok)
    return (
      <>
        <PageHead label="App" title={short(program)} group="watch"><p className="lead mono addr-l">{program}</p></PageHead>
        <section className="band tight"><div className="wrap">{r.status === 404 ? <div className="quiet"><b>There is no app here that somebody could change.</b><p>The address may be a wallet, a token, a closed app, or an app on an old loader whose code is final. There is nothing to approve.</p><Link className="btn btn-line" href="/apps">All apps</Link></div> : <NoEngine what="this app" />}</div></section>
      </>
    )
  const a = r.value
  const set = a.closed ? null : await settings(program)
  const name = nameOf(a)
  const link = https(a.link)
  const working = a.working.map(w => READING[w]).filter(Boolean)
  const uses = a.uses.filter((u: AppLink) => u.seen > 0 || u.key)
  return (
    <>
      <PageHead label={a.nameFrom === 'interface' || a.nameFrom === 'security' ? 'App, by the name it gives itself' : 'App'} title={name} group="watch">
        <p className="lead mono addr-l">{program} <Copy text={program} className="tlink" /></p>
        <p className="tags">{a.closed && <span className="tag w">Closed</span>}{a.rank && <span>Number {number(a.rank)} by use lately</span>}{link && <a className="tlink" href={link} rel="noreferrer nofollow ugc">{new URL(link).host}</a>}<a className="tlink" href={`https://explorer.solana.com/address/${program}`} rel="noreferrer">On Solana</a></p>
      </PageHead>
      {working.length > 0 && <Refresh every={12} />}

      <section className="band tight">
        <div className="wrap">
          <div className="two">
            <div className="main">
              <dl className="cards3">
                <div><dt className="label">Can be changed by</dt><dd><Holder holder={a.key} /></dd></div>
                <div><dt className="label">Code last changed</dt><dd><b>{a.deployedAt ? <Ago at={a.deployedAt} /> : 'Being read'}</b><small className="mono">deploy {a.slot}</small></dd></div>
                <div><dt className="label">Usual notice</dt><dd><b>{a.team?.noticeSeconds != null ? length(a.team.noticeSeconds) : 'Not known yet'}</b><small>{a.team?.noticeSeconds != null ? a.team.noticeFrom === 1 ? 'from upload to live at its last known change' : `from upload to live, the middle of ${a.team.noticeFrom} changes` : 'read from its earlier uploads'}</small></dd></div>
              </dl>
              {working.length > 0 && <p className="reading"><i />Clavis is still reading {working.length > 1 ? `${working.slice(0, -1).join(', ')} and ${working.at(-1)}` : working[0]}. This page fills in on its own.</p>}
              {working.length > 0 && <HolderFirst program={program} />}

              {a.uploads.length > 0 && (
                <div id="uploads" className="block">
                  <h2 className="h2s">New code that is not live yet</h2>
                  <p className="lead">{a.uploads.length} {a.uploads.length === 1 ? 'upload is' : 'uploads are'} held by the key that can change this app. {a.sameKey.count > 0 ? 'The same key can change other apps, so an upload may be for one of those.' : 'It can go live at any moment, or never.'}</p>
                  <div className="panel"><ul>{a.uploads.slice(0, 6).map((u: OpenUpload) => <UploadRow key={u.address} upload={u} here={program} />)}</ul></div>
                </div>
              )}

              <div id="history" className="block">
                <h2 className="h2s">History</h2>
                {a.team && <p className="lead">{plural(a.team.changes, 'code change')} known{a.team.keyMoves ? `, and the key moved ${a.team.keyMoves === 1 ? 'once' : `${a.team.keyMoves} times`}` : ''}.</p>}
                <Boundary>{a.history.length ? <div className="panel"><ul className="erows one">{a.history.map(e => <EventRow key={e.id} event={e} />)}</ul></div> : <div className="quiet"><b>{a.working.includes('history') ? 'The history is being read.' : 'No change is known besides the version that runs now.'}</b><p>From here on every change is saved and compared.</p></div>}</Boundary>
              </div>
            </div>
            <div className="side">
              <Boundary><YourLock program={program} name={a.name} slot={a.slot} codeHash={a.codeHash} /></Boundary>
              <dl className="facts-l">
                <Fact name="Code">{a.codeHash ? <span className="mono" title={a.codeHash}>{short(a.codeHash)}</span> : 'not saved yet'}</Fact>
                {a.size !== null && <Fact name="Size">{bytes(a.size)}</Fact>}
                {a.compiler.length > 0 && <Fact name="Built with">{a.compiler.slice(0, 2).join(', ')}</Fact>}
                <Fact name="Public source">
                  {a.source.verified && https(a.source.verified.repo) ? <a className="tlink" href={a.source.verified.repo} rel="noreferrer nofollow">Matches the code that runs</a> : a.source.claimed && https(a.source.claimed.repo) ? <><a className="tlink" href={a.source.claimed.repo} rel="noreferrer nofollow">Named by the team</a><small>not for the version that runs now</small></> : 'none on record'}
                </Fact>
                <Fact name="Versions saved">{a.versions.length}</Fact>
                {a.sameKey.count > 0 && <Fact name="Same key">{plural(a.sameKey.count, 'other app')}</Fact>}
              </dl>
              {a.sameKey.apps.length > 0 && <div className="mini"><span className="label">The same key can change</span>{a.sameKey.apps.slice(0, 6).map(s => <AppName key={s.program} app={s} />)}</div>}
            </div>
          </div>
        </div>
      </section>

      {set?.state === 'ready' && (
        <section className="band paper tight" id="settings">
          <div className="wrap">
            <h2 className="h2s">Its settings</h2>
            <p className="lead">What the team can change without new code. Approve {name} and your lock covers these too.</p>
            <Boundary><SettingsOf settings={set} /></Boundary>
          </div>
        </section>
      )}

      {(uses.length > 0 || a.usedBy.length > 0) && (
        <section className={`band tight${set?.state === 'ready' ? '' : ' paper'}`} id="links">
          <div className="wrap">
            <h2 className="h2s">Built on each other</h2>
            <p className="lead">When one of these changes, the apps that call it run other code too.</p>
            <Boundary><Links app={a} uses={uses.slice(0, 12)} usedBy={a.usedBy.slice(0, 12)} /></Boundary>
          </div>
        </section>
      )}

      <section className="band tight">
        <div className="wrap">
          <div className="half">
            <div>
              <h2 className="h2s">What it can do</h2>
              {a.instructions.length ? (
                <>
                  <p className="lead">{plural(a.instructions.length, 'instruction')}, {a.instructions[0]!.from === 'code' ? 'read from the texts in its code' : 'from the interface file the team put on Solana'}.</p>
                  <ul className="inst-l mono">{a.instructions.slice(0, 60).map((i, n) => <li key={n}>{i.name}</li>)}</ul>
                  {a.instructions.length > 60 && <p className="mut">and {a.instructions.length - 60} more</p>}
                </>
              ) : <p className="lead">{a.working.includes('save') ? 'Clavis is reading the code now.' : 'The code does not name its instructions, and there is no interface file on Solana.'}</p>}
            </div>
            <div>
              <h2 className="h2s">Badge for its website</h2>
              <p className="lead">For the team behind {name}. It says how long the code has been the same and updates on its own.</p>
              <div className="badge-box"><img src={`${API}/v1/badge/${program}.svg`} alt={`Clavis badge of ${name}`} height={32} /></div>
              <div className="snip"><pre>{`<a href="${SITE}/apps/${program}">\n  <img src="${API}/v1/badge/${program}.svg" alt="Clavis" height="32">\n</a>`}</pre><Copy text={`<a href="${SITE}/apps/${program}"><img src="${API}/v1/badge/${program}.svg" alt="Clavis" height="32"></a>`} /></div>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
