import Link from 'next/link'
import { Boundary } from '@/components/Boundary'
import { LiveStrip } from '@/components/Feed'
import { GateMap } from '@/components/GateMap'
import { Hero } from '@/components/Hero'
import { WalletAsk } from '@/components/levels/WalletAsk'
import { AGENTS } from '@/components/marks'
import { Photo } from '@/components/Photo'
import { Since } from '@/components/Since'
import { StepFigure, type StepKind } from '@/components/StepFigure'
import { Terminal } from '@/components/Terminal'
import { KNOWN } from '@/lib/config'
import { feed, status, summaries, token } from '@/lib/server'

const STEPS: { n: string; word: string; tone: string; fig: StepKind; title: string; text: string }[] = [
  { n: '01', word: 'Open', tone: 'ok', fig: 'approve', title: 'You approve', text: 'Pick an app you use. Clavis notes the exact code it runs today and who holds its key.' },
  { n: '02', word: 'New code', tone: 'ch', fig: 'change', title: 'The code changes', text: 'One night the key holder replaces the code. The app looks the same. Its address is the same.' },
  { n: '03', word: 'Shut', tone: 'no', fig: 'stop', title: 'Your transaction stops', text: 'The lock sees code you never approved. The transaction fails instead of going through. Nothing moves.' },
  { n: '04', word: 'Shut', tone: 'no', fig: 'read', title: 'You read what changed', text: 'The feed shows the change in plain English, with the evidence next to it. Take your time.' },
  { n: '05', word: 'Open', tone: 'ok', fig: 'again', title: 'You approve again', text: 'Happy with it? Approve the new version and carry on. Not happy? The gate stays shut.' },
]
const delay = (s: number) => ({ '--d': `${s}s` }) as React.CSSProperties

const FREE = [
  ['/docs/sdk', 'The lock', 'One line that stops a transaction when the code of the app changed.', 'M9 18h22v15H9zM14 18v-5a6 6 0 0 1 12 0v5M20 24v4'],
  ['/feed', 'The feed', 'Every new version of every app on Solana, as it lands.', 'M6 10h28M6 20h18M6 30h23M31 20h3'],
  ['/extension', 'The extension', 'The lock in your browser, with the wallet you already use.', 'M5 8h30v24H5zM5 15h30M9.5 11.5h1M14 11.5h1M15 24l4 4 7-8'],
  ['/wallet', 'The wallet check', 'Every app a wallet used, and which of them can still change.', 'M6 11h25v20H6zM6 16h25M26 23h8M26 21h8v5h-8z'],
  ['/agents', 'The tools for agents', 'Your agent checks an app before it signs.', 'M7 10l9 10-9 10M20 30h13'],
] as const

export default async function Home() {
  const [six, now, live, coin] = await Promise.all([summaries(KNOWN.map(k => k[0])), status(), feed('used=1&kinds=change,key,frozen,upload&limit=5'), token()])
  const checked = Math.floor(Date.now() / 1000)
  return (
    <>
      <Hero />

      <section className="band problem" id="problem">
        <div className="wrap">
          <div className="top-row" data-r>
            <p className="label">The problem</p>
            <p className="say">The app you trust today can run <em>different code</em> tomorrow, and nothing in your wallet tells you.</p>
          </div>
          <Boundary>{six && now && now.freshCode.day > 0 && <Since apps={six} freshDay={now.freshCode.day} checked={checked} />}</Boundary>
          <WalletAsk />
        </div>
      </section>

      <section className="band cypress" id="how">
        <div className="wrap">
          <div className="head" data-r>
            <p className="label">How it works</p>
            <h2>A gate that only opens for the code you approved.</h2>
            <p className="lead">You approve an app as it is today. From then on, every transaction you send through the lock checks that the code is still the same.</p>
          </div>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s.n} className="step" data-r style={delay(i * 0.08)}>
                <div className="n"><b>{s.n}</b><span className={s.tone}>{s.word}</span></div>
                <StepFigure kind={s.fig} after={i * 700} />
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="plate" id="lock">
        <div className="ph">
          <Photo name="plate" height={1280} alt="An old iron bolt and lock plate on a weathered wooden door" />
          <div className="over">
            <div className="wrap">
              <div className="txt" data-r>
                <p className="label">The lock</p>
                <h2>It adds <b>81 bytes</b> to a transaction.</h2>
                <p className="lead">That is the whole lock for one app. A short check inside your own transaction that says which code it may run. If the check and the code disagree, Solana itself rejects it.</p>
                <ul className="locks">
                  {['Lock to the exact code', 'Lock to who holds the key', 'Several apps in one transaction', 'Time limits on an approval', 'Shared locks for a team', 'Let others go first'].map((t, i) => <li key={t}><i>0{i + 1}</i>{t}</li>)}
                </ul>
                <p className="lnk"><Link className="tlink" href="/docs/lock">How the lock works</Link></p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="band paper" id="feed">
        <div className="wrap">
          <div className="head" data-r>
            <p className="label">The feed</p>
            <h2>Read what changed before the gate opens again.</h2>
            <p className="lead">Each change is compared with the version before it and explained in words anyone can read. The evidence sits right next to it, so you can check.</p>
          </div>
          <div className="console" data-r>
            <div className="c-list">
              <div className="c-bar"><span>One night in the feed</span></div>
              {[
                ['02:14', 'Tarn Swap', '', 'Logic changed', 'New fee on every swap, paid to a wallet the key holder picks.'],
                ['02:09', 'Fenland Lend', 'w', 'Early warning', 'New code is being uploaded. Not live yet.'],
                ['01:57', 'Marlpit Vault', 'k', 'Key moved', 'The key went from one wallet to a team wallet, 3 of 5.'],
                ['01:41', 'Coble Pay', '', 'Logic changed', 'One function in refunds is different. Nothing else.'],
                ['01:30', 'Reedmace Stake', '', 'Behaviour changed', 'Withdrawals now wait 7 days instead of 2.'],
                ['01:12', 'Osier Markets', 'k', 'Key removed', 'Nobody holds the key now. This code can never change.'],
              ].map(([time, who, tone, tag, what], i) => (
                <div key={time} className={`row${i === 0 ? ' sel' : ''}`}><time>{time}</time><span className="who">{who}</span><span className={`tag ${tone}`}>{tag}</span><span className="what">{what}</span></div>
              ))}
            </div>
            <div className="c-det">
              <div className="ttl"><h3>Tarn Swap changed its code</h3><span>02:14 UTC</span></div>
              <div className="plain">
                <span className="label">In plain English</span>
                <p>Every swap now takes <mark>a new fee that goes to a wallet chosen by the key holder</mark>. The key holder can raise that fee later without changing the code again.</p>
              </div>
              <div className="evi">
                <span className="label">The evidence</span>
                <div className="evi-grid">
                  <div className="code" aria-label="What is different between the two versions">
                    <div className="cm">old 7f3a…c21e   new b90d…44e7</div>
                    <div>  <span className="kw">instructions</span></div>
                    <div>    swap</div>
                    <div className="add">+   set_fee_rate</div>
                    <div className="add">+   set_fee_wallet</div>
                    <div>  <span className="kw">texts</span></div>
                    <div className="add">+   &quot;fee wallet does not match&quot;</div>
                    <div>  <span className="kw">accounts of swap</span></div>
                    <div className="add">+   fee_wallet</div>
                  </div>
                  <div className="run">
                    <div className="rh">The same real transaction, run on both versions</div>
                    <div className="rr"><span>Old code</span><b>you get 41.20 USDC</b></div>
                    <div className="rr new"><span>New code</span><b>you get 41.08 USDC</b></div>
                    <div className="rr"><span>Difference</span><b>0.12 USDC to fee wallet</b></div>
                  </div>
                </div>
              </div>
              <div className="meta">
                <div>Functions changed<b>1 of 23</b></div>
                <div>Key holder<b>one wallet</b></div>
                <div>Changes by this team<b>4 since June</b></div>
                <div>Your lock<b>shut until you approve</b></div>
              </div>
            </div>
          </div>
          <p className="made-up">This picture shows how a change reads. The names in it are invented. Below are the newest real ones.</p>
          <Boundary>{live && live.events.length > 0 && <LiveStrip first={live.events} />}</Boundary>
          <ul className="feed-notes">
            {[
              ['Compared with the last version', 'You see only what is different, never the whole program.'],
              ['Evidence beside every claim', 'Where it was seen in the code, so the explanation can be checked.'],
              ['One transaction, two versions', 'Where possible, real transactions are run on the old and the new code.'],
              ['A history for every team', 'How often they update, and what they changed before.'],
            ].map(([t, x], i) => <li key={t} data-r style={delay(i * 0.07)}><b>{t}</b>{x}</li>)}
          </ul>
        </div>
      </section>

      <section className="band" id="warning">
        <div className="wrap">
          <div className="trio">
            <article className="tri" data-r id="early">
              <p className="label"><span>Early warning</span><span>01</span></p>
              <h3>See new code while it is uploaded, before it is live.</h3>
              <p>Uploads are public, and Clavis watches them. Where a team has to sign, that is often hours ahead. Where one wallet does it all, it can be seconds. The lock stops the transaction either way.</p>
              <div className="fig">
                <div className="fh"><b>Fenland Lend</b><span>upload started 02:09 UTC</span></div>
                <div className="up" aria-hidden="true">{Array.from({ length: 24 }, (_, i) => <i key={i} className={i < 15 ? 'f' : ''} style={{ '--i': i } as React.CSSProperties} />)}</div>
                <div className="cap"><span><b>Uploading</b></span><span>not live yet</span></div>
                <ul className="fl">
                  <li><span>You are told</span><b>Now</b></li>
                  <li><span>Your lock on the old code</span><b>Still open</b></li>
                  <li><span>Goes live</span><b>When the key holder switches it on</b></li>
                </ul>
              </div>
            </article>
            <article className="tri" data-r style={delay(0.1)} id="others">
              <p className="label"><span>Let others go first</span><span>02</span></p>
              <h3>New code can wait a day before your lock takes it.</h3>
              <p>Tell your lock to hold back. A new version must be live for a time you choose, for example 24 hours, before your transactions will run it.</p>
              <div className="fig">
                <div className="fh"><b>Wait before trusting new code</b><span>24 hours</span></div>
                <div className="day" aria-hidden="true"><div className="gone" /><div className="nowm" /><div className="end" /></div>
                <div className="cap"><span>new code live</span><span><b>9 h in</b></span><span>24 h</span></div>
                <ul className="fl">
                  <li><span>Transactions on the new code</span><b>Stopped for 15 more hours</b></li>
                  <li><span>Meanwhile</span><b>Others run it and the feed explains it</b></li>
                  <li><span>After 24 hours</span><b>Your lock takes it</b></li>
                </ul>
              </div>
            </article>
            <article className="tri" data-r style={delay(0.2)} id="key">
              <p className="label"><span>Who holds the key</span><span>03</span></p>
              <h3>See who can change each app, and lock to that too.</h3>
              <p>Some apps are changed by one wallet. Some need a team to sign. Some can never change. If the key moves to someone new, your lock can stop that as well.</p>
              <div className="fig">
                <div className="fh"><b>Three kinds of key holder</b><span>who has to sign</span></div>
                <ul className="keys">
                  <li className="cur"><b>One wallet</b><span>One person can replace the code alone</span><em><i className="s" /><i /><i /><i /><i /></em></li>
                  <li><b>Team wallet, 3 of 5</b><span>Three people must sign a change</span><em><i className="s" /><i className="s" /><i className="s" /><i /><i /></em></li>
                  <li><b>Nobody</b><span>The key was given up. Code is final</span><em><i /><i /><i /><i /><i /></em></li>
                </ul>
                <p className="foot"><Link className="tlink" href="/apps">See who holds the key of any app</Link></p>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="band iron" id="builders">
        <div className="wrap">
          <div className="build">
            <div className="txt" data-r>
              <p className="label">Builders and AI agents</p>
              <h2>One line, and your agent only runs code you approved.</h2>
              <p className="lead">AI agents send transactions while nobody is watching. Give them the lock, and a code change stops them until a person has looked.</p>
              <ul className="ais" aria-label="Works with">{AGENTS.map(a => <li key={a.id}><Link href={`/agents#${a.id}`}>{a.mark}{a.name}</Link></li>)}</ul>
              <p className="ais-cap">Any agent that speaks MCP can use the lock and read the feed. <Link className="tlink" href="/agents">Rules to copy for each</Link></p>
            </div>
            <Terminal />
          </div>
          <ul className="kit" data-r>
            {[
              ['SDK', 'Add the lock in one call', 'sdk'], ['MCP server', 'For any AI agent', 'agents'], ['Command line', 'Check and approve', 'cli'], ['Lock file', 'Commit it with your code', 'cli'],
              ['GitHub check', 'On every pull request', 'github'], ['API', 'The whole feed as data', 'api'], ['Webhooks', 'Told the moment it changes', 'webhooks'], ['Python', 'The same lock, in Python', 'python'],
            ].map(([name, text, page], i) => <li key={name}><i>0{i + 1}</i><b><Link href={`/docs/${page}`}>{name}</Link></b><span>{text}</span></li>)}
          </ul>
        </div>
      </section>

      <section className="band paper" id="extension">
        <div className="wrap">
          <div className="ext">
            <div className="pops" data-r>
              <div>
                <div className="pop">
                  <div className="ph"><b>Lock added</b><span>tarnswap.app</span></div>
                  <div className="pb">
                    <div className="pr"><span>App</span><b>Tarn Swap</b></div>
                    <div className="pr"><span>Code</span><b>7f3a…c21e</b></div>
                    <div className="note lk"><b>Goes to your wallet</b>Same code you approved on 14 Dec. If it changes before this lands, the transaction fails.</div>
                    <div className="pa one"><span className="go">Nothing to do</span></div>
                  </div>
                </div>
                <p className="pop-cap"><b>Where it can,</b> the extension adds the lock for you.</p>
              </div>
              <div>
                <div className="pop">
                  <div className="ph"><b>Before you sign</b><span>fenlandlend.app</span></div>
                  <div className="pb">
                    <div className="pr"><span>App</span><b>Fenland Lend</b></div>
                    <div className="pr"><span>Code</span><b>e41c…0a96</b></div>
                    <div className="note wn"><b>Warning only</b>This app signed first, so no lock can be added. Its code changed 3 hours ago. Read what changed.</div>
                    <div className="pa"><span>Stop</span><span>Go on without</span></div>
                  </div>
                </div>
                <p className="pop-cap"><b>Where it cannot,</b> it warns you before you sign.</p>
              </div>
            </div>
            <div className="txt" data-r style={delay(0.1)}>
              <p className="label">Browser extension</p>
              <h2>The lock, in the wallet you already use.</h2>
              <p className="lead">Install it next to Phantom. When an app asks you to sign, Clavis checks the code against what you approved.</p>
              <p className="honest"><b>What it does not do.</b> Some transactions arrive already signed by the app, and nothing can be added to those. There you get a clear warning instead of a lock. Clavis does not cover every transaction.</p>
              <div className="cta"><Link className="btn btn-ink" href="/extension">Add to browser</Link><Link className="tlink" href="/docs/extension">How it decides</Link></div>
            </div>
          </div>
        </div>
      </section>

      <section className="band" id="token">
        <div className="wrap">
          <div className="token">
            <div className="txt" data-r>
              <p className="label">The token</p>
              <h2>$CLAVIS</h2>
              <p className="lead">The token of the Clavis project, on Pump.fun. Everything Clavis does works with it and without it.</p>
              {!coin?.live && <p className="lead">It is not live yet. Any other token with this name is not ours.</p>}
              {!!coin?.levels && <p className="lead">Who holds it gets more done for them. Four levels, from a vote on what is read first to a live radar for new apps.</p>}
              <div className="cta"><Link className="btn btn-saffron" href="/token">{coin?.live ? 'Buy $CLAVIS' : 'About $CLAVIS'}</Link>{!!coin?.levels && <Link className="tlink" href="/token#levels">The four levels</Link>}</div>
              <p className="risk">$CLAVIS is a token, not a promise. Its price can fall to zero. Buy only what you can afford to lose. Own risk.</p>
            </div>
            <div className="free" data-r style={delay(0.12)}>
              <div className="c-bar"><span>What Clavis gives you</span><span>No token needed</span></div>
              <ul>
                {FREE.map(([href, name, text, icon]) => (
                  <li key={href}><Link href={href}><svg viewBox="0 0 40 40" aria-hidden="true"><path d={icon} /></svg><span><b>{name}</b><small>{text}</small></span><em className="mono">Free</em></Link></li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="band cypress close" id="start">
        <div className="wrap">
          <div className="txt" data-r>
            <h2>Your gate.<br /><em>It opens when<br /> you say so.</em></h2>
            <p className="lead">Put the lock on the Solana apps you use. It never holds your money.</p>
            <div className="cta"><Link className="btn btn-ink" href="/my-apps">Lock my apps</Link><Link className="btn btn-line" href="/feed">Open the feed</Link><Link className="btn btn-line" href="/docs">Read the docs</Link></div>
            <p className="npm"><span>npm i clavis-sdk</span><span>npx -y clavis-mcp</span></p>
          </div>
          <div className="big"><GateMap /></div>
        </div>
      </section>
    </>
  )
}
