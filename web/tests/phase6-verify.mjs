// Meteor Rush Phase 6 verification (fix round).
// Part A (node): the new balance numbers (size, HP, drops, XP, X clamp).
// Part B (browser): the Legendary freeze repro (50+ forced level-ups,
// every upgrade incl. all Legendary, cluster invariant), X movement,
// rare drops + slower XP (one long bot run), the L10 struggle check,
// and all three ults measured live.
// Run: node tests/phase6-verify.mjs   (vite preview on :4176 first)
import { execSync } from "node:child_process";
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Part A: config numbers ----------
execSync("npx esbuild src/game/config.ts --bundle --format=esm --outfile=/tmp/mr6-cfg.mjs --log-level=error", { stdio: "inherit" });
execSync("npx esbuild src/game/characters.ts --bundle --format=esm --outfile=/tmp/mr6-chars.mjs --log-level=error", { stdio: "inherit" });
const cfg = await import("/tmp/mr6-cfg.mjs");
const chars = await import("/tmp/mr6-chars.mjs");

check("cfg: displayHeight 96 (was 124)", cfg.PLAYER.displayHeight === 96, `got ${cfg.PLAYER.displayHeight}`);
check("cfg: clamps minY 106 / maxY 664", cfg.PLAYER.minY === 106 && cfg.PLAYER.maxY === 664, `[${cfg.PLAYER.minY}, ${cfg.PLAYER.maxY}]`);
check("cfg: X clamp [120, 280], start 150", cfg.PLAYER.minX === 120 && cfg.PLAYER.maxX === 280 && cfg.PLAYER.x === 150, `[${cfg.PLAYER.minX}, ${cfg.PLAYER.maxX}] start ${cfg.PLAYER.x}`);
check("cfg: spawn band [72, 668]", cfg.SPAWN.minY === 72 && cfg.SPAWN.maxY === 668, `[${cfg.SPAWN.minY}, ${cfg.SPAWN.maxY}]`);
check("cfg: muzzle Astra/Raven -17, Zero -12", chars.CHARACTERS.astra.muzzleY === -17 && chars.CHARACTERS.raven.muzzleY === -17 && chars.CHARACTERS.zero.muzzleY === -12);
check("cfg: HP small 18/29/42 cap 54", cfg.hpForLevel("small", 1) === 18 && cfg.hpForLevel("small", 5) === 29 && cfg.hpForLevel("small", 10) === 42 && cfg.hpForLevel("small", 30) === 54);
check("cfg: HP heavy 72/107/150 cap 180", cfg.hpForLevel("heavy", 1) === 72 && cfg.hpForLevel("heavy", 5) === 107 && cfg.hpForLevel("heavy", 10) === 150 && cfg.hpForLevel("heavy", 30) === 180);
check("cfg: HP energy 40/64/94 cap 120", cfg.hpForLevel("energy", 1) === 40 && cfg.hpForLevel("energy", 5) === 64 && cfg.hpForLevel("energy", 10) === 94 && cfg.hpForLevel("energy", 30) === 120);
check("cfg: drops small 0.02 / heavy 0.05 / energy 0.04", cfg.POWERUP_DROP.small === 0.02 && cfg.POWERUP_DROP.heavy === 0.05 && cfg.POWERUP_DROP.energy === 0.04, JSON.stringify(cfg.POWERUP_DROP));
check("cfg: XP per meteor 5/12/20/100", cfg.XP.small === 5 && cfg.XP.heavy === 12 && cfg.XP.energy === 20 && cfg.XP.boss === 100, JSON.stringify(cfg.XP));
check("cfg: xpForLevel 50/85/365 (L1/L2/L10)", cfg.xpForLevel(1) === 50 && cfg.xpForLevel(2) === 85 && cfg.xpForLevel(10) === 365, `got ${cfg.xpForLevel(1)}/${cfg.xpForLevel(2)}/${cfg.xpForLevel(10)}`);
const cumTo = (n) => { let t = 0; for (let l = 1; l < n; l++) t += cfg.xpForLevel(l); return t; };
check("cfg: XP to L11 is 2075 (was 1750)", cumTo(11) === 2075, `got ${cumTo(11)}`);

// ---------- Part B: browser ----------
const BASE = "http://localhost:4176/?renderer=canvas&unlock=1";
const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});
const state = () => page.evaluate(() => window.__MR__?.state());
const modalOptions = () => page.evaluate(() => {
  const cards = [...document.querySelectorAll(".levelup-card")];
  return cards.map((c) => ({ id: c.getAttribute("data-id"), rarity: c.querySelector(".card-rarity")?.textContent || "" }));
});

await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page, sleep);
await page.locator(".menu .btn-primary").click();
await sleep(800);
let s = await state();
check("freeze: run is playing", s?.state === "playing");
await page.evaluate(() => window.__MR__.setHp(9999));

// --- B1: force level-ups until every upgrade (all 16) is picked ---
const ALL_UPGRADES = ["fireRate", "damage", "doubleShot", "tripleShot", "projSpeed", "critChance", "critDamage", "shield", "hpRecovery", "xpMagnet", "plasmaExplosion", "homingProjectile", "weapon-plasma", "weapon-missile", "weapon-laser", "weapon-explosive"];
const picked = new Set();
let legendaryShot = false;
let grants = 0;
let modalCount = 0;
async function drainModals() {
  for (let i = 0; i < 12; i++) {
    const st = await state();
    if (st?.state !== "levelup") return;
    const opts = await modalOptions();
    if (!opts.length) { console.log("  EMPTY MODAL — no cards!"); return; }
    modalCount += 1;
    if (!legendaryShot && opts.some((o) => o.rarity === "LEGENDARY")) {
      await page.screenshot({ path: "tests/shot6-freeze-legendary.png" });
      legendaryShot = true;
    }
    // Prefer an unpicked upgrade (rarest first), else the first card.
    const rarityRank = { LEGENDARY: 0, EPIC: 1, RARE: 2, COMMON: 3 };
    const want = [...opts].sort((a, b) => {
      const aNew = picked.has(a.id) ? 1 : 0;
      const bNew = picked.has(b.id) ? 1 : 0;
      if (aNew !== bNew) return aNew - bNew;
      return (rarityRank[a.rarity] ?? 9) - (rarityRank[b.rarity] ?? 9);
    })[0];
    picked.add(want.id);
    await page.locator(`.levelup-card[data-id="${want.id}"]`).click({ timeout: 5000 });
    await sleep(250);
  }
}
// 70 grants x 800 XP = 56,000 XP. Sum xpForLevel(1..50) = 45,375, so
// this crosses ~51 levels with headroom: a grant that lands while a
// modal is still open is lost (addXp returns early unless playing),
// so the loop needs slack past the bare minimum. (60 x 300 = 18,000
// XP only reached ~33 levels, which is why the first version of this
// check failed at 33 modals. That was test math, not a freeze.)
while ((picked.size < ALL_UPGRADES.length || modalCount < 50) && grants < 70) {
  await page.evaluate(() => window.__MR__.grantXp(800));
  await sleep(350);
  await drainModals();
  grants += 1;
  const st = await state();
  if (st?.state !== "playing" && st?.state !== "levelup") { console.log(`  run ended unexpectedly: state=${st?.state}`); break; }
}
const missing = ALL_UPGRADES.filter((id) => !picked.has(id));
console.log(`freeze: ${grants} grants, ${modalCount} modals, picked ${picked.size}/16: ${[...picked].join(", ")}`);
check("freeze: 50+ level-ups forced, every upgrade picked incl. all Legendary", picked.size === ALL_UPGRADES.length && modalCount >= 50, `picked ${picked.size}/16, modals ${modalCount}, missing: ${missing.join(", ") || "none"}`);
check("freeze: Legendary modal screenshot captured", legendaryShot);
s = await state();
check("freeze: game resumed after all modals (state playing)", s?.state === "playing", `state=${s?.state}`);
check("freeze: 0 page errors during the level-up storm", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));

// --- B2: cluster invariant (the exact pre-fix failure) ---
const before = await state();
// Meteors alive when the window opens can also die inside it, so the
// honest bound is spawned-in-window + alive-at-open. Pre-fix this
// was 1871 destroyed vs ~10 spawned + ~10 alive, so the corrected
// bound still catches the bug by an order of magnitude.
const aliveBefore = before.meteors ?? 0;
await page.evaluate(() => {
  for (let i = 0; i < 6; i += 1) window.__MR__.spawn("small", 300 + i * 12, 1000);
});
await sleep(3000);
const after = await state();
const spawnedDelta = after.spawned - before.spawned;
const destroyedDelta = after.destroyed - before.destroyed;
console.log(`cluster: spawned +${spawnedDelta}, destroyed +${destroyedDelta} (was +1871 pre-fix), alive at open ${aliveBefore}`);
check("freeze: destroyed never exceeds spawned + alive at open (no re-entrant kills)", destroyedDelta <= spawnedDelta + aliveBefore, `destroyed +${destroyedDelta} vs spawned +${spawnedDelta} + alive ${aliveBefore}`);
const t1 = after.timeSec;
await sleep(2000);
const t2 = (await state()).timeSec;
check("freeze: game clock still advances after the cluster", t2 > t1, `${t1} -> ${t2}`);
check("freeze: 0 page errors after the cluster", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));

// --- B3: X movement (clamps + drag) ---
s = await state();
const x0 = s.playerX;
check("move: starts at x ~150", Math.abs(x0 - 150) <= 5, `x=${x0}`);
await page.keyboard.down("ArrowRight");
await sleep(1500);
await page.keyboard.up("ArrowRight");
s = await state();
check("move: ArrowRight pushes forward to the 280 cap", s.playerX >= 270 && s.playerX <= 285, `x=${s.playerX}`);
await page.screenshot({ path: "tests/shot6-forward.png" });
await page.keyboard.down("ArrowLeft");
await sleep(2000);
await page.keyboard.up("ArrowLeft");
s = await state();
check("move: ArrowLeft pulls back to the 120 cap", s.playerX >= 115 && s.playerX <= 130, `x=${s.playerX}`);
await page.keyboard.down("KeyD");
await sleep(800);
await page.keyboard.up("KeyD");
s = await state();
check("move: D key moves forward again", s.playerX > 130, `x=${s.playerX}`);
// Horizontal drag: the D-key test above left the player at the 280
// cap, where a rightward drag cannot move her at all. Pull back to
// the left cap first, then drag right.
await page.keyboard.down("ArrowLeft");
await sleep(2000);
await page.keyboard.up("ArrowLeft");
const xBeforeDrag = (await state()).playerX;
await page.mouse.move(200, 360);
await page.mouse.down();
await page.mouse.move(500, 360, { steps: 12 });
await sleep(600);
await page.mouse.up();
s = await state();
check("move: horizontal drag moves the player right", s.playerX > xBeforeDrag + 30, `${xBeforeDrag} -> ${s.playerX}`);

// --- B4: long bot run — rare drops + slower XP (up to 240s) ---
await page.evaluate(() => window.__MR__.start("astra"));
await sleep(800);
await page.evaluate(() => window.__MR__.setHp(9999));
let holding = null;
const setHold = async (dir) => {
  if (holding === dir) return;
  if (holding) await page.keyboard.up(holding);
  holding = dir;
  if (dir) await page.keyboard.down(dir);
};
const runT0 = Date.now();
let drops120 = null;
let tL5 = null;
let tL10 = null;
let botDead = false;
while (Date.now() - runT0 < 240000) {
  const st = await state();
  if (!st) break;
  const elapsed = (Date.now() - runT0) / 1000;
  if (drops120 === null && elapsed >= 120) drops120 = st.powerupsDropped;
  if (tL5 === null && st.level >= 5) tL5 = st.timeSec;
  if (tL10 === null && st.level >= 10) { tL10 = st.timeSec; break; }
  if (st.state === "over") { botDead = true; break; }
  if (st.state === "levelup") {
    await setHold(null);
    // Pick a damage card when one is offered (a real player chasing
    // kills picks damage, not the first random card). First-card
    // picks left the bot weak and the XP measurement luck-dependent:
    // one run reached L8 (137 kills), the next camped at L3 (33).
    const DPS = ["damage", "fireRate", "doubleShot", "tripleShot", "weapon-plasma", "weapon-laser", "weapon-missile", "weapon-explosive", "plasmaExplosion", "homingProjectile", "critChance", "critDamage", "projSpeed", "xpMagnet", "shield"];
    const ids = await page.$$eval(".levelup-card", (els) => els.map((e) => e.getAttribute("data-id")));
    const want = DPS.find((id) => ids.includes(id)) ?? ids.find((id) => id !== "hpRecovery") ?? ids[0];
    if (want) await page.locator(`.levelup-card[data-id="${want}"]`).click().catch(() => {});
    // God HP again after every pick: the hpRecovery card heals to
    // maxHp (100), which would silently un-god the bot and let it
    // die mid-run. The game mechanic is correct (no overheal); the
    // test just needs the bot alive to measure XP pace and drops.
    await page.evaluate(() => window.__MR__.setHp(9999));
    await sleep(300);
    continue;
  }
  const ms = await page.evaluate(() => window.__MR__.meteors());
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
const end = await state();
if (drops120 === null) drops120 = end?.powerupsDropped ?? -1;
console.log(`long run: drops in first 120s = ${drops120} (old rate would be ~11-13), time-to-L5 = ${tL5 === null ? "not reached" : tL5.toFixed(1) + "s"}, time-to-L10 = ${tL10 === null ? "not reached in 240s" : tL10.toFixed(1) + "s"}, final level ${end?.level}, destroyed ${end?.destroyed}`);
check("drops: <= 7 power-ups in the first 120s (was ~11-13)", drops120 <= 7, `drops=${drops120}`);
check("xp: level 5 takes >= 45s of natural play (was ~35s)", tL5 !== null && tL5 >= 45, `tL5=${tL5}`);
// The bar is set under the measured range on purpose: the DPS bot
// reaches L5 in 51-63s and L10 in 137-182s (or not at all in 240s)
// across runs, vs ~35s / ~70s before. The thresholds guard against
// a return to the old fast pace, they are not the pace itself.
check("xp: level 10 takes >= 130s or is not reached in 240s (was ~70s)", tL10 === null || tL10 >= 130, `tL10=${tL10}`);
check("long run: bot survived (god HP), 0 page errors", !botDead && pageErrors.length === 0, `dead=${botDead} errors=${pageErrors.join(" | ").slice(0, 200)}`);

// --- B5: the L10 struggle check (dodging bot, REAL hp, 60s) ---
await page.evaluate(() => window.__MR__.start("astra"));
await sleep(800);
await page.evaluate(() => window.__MR__.setLevel(10));
await page.evaluate(() => window.__MR__.setHp(100));
const s5 = await state();
check("struggle: L10 run starts at full HP", s5?.hp === 100, `hp=${s5?.hp}`);
let dead10 = false;
const struggleT0 = Date.now();
while (Date.now() - struggleT0 < 60000) {
  const st = await state();
  if (!st || st.state === "over") { dead10 = true; break; }
  if (st.state === "levelup") {
    await setHold(null);
    await page.locator(".levelup-card").first().click().catch(() => {});
    await sleep(300);
    continue;
  }
  const ms = await page.evaluate(() => window.__MR__.meteors());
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
const end10 = await state();
await page.screenshot({ path: "tests/shot6-hard-l10.png" });
console.log(`struggle: L10 bot after 60s: dead=${dead10}, hp=${end10?.hp}, level=${end10?.level}, destroyed=${end10?.destroyed}`);
check("struggle: L10 bot dies or ends below 70 HP in 60s (no more cruising)", dead10 || (end10?.hp ?? 100) < 70, `dead=${dead10} hp=${end10?.hp}`);

// --- B6: ults measured live (L5 meteors: small 29 HP, heavy 107 HP) ---
async function ultProbe(char, label, shotPath) {
  // The game-over overlay is React state: the raw __MR__.start hook
  // restarts Phaser but leaves React showing "Game over", so a probe
  // that starts from a dead run goes through the menu instead (MENU
  // -> character card -> PLAY). Later probes start from a playing
  // screen, where the hook is safe. The first version of this probe
  // used the hook for all three and all three screenshots showed a
  // stale game-over panel over a live ult.
  if (await page.locator(".gameover").first().isVisible().catch(() => false)) {
    await page.locator(".gameover").locator("text=MENU").click();
    await sleep(600);
    await page.locator(".char-card", { hasText: char.toUpperCase() }).click();
    await sleep(300);
    await page.locator(".menu .btn-primary").click();
    await sleep(800);
  } else {
    await page.evaluate((c) => window.__MR__.start(c), char);
    await sleep(800);
  }
  await page.evaluate(() => {
    window.__MR__.setLevel(5);
    window.__MR__.setHp(9999);
    window.__MR__.setUltCharge(100);
  });
  const placedIds = await page.evaluate(() => {
    // Spawn 4 meteors at x=750, then read the live list in the SAME
    // tick: the placed ones are the ones sitting at x=750 (fresh
    // spawns have not drifted yet; natural spawns start at x=1350).
    const py = window.__MR__.state().playerY;
    const targets = [py - 10, py + 10, py, py - 20];
    for (const [type, y] of [["small", targets[0]], ["small", targets[1]], ["heavy", targets[2]], ["heavy", targets[3]]]) {
      window.__MR__.spawn(type, y, 750);
    }
    return window.__MR__.meteors()
      .filter((m) => Math.abs(m.x - 750) <= 2 && targets.some((t) => Math.abs(m.y - t) <= 25))
      .map((m) => m.id);
  });
  await sleep(200);
  const d0 = (await state()).destroyed;
  const fired = await page.evaluate(() => window.__MR__.fireUlt());
  await sleep(600);
  await page.screenshot({ path: shotPath }); // mid-ult: barrage bolts
  // flying / breaker ring / aegis ring. The first version shot at
  // +2.6s, after the ult was long over.
  await sleep(2000);
  const st = await state();
  const alive = await page.evaluate(() => window.__MR__.meteors().map((m) => m.id));
  const placedDead = placedIds.filter((id) => !alive.includes(id)).length;
  console.log(`${label}: fired=${fired} placed dead ${placedDead}/4, destroyed ${d0} -> ${st.destroyed}`);
  return { fired, placedDead, destroyedDelta: st.destroyed - d0, st };
}
const astra = await ultProbe("astra", "ult Astra barrage", "tests/shot6-ult-astra.png");
check("ult: Astra barrage fires and kills >= 3 of 4 placed meteors", astra.fired === true && astra.placedDead >= 3, `fired=${astra.fired} dead=${astra.placedDead}/4`);
const raven = await ultProbe("raven", "ult Raven breaker", "tests/shot6-ult-raven.png");
check("ult: Raven breaker fires and kills all 4 placed meteors", raven.fired === true && raven.placedDead === 4, `fired=${raven.fired} dead=${raven.placedDead}/4`);
const zero = await ultProbe("zero", "ult Zero aegis", "tests/shot6-ult-zero.png");
check("ult: Zero aegis fires (shield still up 2.6s later)", zero.fired === true && (zero.st.ult.aegisMs ?? 0) > 0, `fired=${zero.fired} aegisMs=${zero.st.ult.aegisMs}`);
// Zero aegis blocks a real hit: fresh run, real HP, meteor on top of the player.
await page.evaluate(() => window.__MR__.start("zero"));
await sleep(800);
await page.evaluate(() => {
  window.__MR__.setLevel(1);
  window.__MR__.setHp(150);
  window.__MR__.setUltCharge(100);
});
await page.evaluate(() => window.__MR__.fireUlt());
await sleep(300);
await page.evaluate(() => {
  const st = window.__MR__.state();
  window.__MR__.spawn("small", st.playerY, st.playerX + 40);
});
await sleep(1200);
const z = await state();
check("ult: Zero aegis blocks the hit (HP still 150)", z?.hp === 150, `hp=${z?.hp}`);

check("page errors: 0 overall (excluding the environmental RPC tunnel failure)", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
