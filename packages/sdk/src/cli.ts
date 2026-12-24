#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { ApprovalError, type ApprovedSettings, fromBase64, isAddress, LOCK_FILE, type LockRule, PUBLIC_NODES, settingLabel, settingText, settingValue, SITE_ADDRESS, toBase64 } from '@clavis/core'
import { ApiError } from './api.js'
import { Clavis } from './clavis.js'
import { fileStore } from './node.js'

const HELP = `clavis, a lock for Solana apps. Only runs the code you approved.

  clavis find <name>          find the address of an app
  clavis look <app>           what the app runs now and who can change it
  clavis settings <app>       its fees, limits, admin keys and price feeds right now
  clavis approve <app>        approve the app as it is now and write it to ${LOCK_FILE}
  clavis list                 the apps you approved
  clavis check                compare your approvals with Solana, for use in scripts
  clavis changes <app>        what changed in the app since you approved it
  clavis lock <transaction>   add the lock to an unsigned transaction (base64, a file, or - for input)
  clavis remove <app>         take back an approval
  clavis follow [app ...]     show changes as they happen

Options
  --wait <time>     with approve: also accept newer code once it has been live this long, such as 24h or 7d
  --key             with approve: also stop when the upgrade key moves
  --settings        with approve: also stop when a fee, limit, admin key or price feed is another one
  --until <time>    with approve: the approval runs out after this time, such as 30d
  --name <text>     with approve: a name for your own list
  --yes             with approve: do not ask
  --code-only       with lock: lock only the code when the settings do not fit into the transaction
  --allow-unknown   with lock: lock what is approved and leave other apps alone
  --file <path>     another lock file than ${LOCK_FILE}
  --node <address>  your own Solana node (or CLAVIS_NODE)
  --api <address>   another Clavis engine (or CLAVIS_API)
  --json            answer in JSON

Answers with 0 when all is well, 1 when something changed or was refused, 2 when the command could not run.`

class Usage extends Error {}

export interface Io {
  out(text: string): void
  err(text: string): void
  ask?(question: string): Promise<string>
  env: Record<string, string | undefined>
  stdin?(): string
}

export function readTime(text: string): number {
  const m = /^(\d{1,5})\s*(m|h|d|w)$/.exec(text)
  if (!m) throw new Usage(`"${text}" is not a time. Write it like 30m, 24h or 7d.`)
  return Number(m[1]) * { m: 60, h: 3600, d: 86_400, w: 604_800 }[m[2] as 'm' | 'h' | 'd' | 'w']
}

const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10)
const span = (s: number) => (s % 86_400 === 0 ? `${s / 86_400} day${s === 86_400 ? '' : 's'}` : s % 3600 === 0 ? `${s / 3600} hour${s === 3600 ? '' : 's'}` : `${Math.round(s / 60)} minutes`)
const ruleText = (r: LockRule) => [r.code === 'exact' ? 'only this version' : r.code === 'wait' ? `newer code after ${span(r.waitSeconds!)}` : 'any version', ...(r.key ? ['same upgrade key'] : [])].join(', ')
/** Every setting on its own line. */
const settingLines = (s: ApprovedSettings, indent = '  '): string[] =>
  s.accounts.flatMap(a => {
    const t = s.types[a.type]!
    const data = fromBase64(a.data)
    return [`${indent}${t.name} ${a.address}`, ...t.fields.map(f => `${indent}  ${settingLabel(f.name).padEnd(34)} ${settingText(f, settingValue(t, f, data))}`)]
  })
const label = (a: { name?: string | null; program: string }) => (a.name ? `${a.name} (${a.program})` : a.program)

export async function run(argv: string[], io: Io): Promise<number> {
  let values: Record<string, string | boolean | undefined>
  let words: string[]
  try {
    const r = parseArgs({
      args: argv, allowPositionals: true,
      options: { wait: { type: 'string' }, key: { type: 'boolean' }, settings: { type: 'boolean' }, 'code-only': { type: 'boolean' }, until: { type: 'string' }, name: { type: 'string' }, yes: { type: 'boolean', short: 'y' }, 'allow-unknown': { type: 'boolean' }, file: { type: 'string' }, node: { type: 'string' }, api: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
    })
    values = r.values
    words = r.positionals
  } catch (e) {
    io.err((e as Error).message)
    return 2
  }
  const [command, ...rest] = words
  if (!command || values.help) {
    io.out(HELP)
    return command || values.help ? 0 : 2
  }
  const nodes = String(values.node ?? io.env.CLAVIS_NODE ?? '').split(',').filter(Boolean)
  const store = fileStore(String(values.file ?? LOCK_FILE))
  const clavis = new Clavis({ node: nodes.length ? nodes : PUBLIC_NODES, store, api: String(values.api ?? io.env.CLAVIS_API ?? '') || undefined })
  const json = (body: unknown) => io.out(JSON.stringify(body, (_, v) => (v instanceof Uint8Array ? toBase64(v) : v), 2))
  const app = (): string => {
    if (rest.length !== 1) throw new Usage(`Name one app: clavis ${command} <address>`)
    if (!isAddress(rest[0])) throw new Usage(`"${rest[0]}" is not a Solana address. Use "clavis find" to look one up.`)
    return rest[0]
  }

  try {
    switch (command) {
      case 'find': {
        if (!rest.length) throw new Usage('Say what to look for: clavis find <name>')
        const apps = await clavis.api.search(rest.join(' '))
        if (values.json) json(apps)
        else io.out(apps.length ? apps.map(a => `${a.program}  ${a.name ?? 'no public name'}`).join('\n') : 'Nothing found.')
        return apps.length ? 0 : 1
      }
      case 'look': {
        const program = app()
        const code = await clavis.look(program)
        const more = await clavis.api.app(program).catch(() => null)
        const mine = (await clavis.approvals()).find(a => a.program === program)
        const approved = !mine ? 'no' : mine.slot === code.slot ? 'yes, this version' : 'yes, but an older version'
        if (values.json) json({ program, name: more?.name ?? null, slot: code.slot, codeHash: code.codeHash, size: code.code.length, upgradeKey: code.authority, keyHolder: more?.key ?? null, deployedAt: more?.deployedAt ?? null, openUploads: more?.openUploads ?? null, approved: mine ?? null })
        else
          io.out(
            [
              label({ name: more?.name, program }),
              `  Live since    ${more?.deployedAt ? `${day(more.deployedAt)}, ` : ''}deploy slot ${code.slot}`,
              `  Code          ${code.codeHash}`,
              `  Size          ${code.code.length.toLocaleString('en-US')} bytes`,
              `  Can change it ${more?.key?.text ?? (code.authority ? code.authority : 'Nobody. The code cannot be changed any more.')}`,
              ...(more?.openUploads ? [`  Uploads       ${more.openUploads === 1 ? 'One upload is' : `${more.openUploads} uploads are`} open on the key of this app`] : []),
              `  Approved      ${approved}`,
              ...(more ? [`  Page          ${SITE_ADDRESS}/apps/${program}`] : []),
            ].join('\n'),
          )
        return 0
      }
      case 'settings': {
        const program = app()
        const s = await clavis.settings(program)
        if (values.json) json(s)
        else io.out(s ? settingLines(s, '').join('\n') : 'This app has no settings that can be read. Its team put no interface file on Solana, or the file names none.')
        return s ? 0 : 1
      }
      case 'approve': {
        const program = app()
        const rule: LockRule = values.wait ? { code: 'wait', key: Boolean(values.key), waitSeconds: readTime(String(values.wait)) } : { code: 'exact', key: Boolean(values.key) }
        const expiresAt = values.until ? Math.floor(Date.now() / 1000) + readTime(String(values.until)) : undefined
        const code = await clavis.look(program)
        const more = await clavis.api.app(program).catch(() => null)
        const name = values.name ? String(values.name) : (more?.name ?? undefined)
        const before = (await clavis.approvals()).find(a => a.program === program)
        const settings = values.settings || before?.settings ? await clavis.settings(program) : null
        if (values.settings && !settings) throw new Usage('The settings of this app cannot be read, so they cannot be approved. Without --settings its code can be.')
        const question = [
          `${before && before.slot !== code.slot ? 'Approve the new version of' : 'Approve'} ${label({ name, program })}?`,
          `  Deploy slot   ${code.slot}`,
          `  Code          ${code.codeHash}`,
          `  Can change it ${more?.key?.text ?? code.authority ?? 'Nobody'}`,
          `  Rule          ${ruleText(rule)}${expiresAt ? `, until ${day(expiresAt)}` : ''}`,
          ...(settings ? ['  Settings', ...settingLines(settings, '    ')] : []),
        ].join('\n')
        if (!values.yes) {
          if (!io.ask) throw new Usage(`${question}\nNobody is here to answer. Add --yes when you have looked at it.`)
          io.err(question)
          if (!/^y(es)?$/i.test((await io.ask('Type yes to approve: ')).trim())) {
            io.err('Nothing was approved.')
            return 1
          }
        }
        const a = await clavis.approve(program, { rule, ...(expiresAt ? { expiresAt } : {}), ...(name ? { name } : {}), seen: { slot: code.slot, codeHash: code.codeHash }, settings })
        if (values.json) json(a)
        else io.out(`Approved ${label(a)} at slot ${a.slot}${a.settings ? `, with ${a.settings.accounts.length === 1 ? 'one settings account' : `${a.settings.accounts.length} settings accounts`}` : ''}. Written to ${store.path}.`)
        return 0
      }
      case 'list': {
        const apps = await clavis.approvals()
        if (values.json) json(apps)
        else io.out(apps.length ? apps.map(a => `${label(a)}\n  slot ${a.slot}, ${ruleText(a.rule)}${a.settings ? ', same settings' : ''}${a.expiresAt ? `, until ${day(a.expiresAt)}` : ''}`).join('\n') : `No approvals in ${store.path}.`)
        return 0
      }
      case 'check': {
        if (!existsSync(store.path)) throw new Usage(`There is no ${store.path} here. Make one with: clavis approve <app>`)
        const list = await clavis.check()
        const bad = list.filter(c => c.status.status !== 'same' && c.status.status !== 'accepted')
        if (values.json) json({ ok: !bad.length, apps: list.map(c => ({ program: c.approval.program, name: c.approval.name ?? null, ...c.status })) })
        else io.out([...list.map(c => `${bad.includes(c) ? 'STOP' : 'ok  '}  ${label(c.approval)}  ${c.message}`), '', bad.length ? `${bad.length} of ${list.length} ${list.length === 1 ? 'app is' : 'apps are'} not what you approved.` : list.length === 1 ? 'Your app is what you approved.' : `All ${list.length} apps are what you approved.`].join('\n'))
        return bad.length ? 1 : 0
      }
      case 'changes': {
        const program = app()
        const mine = (await clavis.approvals()).find(a => a.program === program)
        if (!mine) throw new Usage(`You have not approved this app. See what it runs with: clavis look ${program}`)
        const code = await clavis.look(program)
        if (code.slot === mine.slot) {
          if (values.json) json({ changed: false })
          else io.out('Nothing changed since you approved it.')
          return 0
        }
        const d = await clavis.api.compare(program, mine.slot, code.slot, 60)
        if (values.json) json({ changed: true, difference: d })
        else if (!d) io.out('The app changed. Clavis is still reading the older version. Try again in a few minutes.')
        else io.out([`${label({ name: mine.name, program })}: ${d.explanation.headline}`, ...d.explanation.sentences.map(s => `  ${s.text}`), '', `Approve it with: clavis approve ${program}`].join('\n'))
        return 1
      }
      case 'remove': {
        const program = app()
        const done = await clavis.remove(program)
        if (values.json) json({ removed: done })
        else io.out(done ? `Removed. ${program} is not approved any more.` : 'It was not approved.')
        return done ? 0 : 1
      }
      case 'lock': {
        if (rest.length !== 1) throw new Usage('Give one unsigned transaction: clavis lock <base64, file or ->')
        const given = rest[0] === '-' ? (io.stdin?.() ?? '') : existsSync(rest[0]!) ? readFileSync(rest[0]!, 'utf8') : rest[0]!
        let bytes: Uint8Array
        try {
          bytes = fromBase64(given.trim())
        } catch {
          throw new Usage('That is neither a file nor base64.')
        }
        const r = await clavis.lock(bytes, { unapproved: values['allow-unknown'] ? 'allow' : 'refuse', settings: values['code-only'] ? 'code-only' : 'refuse' })
        if (values.json) json(r.ok ? { ok: true, transaction: r.transaction, locked: r.locked, settings: r.settings, notLocked: r.notLocked, addedBytes: r.addedBytes } : { ok: false, code: r.code, message: r.message, apps: r.code === 'not-approved' ? r.apps : r.code === 'changed' ? r.apps.map(a => ({ program: a.program, ...a.status })) : [] })
        else if (r.ok) {
          io.err(`Locked ${r.locked.length} ${r.locked.length === 1 ? 'app' : 'apps'}, ${r.addedBytes} bytes added.${r.settings.leftOut ? ' The settings did not fit and are not locked.' : r.settings.locked.length ? ` Settings are locked too.` : ''}${r.notLocked.length ? ` Not approved and not locked: ${r.notLocked.join(', ')}.` : ''}`)
          io.out(toBase64(r.transaction))
        } else io.err(`Not locked. ${r.message}${r.code === 'not-approved' ? `\n${r.apps.map(a => `  clavis look ${a}`).join('\n')}` : ''}`)
        return r.ok ? 0 : 1
      }
      case 'follow': {
        const apps = rest.length ? rest : (await clavis.approvals()).map(a => a.program)
        if (!apps.every(isAddress)) throw new Usage('Give addresses of apps, or none to follow the ones you approved.')
        io.err(apps.length ? `Following ${apps.length} ${apps.length === 1 ? 'app' : 'apps'}. Stop with Ctrl C.` : 'Following every change on Solana. Stop with Ctrl C.')
        return await new Promise<number>(() => {
          clavis.api.follow({
            ...(apps.length ? { apps } : {}),
            onEvent: (e, stage) => (values.json ? io.out(JSON.stringify({ stage, ...e })) : io.out(`${new Date(e.time * 1000).toISOString().slice(0, 19).replace('T', ' ')}  ${label(e.app)}  ${e.headline}${stage === 'ready' ? `\n  ${e.summary}` : ''}`)),
            onError: e => io.err(`${e.message} Trying again.`),
          })
        })
      }
      default:
        throw new Usage(`There is no command "${command}". See clavis --help.`)
    }
  } catch (e) {
    const known = e instanceof Usage || e instanceof ApiError || e instanceof ApprovalError || (e as Error)?.name?.endsWith('Error')
    const message = known ? (e as Error).message : String(e)
    if (values.json) json({ error: message })
    else io.err(message)
    return 2
  }
}




/** Only when started as a command, not when a test loads this file. */
if (process.argv[1] && /(^|[\\/])(clavis|cli\.js|cli\.ts)$/.test(process.argv[1])) {
  const io: Io = { out: t => console.log(t), err: t => console.error(t), env: process.env, stdin: () => readFileSync(0, 'utf8') }
  if (process.stdin.isTTY)
    io.ask = async q => {
      const rl = createInterface({ input: process.stdin, output: process.stderr })
      const a = await rl.question(q)
      rl.close()
      return a
    }
  process.exitCode = await run(process.argv.slice(2), io)
}
