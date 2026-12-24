import type { HolderLevel, LevelName } from 'clavis-sdk'
import { number, plural } from './format'

const times = ['no', 'once', 'twice', 'three times', 'four times', 'five times']
const often = (n: number) => times[n] ?? `${n} times`

/** What a level adds to the one below it, in the order it is told. Numbers come from the engine. */
export function adds(l: HolderLevel): [title: string, text: string][] {
  const room: [string, string] = [`${l.room} times the API room`, 'For the bots, apps and agents you build on Clavis.']
  const list: Record<LevelName, [string, string][]> = {
    latch: [
      ['A vote', 'Say which app Clavis reads first. Votes are counted by themselves, every few hours.'],
      ['A weekly report', 'Every app your wallet used, what changed in it and who can change it next.'],
      ['A holder card', 'Your level as a picture, made to share on X.'],
      room,
    ],
    bolt: [
      ['The wallet watch', 'An alert the moment an app your wallet uses gets new code or a new key holder.'],
      ['Your last swaps on new code', 'Your own transactions, run on the old and the new version. You see what was paid and received in each.'],
      ['Your apps are read first', `Before others, when they change. Your vote counts ${often(l.votes)}.`],
      room,
    ],
    gate: [
      ['The launch radar', 'New apps from the keys of teams people know, the moment they show up on Solana.'],
      ['New code tested before it goes live', 'Real transactions run on uploaded code while it still waits for its key holder.'],
      ['The key watch', 'Upgrade keys that move, and team wallets that change their rules.'],
      [`Deep tests on ${l.picks} apps`, `You pick them. ${l.wallets} wallets on your watch.`],
      room,
    ],
    keystone: [
      ['One app under constant tests', 'Every change, and once a week with fresh transactions. With a report of its own.'],
      ['A live stream for bots', 'The radar and the key watch as data, as it happens.'],
      ['First in the test queue', `Your vote counts ${often(l.votes)}. ${plural(l.wallets, 'wallet')} on your watch.`],
      ['Your name on the wall', 'And on your card, if you want one.'],
      room,
    ],
  }
  return list[l.level]
}
export const coins = (n: string) => number(Number(n))
