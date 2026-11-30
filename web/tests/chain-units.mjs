// Chain board parser + anti-cheat cap pure-logic checks (no browser).
// Bundles src/game/leaderboard.ts + src/lib/gno.ts with esbuild and
// asserts on the anti-cheat cap (derived from the real game math in
// config.ts + GameScene.ts) and the chain board parser.
// Run: node tests/chain-units.mjs
import { execSync } from "node:child_process";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ", " + extra : ""}`);
};

// localStorage stub for the leaderboard module.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

execSync("npx esbuild src/game/leaderboard.ts --bundle --format=esm --outfile=/tmp/mr5-board.mjs --log-level=error", { stdio: "inherit" });
execSync("npx esbuild src/lib/gno.ts --bundle --format=esm --outfile=/tmp/mr5-gno.mjs --log-level=error", { stdio: "inherit" });

const board = await import("/tmp/mr5-board.mjs");
const gno = await import("/tmp/mr5-gno.mjs");

// ---- plausibility cap (game math: 10/s + max 150/kill + 2000/boss) ----
check("cap: 0s 0 kills is just the 100 slack", board.maxPlausibleScore(0, 0) === 100, `got ${board.maxPlausibleScore(0, 0)}`);
check("cap: 30s 10 kills = 300 + 1500 + 0 + 100", board.maxPlausibleScore(30, 10) === 1900, `got ${board.maxPlausibleScore(30, 10)}`);
check("cap: 60s 0 kills allows one boss (600 + 1850 + 100)", board.maxPlausibleScore(60, 0) === 2550, `got ${board.maxPlausibleScore(60, 0)}`);
check("cap: 60s 100 kills = 600 + 15000 + 1850 + 100", board.maxPlausibleScore(60, 100) === 17550, `got ${board.maxPlausibleScore(60, 100)}`);
check("cap: 135s allows two boss kills", board.maxPlausibleScore(135, 0) === 1350 + 3700 + 100, `got ${board.maxPlausibleScore(135, 0)}`);
check("cap: 59s allows no boss kill", board.maxPlausibleScore(59, 0) === 590 + 100, `got ${board.maxPlausibleScore(59, 0)}`);

const mk = (score, timeSec, destroyed, level = 2) =>
  ({ name: "YOU", character: "astra", score, level, destroyed, timeSec, dayId: null, date: new Date().toISOString() });
check("plausible: real run 500 pts in 45s, 10 kills", board.isPlausibleEntry(mk(500, 45, 10)) === true);
check("plausible: one boss kill 2500 pts in 60s, 1 destroyed", board.isPlausibleEntry(mk(2500, 60, 1)) === true);
check("plausible: tampered 999999 in 45s, 10 kills is out", board.isPlausibleEntry(mk(999999, 45, 10)) === false);
check("plausible: 2800 pts in 60s with 1 kill is out (cap 2700)", board.isPlausibleEntry(mk(2800, 60, 1)) === false);
check("plausible: score 0 is out", board.isPlausibleEntry(mk(0, 45, 10)) === false);
check("plausible: non-integer score is out", board.isPlausibleEntry(mk(100.5, 45, 10)) === false);
check("plausible: negative time is out", board.isPlausibleEntry(mk(100, -5, 10)) === false);
check("plausible: level 0 is out", board.isPlausibleEntry(mk(100, 45, 10, 0)) === false);
check("plausible: unknown character is out", board.isPlausibleEntry({ ...mk(100, 45, 10), character: "pikachu" }) === false);

// ---- board refuses + drops tampered entries ----
store.clear();
let res = board.addScore("classic", mk(999999, 45, 10));
check("board: tampered run refused (rank -1, nothing stored)", res.rank === -1 && board.loadBoard("classic").length === 0, `rank=${res.rank} len=${board.loadBoard("classic").length}`);
res = board.addScore("classic", mk(500, 45, 10));
check("board: real run still saves after a refused one", res.rank === 0 && board.loadBoard("classic").length === 1);
store.set("meteor-rush-board-classic", JSON.stringify([mk(500, 45, 10), mk(999999, 45, 10), mk(800, 60, 20)]));
const loaded = board.loadBoard("classic");
check("board: load drops the tampered entry, keeps the real ones", loaded.length === 2 && loaded.every((e) => e.score !== 999999), `len=${loaded.length}`);

// ---- chain board parser (realm Render text) ----
const render = "Meteor Rush leaderboard\n1. g1ab12cd34ef56gh78ij90kl12mn34op56qr78st 2305 astra\n2. g1zz99yy88xx77ww66vv55uu44tt33ss22rr11qq 1500 raven\n";
const parsed = gno.parseChainBoard(render);
check("chain: parses two render rows", parsed.length === 2, `len=${parsed.length}`);
check("chain: first row score + character", parsed[0].score === 2305 && parsed[0].character === "astra", JSON.stringify(parsed[0]));
check("chain: address shortened for display", parsed[0].name === "g1ab12..78st", parsed[0].name);
check("chain: empty board parses to zero rows", gno.parseChainBoard("Meteor Rush leaderboard\nNo runs yet. Be the first.\n").length === 0);
check("chain: shortAddr keeps short strings whole", gno.shortAddr("YOU") === "YOU");

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
