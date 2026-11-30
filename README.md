# Meteor Rush

An anime survival shooter. Meteors everywhere. Just don't get hit.

Play it here: https://meteor-rush-eight.vercel.app

## What it is

You pilot one of three anime pilots through a meteor storm. Shooting is automatic, so the game is all about positioning. Dodge the rocks, grab power-ups, beat the boss, climb the leaderboard. One run lasts a few minutes. The hook is simple: survive longer, score higher, come back tomorrow for a fresh challenge.

Meteors break into XP shards. XP fills levels, and each level offers an upgrade pick. At 60 seconds the Big Rock boss shows up, and it comes back 75 seconds after you kill it. A run ends when your ship takes one hit too many.

Every day has one challenge, the same for everyone. Beat it and your best score for that day is saved.

## The pilots

- **Astra, Fast Shots.** Energy rifle, fast fire, steady damage. Her ult is a plasma barrage, a stream of piercing bolts. Free, your starter.
- **Raven, Big Hits.** Two pistols, slow and heavy. Her ult is one big blast that hits everything on screen. 50 GNOT.
- **Zero, Hard to Kill.** Big cannon, more health, slower fire. His ult is a shield that blocks everything for five seconds. 100 GNOT.

Raven and Zero are bought once per wallet, on chain, and they stay yours.

## Saving scores on chain

Scores live on two boards. The local board on your device always works, even offline. The on-chain board reads live from the Gno realm below. Saving a run on chain costs a little testnet GNOT and needs a wallet. You can save mid-run from the level-up screen, or from the game-over screen.

Lose a run and you can keep going. Continue costs 10 testnet GNOT, paid on chain, and resumes the same run at the same level with full health.

The realm is live on the Onyx testnet:

- Realm: `gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor2`
- Deploy tx: `z3/Xd6w6Slh6O0UEjVLUP8o1PwzRWtpUazBZn8afuC8=`

The realm keeps an all-time top 10 and one top 10 per daily challenge day, and only keeps each player's best score per board. The player address is read from the transaction signer on chain, never from an argument, so a signed transaction can only record a score for its own signer. The same realm records who owns Raven and Zero, and who paid for a Continue.

## How to play

Move with Up, Down, Left, Right, W S A D, or drag. Shooting is automatic. Space fires your ultimate when it is charged. On a phone the game fills the portrait screen, and you drag to move.

Inside Telegram it logs you in with your Telegram account and makes you a wallet automatically, the same wallet every time you come back. Outside Telegram you can make an in-app wallet or connect Adena. Your seed phrase and private key are yours: export them from Settings, or bring another wallet in by pasting its 12 words.

## Run it yourself

```sh
cd web
npm install
npm run build
npm run preview
```

The game runs at http://localhost:4176. The realm code is in `realm/`, run `gno test` there to check it. The Playwright suites live in `web/tests/`, run them against a preview server.

## Stack

Phaser 3 for the game, React plus Vite plus TypeScript for the shell, Gno for the leaderboard realm. Characters are hand drawn anime art, sound is procedural WebAudio, no audio files.

Built for the Gnome Tavern Hackathon.
