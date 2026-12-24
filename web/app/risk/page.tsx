import { Legal, legalMeta } from '@/components/Legal'

export const metadata = legalMeta('Own risk', 'What the lock covers and what it does not.')
export default function Page() {
  return (
    <Legal label="Own risk" title="What the lock does not do." lead="Clavis is a tool. You decide what to approve and what to sign, and you use it at your own risk." parts={[
      ['It locks code and settings, nothing else', ['Prices, pools and balances change all the time. Settings are locked only when they are in your approval. Clavis finds them through the interface file of an app, so an app without one has only its code locked, and the settings of a single pool, market or vault are not covered. A transaction can lose money although every app in it is the one you approved.']],
      ['It does not judge apps', ['An approval means that you decided to use this version. Clavis does not check whether an app is good, and a page about an app is not a recommendation.']],
      ['It cannot cover every transaction', ['Some apps sign a transaction before your wallet sees it, and some transactions have no room left. Then nothing can be added. You are told so.']],
      ['Explanations can miss something', ['Changes are compared by software, and some explanations are written by a language model from its findings. The evidence is shown next to every sentence. For important decisions read the evidence, or the source of the app.']],
      ['Early warning is not a promise', ['Some teams upload new code hours before it goes live, others seconds before. Uploads can be missed when Solana nodes do not answer.']],
      ['A test is not a promise', ['Clavis runs real transactions again on two versions of an app. The same result means that these transactions did the same. Others can do something else, and code can wait for a day or a wallet that is not in the test. When a transaction cannot be run, there is no result.']],
      ['New does not mean good', ['The launch radar shows new apps from keys that already hold an app with a name. Keys can be stolen, and teams can make mistakes. It is news, not a recommendation.']],
      ['Software has bugs', ['Clavis is open source and comes as it is, without any warranty. Try it with small amounts first.']],
      ['$CLAVIS', ['$CLAVIS is a token whose price can fall to zero. Holding it gives no share and no claim. The levels are a service that can change, pause or end. Buy only what you can afford to lose.']],
    ]} />
  )
}
