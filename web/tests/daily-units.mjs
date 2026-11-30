// Daily challenge + leaderboard pure-logic checks (no browser).
// Bundles src/game/daily.ts + src/game/leaderboard.ts with esbuild and
// asserts on the pure functions: daily determinism (same day = same
// goal + same random stream, different day = different), leaderboard
// cap/order/separation. Run: node tests/daily-units.mjs
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";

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

execSync("npx esbuild src/game/daily.ts --bundle --format=esm --outfile=/tmp/mr-daily.mjs --log-level=error", { stdio: "inherit" });
execSync("npx esbuild src/game/leaderboard.ts --bundle --format=esm --outfile=/tmp/mr-board.mjs --log-level=error", { stdio: "inherit" });

const daily = await import("/tmp/mr-daily.mjs");
const board = await import("/tmp/mr-board.mjs");

// ---- daily determinism ----
const g1 = daily.dailyGoalFor("METEOR-2026-11-30");
const g2 = daily.dailyGoalFor("METEOR-2026-11-30");
check("daily: same day = same goal", g1.type === g2.type && g1.target === g2.target && g1.label === g2.label, JSON.stringify(g1));
const g3 = daily.dailyGoalFor("METEOR-2026-12-01");
check("daily: different day = different goal", g3.type !== g1.type || g3.target !== g1.target, JSON.stringify(g3));
const r1 = daily.mulberry32(daily.seedForDay("METEOR-2026-11-30"));
const r2 = daily.mulberry32(daily.seedForDay("METEOR-2026-11-30"));
const stream1 = [r1(), r1(), r1(), r1(), r1()];
const stream2 = [r2(), r2(), r2(), r2(), r2()];
check("daily: same seed = same random stream", stream1.every((v, i) => v === stream2[i]), stream1.map((v) => v.toFixed(4)).join(","));
const r3 = daily.mulberry32(daily.seedForDay("METEOR-2026-12-01"));
check("daily: different seed = different stream", r3() !== stream1[0]);
check("daily: isDayId accepts real ids", daily.isDayId("METEOR-2026-11-30") === true);
check("daily: isDayId rejects junk", daily.isDayId("yesterday") === false && daily.isDayId("METEOR-2026-13-40") === false);
check("daily: dayIdFor formats local date", /^METEOR-\d{4}-\d{2}-\d{2}$/.test(daily.dayIdFor(new Date())), daily.dayIdFor(new Date()));

// ---- leaderboard ----
store.clear();
const mk = (score, dayId = null) => board.localEntry(score, "astra", 2, 10, 45, dayId);
let res = board.addScore("classic", mk(500));
check("board: first run ranks #1", res.rank === 0 && res.board.length === 1);
res = board.addScore("classic", mk(900));
check("board: better run ranks first, order desc", res.rank === 0 && res.board[0].score === 900 && res.board[1].score === 500);
for (let i = 0; i < 12; i++) board.addScore("classic", mk(100 + i * 100));
const full = board.loadBoard("classic");
check("board: caps at 10", full.length === 10, `len=${full.length}`);
check("board: lowest dropped, top kept", full[0].score === 1200 && full[9].score === 500, `top=${full[0].score} bottom=${full[9].score}`);
const low = board.addScore("classic", mk(50));
check("board: run outside top 10 ranks -1", low.rank === -1 && board.loadBoard("classic").length === 10);
store.clear();
board.addScore("daily", mk(700, "METEOR-2026-11-30"), "METEOR-2026-11-30");
board.addScore("classic", mk(800));
check("board: daily and classic are separate", board.loadBoard("daily", "METEOR-2026-11-30").length === 1 && board.loadBoard("classic").length === 1 && board.loadBoard("daily", "METEOR-2026-12-01").length === 0);
check("board: bestDailyScore reads the day", board.bestDailyScore("METEOR-2026-11-30") === 700 && board.bestDailyScore("METEOR-2026-12-01") === 0);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
writeFileSync("/tmp/mr-units-done.txt", "ok");
