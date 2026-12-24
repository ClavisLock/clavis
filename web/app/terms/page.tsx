import { Legal, legalMeta } from '@/components/Legal'

export const metadata = legalMeta('Terms', 'The terms for using Clavis.')
export default function Page() {
  return (
    <Legal label="Terms" title="The terms, in short." lead="By using the site, the extension, the API or the packages you agree to these." parts={[
      ['What it is', ['Clavis is free, open source software under the MIT license, and a public service that runs it. It gives information and adds checks to transactions you make yourself.']],
      ['What it is not', ['Clavis does not hold money, does not sign or send transactions and does not act for you. Nothing on the site is financial, legal or tax advice.']],
      ['Your part', ['You decide which apps you approve and what you sign. You look after your wallet, your keys and your clavis.lock. You follow the laws that apply to you.']],
      ['Fair use', ['The public engine is shared. Many requests in a short time are slowed down for everybody alike. Do not try to break it or to use it against others. You can run your own copy without any limit.']],
      ['Levels for holders', ['Some services need $CLAVIS in your wallet. The tokens stay with you and are not paid to anybody. What a level gives, and how much it needs, can change. Work is done in order and can take time, and there is no claim to a result. Names on the wall have to be fit for everybody and can be refused or removed.']],
      ['Names and marks', ['Names of apps, wallets and AI products belong to their owners. They are used to say what is meant. It does not mean that they work with us or stand behind Clavis.']],
      ['No warranty', ['The software and the service come as they are. As far as the law allows, the people who make Clavis are not liable for losses from using it or from not being able to use it.']],
      ['Changes', ['These terms can change. The version on this page is the one that counts, and older ones are in the public repository.']],
    ]} />
  )
}
