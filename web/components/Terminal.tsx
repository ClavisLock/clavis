'use client'
import { useState } from 'react'
import { Copy } from './Copy'

const K = ({ children }: { children: React.ReactNode }) => <span className="kw">{children}</span>
const S = ({ children }: { children: React.ReactNode }) => <span className="st">{children}</span>
const C = ({ children }: { children: React.ReactNode }) => <span className="cm">{children}</span>

const TABS: { id: string; name: string; install: string; body: React.ReactNode; foot: string }[] = [
  {
    id: 'sdk', name: 'SDK', install: 'npm i clavis-sdk', foot: 'Works with Phantom and every Solana library. Never holds user money.',
    body: (
      <>
        <K>import</K> {'{ Clavis }'} <K>from</K> <S>&quot;clavis-sdk&quot;</S>{'\n'}
        {'\n'}
        <K>const</K> clavis = <K>new</K> Clavis(){'\n'}
        {'\n'}
        <C>{'// once, after you have looked at the app'}</C>{'\n'}
        <K>await</K> clavis.approve(TARN_SWAP, {'{ '}name: <S>&quot;Tarn Swap&quot;</S>{' }'}){'\n'}
        {'\n'}
        <C>{'// every time'}</C>{'\n'}
        <K>const</K> locked = <K>await</K> clavis.lock(transaction){'\n'}
        <K>if</K> (locked.ok) <K>await</K> send(locked.transaction){'\n'}
        <K>else</K> console.log(locked.message){'\n'}
        <C>{'// Tarn Swap: The code changed since you approved it.'}</C>
      </>
    ),
  },
  {
    id: 'mcp', name: 'MCP', install: 'npx -y clavis-mcp', foot: 'The agent can look and lock. Approving is up to you.',
    body: (
      <>
        <C>{"// in your agent's MCP settings"}</C>{'\n'}
        {'{'}{'\n'}
        {'  '}<S>&quot;mcpServers&quot;</S>: {'{'}{'\n'}
        {'    '}<S>&quot;clavis&quot;</S>: {'{ '}<S>&quot;command&quot;</S>: <S>&quot;npx&quot;</S>, <S>&quot;args&quot;</S>: [<S>&quot;-y&quot;</S>, <S>&quot;clavis-mcp&quot;</S>] {'}'}{'\n'}
        {'  }'}{'\n'}
        {'}'}{'\n'}
        {'\n'}
        <C>{'// then, before the agent signs anything'}</C>{'\n'}
        <K>lock_transaction</K>{'\n'}
        <span className="no">Not locked.</span> Tarn Swap: The code changed since you approved it.{'\n'}
        <K>what_changed</K>{'\n'}
        A new fee on every swap, paid to a wallet the key holder picks.
      </>
    ),
  },
  {
    id: 'lockf', name: 'Lock file', install: 'npx clavis-sdk approve <app>', foot: 'Like a package lock file, for the Solana apps your project calls.',
    body: (
      <>
        <C>{'// clavis.lock, commit it with your project'}</C>{'\n'}
        {'{'}{'\n'}
        {'  '}<S>&quot;clavis&quot;</S>: 1,{'\n'}
        {'  '}<S>&quot;apps&quot;</S>: [{'{'}{'\n'}
        {'    '}<S>&quot;name&quot;</S>: <S>&quot;Fenland Lend&quot;</S>,{'\n'}
        {'    '}<S>&quot;slot&quot;</S>: 471200388,{'\n'}
        {'    '}<S>&quot;codeHash&quot;</S>: <S>&quot;c05e77a1…9b10&quot;</S>,{'\n'}
        {'    '}<S>&quot;rule&quot;</S>: {'{ '}<S>&quot;code&quot;</S>: <S>&quot;wait&quot;</S>, <S>&quot;key&quot;</S>: <K>true</K>, <S>&quot;waitSeconds&quot;</S>: 86400 {'}'}{'\n'}
        {'  }]'}{'\n'}
        {'}'}
      </>
    ),
  },
  {
    id: 'gh', name: 'GitHub check', install: 'npx clavis-sdk check', foot: 'The check fails until somebody on the team has approved the new version.',
    body: (
      <>
        <C># on every pull request and once a day</C>{'\n'}
        {'\n'}
        <span className="ok">ok  </span>  Fenland Lend  The code is the one you approved.{'\n'}
        <span className="ok">ok  </span>  Coble Pay  The code is the one you approved.{'\n'}
        <span className="no">STOP</span>  Tarn Swap  The code changed since you approved it.{'\n'}
        {'\n'}
        1 of 3 apps are not what you approved.
      </>
    ),
  },
]

export function Terminal() {
  const [on, set] = useState('sdk')
  return (
    <div className="term" data-r style={{ '--d': '.12s' } as React.CSSProperties}>
      <div className="tabs" role="tablist">
        {TABS.map(t => <button key={t.id} role="tab" aria-selected={on === t.id} className={on === t.id ? 'on' : ''} onClick={() => set(t.id)}>{t.name}</button>)}
      </div>
      {TABS.map(t => (
        <div key={t.id} className={`pane${on === t.id ? ' on' : ''}`}>
          <div className="inst"><span>{t.install}</span><Copy text={t.install} /></div>
          <pre>{t.body}</pre>
          <div className="pf">{t.foot}</div>
        </div>
      ))}
    </div>
  )
}
