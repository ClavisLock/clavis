import { createHash } from 'node:crypto'
import type { Db } from '../db.ts'
import { ApiError } from '../api/http.ts'
import { imitates } from '../names.ts'

/** Words that are not allowed, kept as short hashes, so that this file can be read by anybody. */
const ANYWHERE = new Set(`
  0a1097049a28 103492a53af0 188f6fac1a17 1cc8b08071a2 25973c409c41 29e2063af82e 2a2a79010b9b 2ccd9e351d97 2e7f9b989cc3 39b5dd006fe9
  3aa1a9ad45a3 3f27a771b630 3f76c4ac7a30 3ff52c0954c2 4d42cc6dd52f 4d8eb832ea9f 594e16723a90 5ae6e9a29cb2 6837571a554d 6df647b48d22
  6eda3f6323f8 6efc812baca4 75b2d7a8b4c8 7be0ff8eb559 8017686d0fa0 8530909f2308 87ca55c9e69b 89847dd2bd1a 8df3d3bb4975 92138512d18a
  9774f6f0e883 9bdbe2b231fc 9cc045068699 9ec18cec2b17 9f42cee4a7a2 a42429a5bbea a567cd0401ac addffb4c9ef8 af66096e8cd2 b0d559c8c714
  b42853210147 b4d889a3ac4e c04fb5bbf85a c30dce752c1b c412c8d1e5b6 c57f9d8a38a0 c76494d55298 cac06ee70cbf cc3b829bad0f ce6d36eeaf35
  d43ef1157383 d5243548ca73 d563194e4fe7 d6e55a26e2da df20ae1d7c3a eab8f049fee7 f8f2c183876f f9743ef0b343 ff83cf1af020 ffbd0d411260
`.trim().split(/\s+/))
/** Only as a word of their own, because they are part of many plain words. */
const ALONE = new Set(`
  07151fad587a 074bb9ee6951 0e3ec555a956 0ff867308a69 1470f64fbd55 14b082a4246f 18bc5064f232 272ae4d62bd2 2ea4634c3f34 42ae4be6c56c
  58a389dfa605 60eb7f807946 613763270772 680bb63fb666 6f3322ec0eeb 702fc3664473 7126374fadb0 7db04ef8714b 848447c70a69 8598cc0d0a51
  85cb808cea12 8ac913a22a85 8b08c6a2fb10 98df84fb5696 a5e40bc1790a abe9fc90a9b0 b5e350002375 b8bb7d1c5241 bd33df7e1487 c87c7341866b
  ce5daa0372e4 d24e40e3f838 d68c1abb56ed d8d287840998 de89ccd970ec df023ded1357 e4a14d40a1e7 e6163f839da8 e8cdf7d9f418 f01dd326d18c
  f55b3a2ac599 fefb4ba73398
`.trim().split(/\s+/))
const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 12]
const hash = (w: string) => createHash('sha256').update(`clavis wall ${w}`).digest('hex').slice(0, 12)

/** Words that would make a name look like it speaks for somebody. */
const VOICES = ['admin', 'administrator', 'moderator', 'mod', 'mods', 'team', 'official', 'support', 'helpdesk', 'help', 'staff', 'owner', 'founder', 'dev', 'devs', 'developer', 'ceo', 'security', 'system', 'verified', 'airdrop', 'claim', 'giveaway', 'solana', 'phantom', 'solflare', 'backpack', 'pumpfun', 'root', 'null', 'undefined', 'keystone', 'gate', 'bolt', 'latch']
const LINKS = ['http', 'https', 'www', 'com', 'xyz', 'app', 'net', 'org', 'fun', 'gg', 'io', 'dot', 'dotcom', 'tme', 'discord', 'telegram']

/** Letters and digits that look alike become one, so that "C1avis" and "Clavis" are the same name. */
export const look = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/0/g, 'o').replace(/[1i]/g, 'l').replace(/5/g, 's').replace(/3/g, 'e').replace(/4/g, 'a').replace(/7/g, 't').replace(/8/g, 'b').replace(/2/g, 'z').replace(/9/g, 'g').replace(/rn/g, 'm').replace(/vv/g, 'w')

const no = (why: string) => new ApiError(400, 'bad-name', why)

/** Decides about a name for the wall on its own. Returns the name as it is shown and the form that has to be the only one. */
export function wallName(db: Db, input: unknown): { name: string; key: string } {
  if (typeof input !== 'string') throw no('Write a name first.')
  const name = input.trim().replace(/ +/g, ' ')
  if (!/^[A-Za-z0-9 ]+$/.test(name)) throw no('Use plain letters, digits and spaces only.')
  const key = look(name)
  if (key.length < 3 || name.length > 20) throw no('A name has 3 to 20 letters and digits.')
  if (!/[a-z]/i.test(name)) throw no('A name needs at least one letter.')
  if (/[1-9A-HJ-NP-Za-km-z]{16,}/.test(name) && /\d/.test(name) && /[A-Z]/.test(name)) throw no('That looks like an address. Choose a name.')
  if (/(.)\1{3}/.test(key)) throw no('That name repeats one letter too often.')
  const words = name.split(' ').flatMap(w => [w, ...w.split(/(?<=[a-z])(?=[A-Z])/)]).map(look)
  const bad = words.some(w => ALONE.has(hash(w))) || ALONE.has(hash(key)) || [key, [...key].reverse().join('')].some(k => LENGTHS.some(n => Array.from({ length: Math.max(0, k.length - n + 1) }, (_, i) => k.slice(i, i + n)).some(part => ANYWHERE.has(hash(part)))))
  if (bad) throw no('That name cannot be on the wall. Choose another one.')
  if (key.includes(look('clavis')) || [...key].reverse().join('').includes(look('clavis'))) throw no('Names with Clavis in them are kept free, so that nobody can speak for it.')
  if (words.some(w => LINKS.map(look).includes(w))) throw no('A name cannot be a link.')
  if (words.some(w => VOICES.map(look).includes(w)) || VOICES.map(look).includes(key)) throw no('That word would make the name look official. Choose another one.')
  if (imitates(name) || knownApp(db, key)) throw no('That is the name of an app. Choose one of your own.')
  return { name, key }
}

function knownApp(db: Db, key: string): boolean {
  for (const r of db.prepare('select distinct name from programs where name is not null and used > 0').iterate() as Iterable<{ name: string }>) {
    const app = look(r.name)
    if (app.length < 3) continue
    if (app === key || (app.length >= 6 && key.includes(app))) return true
  }
  return false
}
