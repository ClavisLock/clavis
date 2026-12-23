import { Legal, legalMeta } from '@/components/Legal'

export const metadata = legalMeta('Own risk', 'What the lock covers and what it does not.')
export default function Page() {
  return (
    <Legal label="Own risk" title="What the lock does not do." lead="Clavis is a tool. You decide what to approve and what to sign, and you use it at your own risk." parts={[
      ['It locks code, nothing else', ['Prices, pools, settings and balances can change without new code. A transaction can lose money although every app in it is the one you approved.']],
      ['It does not judge apps', ['An approval means that you decided to use this version. Clavis does not check whether an app is good, and a page about an app is not a recommendation.']],
      ['It cannot cover every transaction', ['Some apps sign a transaction before your wallet sees it, and some transactions have no room left. Then nothing can be added. You are told so.']],
      ['Explanations can miss something', ['Changes are compared by software, and some explanations are written by a language model from its findings. The evidence is shown next to every sentence. For important decisions read the evidence, or the source of the app.']],
      ['Early warning is not a promise', ['Some teams upload new code hours before it goes live, others seconds before. Uploads can be missed when Solana nodes do not answer.']],
      ['Software has bugs', ['Clavis is open source and comes as it is, without any warranty. Try it with small amounts first.']],
      ['$CLAVIS', ['$CLAVIS is a token whose price can fall to zero. Holding it gives no share, no claim and no say. Buy only what you can afford to lose.']],
    ]} />
  )
}
