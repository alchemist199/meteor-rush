// Meteor Rush Phase 5 difficulty verification.
// Part A (node): spawn-interval + HP formulas and their numbers.
// Part B (browser): meteors spawned per 10s at L1 vs L5 vs L10,
// hits-to-kill per type at L1/L5/L10 (live maxHp + base damage),
// a L10 heavy still dies to auto-fire before reaching the ship,
// and a simple bot survives 30s of low-level play.
// Run: node tests/phase5-difficulty-verify.mjs   (vite preview on :4176 first)
import { execSync } from "node:child_process";
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Part A: formulas ----------
execSync("npx esbuild src/game/config.ts --bundle --format=esm --outfile=/tmp/mr5-cfg2.mjs --log-level=error", { stdio: "inherit" });
const cfg = await import("/tmp/mr5-cfg2.mjs");

check("spawn: L1 interval is 1150ms (unchanged)", cfg.spawnIntervalForLevel(1) === 1150, `got ${cfg.spawnIntervalForLevel(1)}`);
check("spawn: L2 interval is 978ms", cfg.spawnIntervalForLevel(2) === 978, `got ${cfg.spawnIntervalForLevel(2)}`);
check("spawn: L5 interval is 600ms", cfg.spawnIntervalForLevel(5) === 600, `got ${cfg.spawnIntervalForLevel(5)}`);
check("spawn: L10 interval is 320ms (floor)", cfg.spawnIntervalForLevel(10) === 320, `got ${cfg.spawnIntervalForLevel(10)}`);
check("spawn: floor 320ms binds at L9+", cfg.spawnIntervalForLevel(9) === 320 && cfg.spawnIntervalForLevel(20) === 320, `L9=${cfg.spawnIntervalForLevel(9)} L20=${cfg.spawnIntervalForLevel(20)}`);
check("spawn: interval strictly decreases L1->L9", [1, 2, 3, 4, 5, 6, 7, 8, 9].every((l, i, a) => i === 0 || cfg.spawnIntervalForLevel(l) < cfg.spawnIntervalForLevel(a[i - 1])));

check("speed: L1 factor 1.00 / L5 1.24 / L10 1.54 / cap 1.7", Math.abs(cfg.speedFactorForLevel(1) - 1) < 1e-9 && Math.abs(cfg.speedFactorForLevel(5) - 1.24) < 1e-9 && Math.abs(cfg.speedFactorForLevel(10) - 1.54) < 1e-9 && cfg.speedFactorForLevel(20) === 1.7, `got ${[1, 5, 10, 20].map((l) => cfg.speedFactorForLevel(l)).join("/")}`);

check("hp: small L1 18 / L5 29 / L10 42 / cap 54", cfg.hpForLevel("small", 1) === 18 && cfg.hpForLevel("small", 5) === 29 && cfg.hpForLevel("small", 10) === 42 && cfg.hpForLevel("small", 30) === 54, `got ${[1, 5, 10, 30].map((l) => cfg.hpForLevel("small", l)).join("/")}`);
check("hp: heavy L1 72 / L5 107 / L10 150 / cap 180", cfg.hpForLevel("heavy", 1) === 72 && cfg.hpForLevel("heavy", 5) === 107 && cfg.hpForLevel("heavy", 10) === 150 && cfg.hpForLevel("heavy", 30) === 180, `got ${[1, 5, 10, 30].map((l) => cfg.hpForLevel("heavy", l)).join("/")}`);
check("hp: energy L1 40 / L5 64 / L10 94 / cap 120", cfg.hpForLevel("energy", 1) === 40 && cfg.hpForLevel("energy", 5) === 64 && cfg.hpForLevel("energy", 10) === 94 && cfg.hpForLevel("energy", 30) === 120, `got ${[1, 5, 10, 30].map((l) => cfg.hpForLevel("energy", l)).join("/")}`);
const hits = (type, level, dmg = 12) => Math.ceil(cfg.hpForLevel(type, level) / dmg);
check("hits: small 2 -> 3 -> 4 (Astra base 12)", hits("small", 1) === 2 && hits("small", 5) === 3 && hits("small", 10) === 4, `${hits("small", 1)}/${hits("small", 5)}/${hits("small", 10)}`);
check("hits: heavy 6 -> 9 -> 13 (Astra base 12)", hits("heavy", 1) === 6 && hits("heavy", 5) === 9 && hits("heavy", 10) === 13, `${hits("heavy", 1)}/${hits("heavy", 5)}/${hits("heavy", 10)}`);
check("hits: energy 4 -> 6 -> 8 (Astra base 12)", hits("energy", 1) === 4 && hits("energy", 5) === 6 && hits("energy", 10) === 8, `${hits("energy", 1)}/${hits("energy", 5)}/${hits("energy", 10)}`);

// Phase 7: boss 1 is 900 HP (was 500), boss 2 1250, boss 3 1600;
// the medium (energy) meteor flies 200-300 (was 140-210).
check("boss: HP 900 / 1250 / 1600 (boss 1-3)", cfg.BOSS.hpFor(1) === 900 && cfg.BOSS.hpFor(2) === 1250 && cfg.BOSS.hpFor(3) === 1600, `${[1, 2, 3].map((n) => cfg.BOSS.hpFor(n)).join("/")}`);
check("boss: phase 2 shoots faster (1200ms)", cfg.BOSS.shotIntervalMs === 1200, `got ${cfg.BOSS.shotIntervalMs}`);
check("energy: speed 200-300 (was 140-210)", cfg.METEORS.energy.speedMin === 200 && cfg.METEORS.energy.speedMax === 300, `${cfg.METEORS.energy.speedMin}-${cfg.METEORS.energy.speedMax}`);
check("spawn: maxActive 16 (was 14)", cfg.SPAWN.maxActive === 16, `got ${cfg.SPAWN.maxActive}`);

// ---------- Part B: live ----------
const BASE = "http://localhost:4176/?renderer=canvas";
const state = (page) => page.evaluate(() => window.__MR__?.state());
const meteors = (page) => page.evaluate(() => window.__MR__?.meteors?.() ?? []);
async function clearLevelUps(page) {
  for (let i = 0; i < 10; i++) {
    const s = await state(page);
    if (s?.state !== "levelup") return;
    await page.locator(".levelup-card").first().click();
    await sleep(400);
  }
}

const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});

await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page, sleep);
await page.locator(".menu .btn-primary").click();
await sleep(800);
let s = await state(page);
check("diff: run is playing", s?.state === "playing");
await page.evaluate(() => window.__MR__.setHp(9999));

// --- spawn rate per 10s at L1 / L5 / L10 (pin the level each second;
// destroyed meteors grant XP, and without the pin the level would drift) ---
const rates = {};
for (const level of [1, 5, 10]) {
  await page.evaluate((l) => window.__MR__.setLevel(l), level);
  await clearLevelUps(page);
  await sleep(1000);
  const start = (await state(page)).spawned;
  const t0 = Date.now();
  while (Date.now() - t0 < 10000) {
    await page.evaluate((l) => window.__MR__.setLevel(l), level);
    await clearLevelUps(page);
    await sleep(1000);
  }
  const end = (await state(page)).spawned;
  rates[level] = (end - start) / 10;
  console.log(`spawn rate L${level}: ${rates[level].toFixed(2)}/s (${end - start} in 10s)`);
}
check("spawn rate: L5 clearly faster than L1 (>1.3x)", rates[5] > rates[1] * 1.3, `L1=${rates[1].toFixed(2)}/s L5=${rates[5].toFixed(2)}/s`);
check("spawn rate: L10 clearly faster than L5 (>1.3x)", rates[10] > rates[5] * 1.3, `L5=${rates[5].toFixed(2)}/s L10=${rates[10].toFixed(2)}/s`);
check("spawn rate: L1 still ~old pace (0.6-1.2/s)", rates[1] >= 0.6 && rates[1] <= 1.2, `L1=${rates[1].toFixed(2)}/s`);
await page.screenshot({ path: "tests/shot5-level10-dense.png" });

// --- hits-to-kill: live maxHp per type at each level (fresh reads, no
// kills before the read, so no upgrade can skew the damage) ---
// Spawn one meteor and return its live record, matched by the
// monotonic spawn id (not by position: a fresh meteor drifts left
// after spawning, and leftovers from earlier levels sit nearby).
// Retries if a level-up modal ate the spawn (spawn returns null
// while the game is paused on the modal).
async function spawnAndFind(page, type, y, x) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await clearLevelUps(page);
    const before = (await state(page)).spawned;
    const res = await page.evaluate(([t, yy, xx]) => window.__MR__.spawn(t, yy, xx), [type, y, x]);
    if (!res) { await sleep(400); continue; }
    await sleep(150);
    const ms = await meteors(page);
    const mine = ms.find((m) => m.id === before + 1);
    if (mine) return mine;
    await sleep(400);
  }
  return null;
}

const liveHp = {};
for (const level of [1, 5, 10]) {
  await page.evaluate((l) => window.__MR__.setLevel(l), level);
  await clearLevelUps(page);
  liveHp[level] = {};
  for (const [type, y] of [["small", 300], ["heavy", 360], ["energy", 420]]) {
    const mine = await spawnAndFind(page, type, y, 800);
    liveHp[level][type] = mine?.maxHp ?? -1;
  }
  console.log(`live maxHp L${level}: small=${liveHp[level].small} heavy=${liveHp[level].heavy} energy=${liveHp[level].energy}`);
}
for (const type of ["small", "heavy", "energy"]) {
  check(`live hp: ${type} maxHp rises L1 -> L5 -> L10`, liveHp[1][type] < liveHp[5][type] && liveHp[5][type] < liveHp[10][type], `${liveHp[1][type]} -> ${liveHp[5][type]} -> ${liveHp[10][type]}`);
  check(`live hp: ${type} matches the formula`, liveHp[1][type] === cfg.hpForLevel(type, 1) && liveHp[5][type] === cfg.hpForLevel(type, 5) && liveHp[10][type] === cfg.hpForLevel(type, 10));
}

// --- winnability: a L10 heavy still dies to auto-fire before the ship ---
// Phase 6: with the HP buff a BARE Astra (12 dmg, 1 bullet) can no
// longer solo an L10 heavy (150 HP) before it reaches the ship, it
// dies at x~247. That is the intended difficulty, not a bug: a real
// L10 player has 9 upgrades by then. The bar is a typical L10
// loadout, 4 of those 9 picks: damage x2, fireRate x1, doubleShot.
await page.evaluate(() => window.__MR__.setLevel(10));
await page.evaluate(() => { window.__MR__.giveUpgrade("damage"); window.__MR__.giveUpgrade("damage"); window.__MR__.giveUpgrade("fireRate"); window.__MR__.giveUpgrade("doubleShot"); });
await clearLevelUps(page);
const dmg = (await state(page)).damage;
const destroyed0 = (await state(page)).destroyed;
let target = await spawnAndFind(page, "heavy", 338, 1100);
const targetId = target?.id;
const targetMaxHp = target?.maxHp ?? -1;
console.log(`winnability: L10 heavy maxHp=${targetMaxHp}, Astra damage=${dmg}, expected hits=${Math.ceil(targetMaxHp / dmg)}`);
let lastSeen = target;
let hpDrops = 0;
let lastHp = target?.hp ?? 0;
const deadline = Date.now() + 15000;
while (Date.now() < deadline) {
  const ms = await meteors(page);
  const t = ms.find((m) => m.id === targetId);
  if (!t) break; // gone: destroyed (or left the screen, checked below)
  if (t.hp < lastHp) hpDrops += 1;
  lastHp = t.hp;
  lastSeen = t;
  await clearLevelUps(page);
  // Phase 7: denser spawns + a possible hpRecovery pick can un-god
  // the player mid-check, so re-apply god HP every loop.
  await page.evaluate(() => window.__MR__.setHp(9999));
  await sleep(150);
}
s = await state(page);
check("winnable: L10 heavy dies to auto-fire before reaching the ship", s.destroyed > destroyed0 && (lastSeen?.x ?? 0) > 250, `destroyed ${destroyed0} -> ${s.destroyed}, last x=${lastSeen?.x}, hp drops seen=${hpDrops}`);
await page.screenshot({ path: "tests/shot5-hpbar.png" });

// --- bot survival at low level (fresh page, real HP, natural XP) ---
const page2 = await ctx.newPage();
page2.setDefaultTimeout(15000);
page2.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page2.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});
await page2.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page2, sleep);
await page2.locator(".menu .btn-primary").click();
await sleep(800);
const s2 = await state(page2);
check("bot: run is playing", s2?.state === "playing");
let holding = null;
const setHold = async (dir) => {
  if (holding === dir) return;
  if (holding) await page2.keyboard.up(holding);
  holding = dir;
  if (dir) await page2.keyboard.down(dir);
};
const botT0 = Date.now();
let botDead = false;
while (Date.now() - botT0 < 30000) {
  const st = await state(page2);
  if (!st || st.state === "gameover") { botDead = true; break; }
  if (st.state === "levelup") {
    await setHold(null);
    await page2.locator(".levelup-card").first().click().catch(() => {});
    await sleep(300);
    continue;
  }
  const ms = await meteors(page2);
  if (ms.length) {
    const nearest = ms.reduce((a, b) => (a.x < b.x ? a : b));
    if (nearest.y > st.playerY + 15) await setHold("ArrowDown");
    else if (nearest.y < st.playerY - 15) await setHold("ArrowUp");
    else await setHold(null);
  } else {
    await setHold(null);
  }
  await sleep(200);
}
await setHold(null);
const botEnd = await state(page2);
console.log(`bot: survived 30s, hp=${botEnd?.hp}, level=${botEnd?.level}, destroyed=${botEnd?.destroyed}, score=${botEnd?.score}`);
// Alive = not dead and HP left. The state may read "levelup" if a
// level-up modal opened in the last instant (the bot killed enough
// to level up); that still means it survived the 30s.
check("bot: still alive after 30s of low-level play", !botDead && (botEnd?.hp ?? 0) > 0 && (botEnd?.state === "playing" || botEnd?.state === "levelup"), `state=${botEnd?.state} hp=${botEnd?.hp} level=${botEnd?.level}`);
await page2.screenshot({ path: "tests/shot5-bot.png" });

check("page errors: 0 (excluding the environmental RPC tunnel failure)", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
