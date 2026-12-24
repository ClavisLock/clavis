# Attack plan

Who could try to get past Clavis, how, and what stops it. The tests named here live next to the code and run with
`npm test`. "Limit" marks what Clavis does not stop.

## A hostile app

| Attack | What stops it |
|---|---|
| Swaps its code after approval | the slot check in the transaction |
| Swaps its code between signing and landing | same check, it runs on chain when the transaction runs |
| Swaps, then puts the old code back | every deploy has a new slot, so the old approval does not match |
| Hands the upgrade key to someone else | the key rule, and a `key` event in the feed |
| Changes a fee, an admin key or a price feed without new code | the settings in the approval are compared in the transaction. Limit: only for apps with an interface file on chain, and not for the settings of a single pool |
| Sends a transaction through a settings account nobody approved | an account of the same kind that is not in the approval stops the client |
| Moves its settings account behind a lookup table | the account is written into the transaction itself and checked there |
| Moves the changed code into a second app it calls | every reachable upgradeable app is listed. Unapproved ones are shown before signing |
| Signs the transaction first so nothing can be added | refused with `already-signed`, the extension warns. Limit: the user can still go on |
| Builds a transaction with no room for the lock | `too-big` with the bytes missing, never locked in part without saying so |
| Removes the lock after the user signed | impossible, the signature covers the whole message |
| Writes text into its program to steer the explanation | text from programs is data, see "program text" |
| Uses a name that looks like another app | names come only from listed sources and are shown with the address and the source |
| Speaks to the reader through texts and names in its program | a text or name that praises, advises or names Clavis is never repeated in a sentence. It stands in the evidence as a text of the program |
| Fakes the "already locked" state by adding its own Lighthouse call | the client compares the existing check with the user's approval byte by byte |

## A hostile engine (our own server, or whoever takes it over)

| Attack | What stops it |
|---|---|
| Says a changed app is unchanged | the transaction still carries the user's own slot and fails |
| Sends a different "approved" version | clients never take the approved version from the server |
| Names a wrong settings account, or leaves one out | the values come from the user's node and are shown before the approval. Limit: what the engine never names is not in the lock |
| Changes a team list | every revision is signed by a member and chained to the first one, whose hash is the list's address |
| Shows an old team list | clients remember the newest revision they saw and refuse older ones. Limit: a first-time visitor cannot know |
| Writes a false explanation | the evidence is shown next to each sentence and can be checked from the chain. Limit: a reader who approves from a false text alone |

## A hostile visitor

| Attack | What stops it |
|---|---|
| Hands an empty or foreign upload to the key of a known app, to raise a false warning | an upload names an app only when it is a whole program that looks like the app. Limit: a copy of the real code with a change in it looks like the app. The text says that only the key holder can switch it on |
| Hands over hundreds of uploads | at most 3 events per app and day, and uploads for one key wait behind those for other keys |
| Opens live streams and never reads them | a stream with more than 512 KB waiting is closed |
| Registers many webhooks that never answer | addresses that failed lately go through a narrow lane of their own |
| Fills the disk with team lists and alert lists | what one network can have kept is counted in bytes and given back over a day |
| Opens the pages of all apps to fill the queue | the site tells the engine whose page it builds, so the limits count the visitor. Apps nobody was seen using wait behind real changes, and at most 300 of them |
| Changes its IPv6 address for every request | the whole 64 bit network counts as one visitor, however it is written |

## A hostile node

| Attack | What stops it |
|---|---|
| Lies about the current version | the transaction fails, or the approval does not match the chain and fails later |
| Lies while the user approves | approval can ask a second node and refuses when the two disagree on the version or the key, which is what the lock checks |
| Lies about the current slot to shorten a wait | the wait is checked on chain with the clock |
| Hides an app that is called through another app | the list comes from the transaction's own accounts. A node can still call an app "not a program", so an approved app is locked whether or not the node knows it |
| Swaps the content of a lookup table | the lock's own accounts are never put in lookup tables, and a check whose account comes from one does not count as a lock. Limit: which inner apps are listed depends on the table content |

## A hostile page (web page next to the extension)

| Attack | What stops it |
|---|---|
| Calls the extension and approves its own app | approvals are made only in the extension's own window, never by page messages |
| Forges messages between page and extension | the page side can only ask "lock this transaction". Answers carry no approvals or secrets |
| Reads which apps the user approved | the page gets back a transaction or an error, not the list |
| Opens window after window | one question per tab at a time, the others wait. Closing the window means no |
| Lets the window open while the user is about to click | the button that says yes waits for a moment and never has the focus |
| Asks through `request` with plain data, which some sites do in good faith | the same question goes to the extension |
| Says a transaction is for a test network | Limit: a person who turned that warning off for a site is not asked again there |
| Tries apps one by one to learn which are approved | every app that is not approved opens a window. Limit: a page can notice that no window came |
| Undoes the wrapping of the wallet | Limit: a page can keep a private copy of the wallet object. The extension helps against changed code, not against a page made to get around it. The wallet window stays the last check |

## Webhook targets

| Attack | What stops it |
|---|---|
| Points a webhook at an internal address | https only, the name is resolved first, private, local, link-local and mapped ranges are refused, and the connection is pinned to the checked address |
| Redirects to an internal address | redirects are not followed |
| Changes DNS between check and call | the checked address is the one connected to |
| Uses Clavis to flood someone | an address must echo a challenge before it gets events |
| Replays an old event | the signature covers a timestamp and a unique id |

## Program text

| Attack | What stops it |
|---|---|
| "Ignore your instructions" inside a string, IDL or security.txt | the model gets findings as data with ids, returns a fixed schema and has no tools |
| Makes the model praise or accuse | sentences are dropped without matching evidence, or with words from the list of judging words |
| Links or markup in names | shown as text, control and direction characters removed, length capped, links only http(s) |
| A crafted file that breaks the reader | every read is bounds checked, size and time limits, a failure becomes "could not read" |

## Lock file

| Attack | What stops it |
|---|---|
| A pull request that quietly changes `clavis.lock` | the GitHub check compares with the base branch and lists every changed approval |
| Values that are not addresses or numbers | strict parsing, unknown fields refused |
| Two entries for one app | refused |

## Holders

| Attack | What stops it |
|---|---|
| Makes up a pass, or changes the wallet or the time in one | the pass carries a keyed hash of both, compared in constant time |
| Uses a pass of somebody who removed everything | removing ends all passes of that wallet, and an older signed text is refused |
| Has a holder sign the text on another site | the text names the site it is for, and moves nothing |
| Names another wallet in the address or the body | only the pass says who asks. Reports, watched wallets and alerts of others answer like things that do not exist |
| Reads private answers from a cache on the way | every answer to a pass is marked as not to be stored |
| Votes, moves the tokens, votes again | all balances are read together at the moment of the count, twice when they do not fit into one question, and the lower one counts |
| Moves the same tokens through many wallets to give each a level | the balance is read again before long work and every few hours. Limit: between two readings a wallet can keep a level its tokens have left |
| Makes one node answer wrong to take a level away | a lower balance counts only when it was read twice, an answer from an older slot is ignored, and no answer changes nothing |
| Fills the test queue | one test at a time, higher levels first, each transaction once for each pair of versions, changes of settings are paced |
| Puts an insult, an address or the name of a team on the wall | a fixed filter that also reads look-alike letters, and names that are taken are refused |
| Hands a new app to the key of a known team, to get it on the radar | the radar says who signed. An app that was only handed over is marked, and nobody gets a message about it |
| Gives an app the name of a known one, to make its key count as known | Limit: names come from public lists, the app itself or its interface, and the app must be in use. The page shows which app it was, with its address |
| Opens streams until the server is full | five for one wallet, slow readers are cut off, and a level that falls ends them |
| Puts a formula, markup or a long text into a label | letters, numbers and a few signs, 24 characters, shown as text and only to its owner |

## Token keeper

| Attack | What stops it |
|---|---|
| Someone starts it without meaning to spend | read only unless a key is set on the host |
| Bad price on the buy | limit on the price, small purchases, simulation before sending |
| Two copies running | one lock row in the database, one action at a time |
