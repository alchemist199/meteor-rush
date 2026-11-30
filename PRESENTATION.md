# Meteor Rush

A fast anime survival shooter. Meteors everywhere. Just don't get hit.

## What it is

You pilot one of three anime pilots through a meteor storm. Shooting is automatic, so the game is all about positioning: dodge the rocks, grab power-ups, beat the boss, and climb the leaderboard. One run lasts a few minutes. The hook is simple: survive longer, score higher, come back tomorrow for a fresh challenge.

## How to play

Move with Up / Down, Left / Right, W S A D, or drag. You can nudge forward a little, or pull back. Shooting is automatic. Space fires your ultimate when it is charged. Meteors break into XP shards, XP fills levels, each level offers an upgrade pick. At 60 seconds the Big Rock boss shows up, and it comes back 75 seconds after you kill it. A run ends when your ship takes one hit too many.

On a phone, in Telegram or a mobile browser, the game fills the portrait screen. You drag to move, no on-screen buttons anywhere. No black bars, no zooming.

## The pilots

- **Astra, Fast Shots.** Energy rifle, fast fire, steady damage. Her ult is a plasma barrage: a stream of piercing bolts that shreds everything up ahead. Free, your starter.
- **Raven, Big Hits.** Two pistols, slow and heavy. Her ult is one big blast that hits everything on screen for heavy damage. 50 GNOT.
- **Zero, Hard to Kill.** Big cannon, more health, slower fire. His ult is a shield that blocks everything for five seconds. 100 GNOT.

Every pilot has its own art, weapon feel, and ultimate. Pick the one that fits how you play. Raven and Zero are bought once per wallet, on chain, and stay yours.

## Daily challenge and leaderboard

Every day has one challenge, the same for everyone: survive 60 seconds, smash 40 meteors, or score 2,500 points, picked from the date. Same day, same goal, same meteor pattern. Beat it and your best score for that day is saved.

Scores live on two boards. The local board on your device always works, even offline, and it drops entries that could not have happened in a real run. The on-chain board reads live from the Gno realm below and shows an ON-CHAIN tag when the chain answers. Saving a run on chain costs a little testnet GNOT and needs a wallet. You can save mid-run from the level-up screen, or from the game-over screen.

Lose a run and you can keep going: Continue costs 10 testnet GNOT, paid on chain, and resumes the same run at the same level with full health. A big event is coming too: the EVENT 10k GNOT banner on the main page, details still to be announced.

## Login and wallet

Open the app and you are in. Inside Telegram it logs you in with your Telegram account and makes you a wallet automatically, the same wallet every time you come back. Outside Telegram you can make an in-app wallet or connect Adena. Your seed phrase and private key are yours: export them from Settings, or bring another wallet in by pasting its 12 words. Adena keys stay in the extension and are never shown here.

## Gno integration

The leaderboard realm is live on the Onyx testnet:

- Realm: `gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor2`
- Deploy tx: `z3/Xd6w6Slh6O0UEjVLUP8o1PwzRWtpUazBZn8afuC8=`
- View it: https://testnet.gnoscan.com (search the realm path above)

The realm keeps an all-time top 10 and one top 10 per daily challenge day, and only keeps each player's best score per board. The player address is read from the transaction signer on chain, never from an argument, so a signed transaction can only record a score for its own signer. The same realm records who owns Raven and Zero, and who paid for a Continue. Saving a score on chain is proven live: score 1234, tx `4pKfiABk7BhSMyTjgjw0nToQB/aYvR9+6tkAYEy6FiQ=`.

The first realm had a bug (its `SubmitScore` took the player address as an argument, and the Gno VM refuses to call it at all). The v2 realm above replaces it, and the app no longer talks to v1.

## Tech stack

Phaser 3 for the game, React plus Vite plus TypeScript for the shell, Gno for the leaderboard realm. Characters are hand drawn anime art, sound is procedural WebAudio, no audio files. Tests are Playwright end to end suites plus Gno unit tests, and every phase was verified on the final build before it was called done.

## What is next

Realm v2 is deployed and proven live, with character buys and paid Continues on chain. The Phase 7 build is live on Vercel. Next: the event details for the 10k GNOT event. After that: more pilots and weekly boards. The Telegram Mini App already fills a phone screen: portrait layout, drag to move, no black bars.
