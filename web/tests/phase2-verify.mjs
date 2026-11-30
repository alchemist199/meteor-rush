// Meteor Rush Phase 2 end-to-end verification.
// Runs against vite preview on port 4176 (start it first: npm run preview).
// Usage: node tests/phase2-verify.mjs
//
// NOTE: normal play earns XP, so a level-up modal can open at any time and
// pause the game. Every wait that needs the game running goes through
// clearLevelUps() / poll helpers below.
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const BASE = "http://localhost:4176/?renderer=canvas";
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (page) => page.evaluate(() => window.__MR__?.state());
const statsKey = (s) => JSON.stringify(s.stats) + "|" + s.weapons.join(",") + "|" + s.maxHp;

// Click through any open level-up modal(s) until the game is playing again.
async function clearLevelUps(page) {
  for (let i = 0; i < 10; i++) {
    const s = await state(page);
    if (s?.state !== "levelup") return;
    await page.locator(".levelup-card").first().click();
    await sleep(400);
  }
}

// Poll until `fn(s)` is true (clearing level-up modals on the way).
async function pollFor(page, fn, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let s = await state(page);
  while (Date.now() < deadline) {
    if (fn(s)) return s;
    await clearLevelUps(page);
    await sleep(400);
    s = await state(page);
  }
  return s;
}

const browser = await chromium.launch({ headless: true });
const pageErrors = [];

// ---- desktop run (1280x720) ----
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page.on("console", (m) => {
  // The VM egress proxy cannot tunnel to the Onyx RPC; the browser
  // logs "Failed to load resource: net::ERR_TUNNEL_CONNECTION_FAILED"
  // for every chain read. Environmental, not a page bug.
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});

await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page, sleep);

check("menu: PLAY button visible", await page.locator("button.btn-primary").first().isVisible());
await page.screenshot({ path: "tests/shot2-menu.png" });
await page.locator("button.btn-primary").first().click();
await sleep(800);
let s = await state(page);
check("play: run state is playing", s?.state === "playing", JSON.stringify(s));
check("hud: XP bar + level visible", (await page.locator(".xp-bar").count()) === 1);

// ---- shrink (Phase 5): Astra clamps at the smaller size again ----
await page.keyboard.down("ArrowUp");
await sleep(2200);
await page.keyboard.up("ArrowUp");
s = await state(page);
check("shrink: top clamp is ~106 (smaller Astra)", s.playerY >= 98 && s.playerY <= 114, `y=${s.playerY}`);
await page.screenshot({ path: "tests/shot2-play-top.png" });
await page.keyboard.down("ArrowDown");
await sleep(2200);
await page.keyboard.up("ArrowDown");
s = await state(page);
check("shrink: bottom clamp is ~664", s.playerY >= 656 && s.playerY <= 672, `y=${s.playerY}`);
await page.screenshot({ path: "tests/shot2-play-bottom.png" });

// ---- XP: destroying a meteor grants XP ----
// Spawn on the bullet line (muzzle is 22px above Astra's center) so the
// volley is guaranteed to connect, instead of relying on meteor wobble.
await clearLevelUps(page);
s = await state(page);
const xp0 = s.xp;
const level0 = s.level;
const destroyed0 = s.destroyed;
await page.evaluate(([y]) => window.__MR__.spawn("small", y - 22, 480), [s.playerY]);
s = await pollFor(page, (x) => x.destroyed > destroyed0, 6000);
check(
  "xp: destroying a meteor grants XP (or a level-up)",
  s.destroyed > destroyed0 && (s.xp > xp0 || s.level > level0),
  `xp ${xp0} -> ${s.xp}, level ${level0} -> ${s.level}, destroyed ${destroyed0} -> ${s.destroyed}`,
);
await clearLevelUps(page);
await page.screenshot({ path: "tests/shot2-play.png" });

// ---- Level-up: modal with 3 cards, picking one applies its effect ----
await page.evaluate(() => window.__MR__.grantXp(200));
await sleep(600);
s = await state(page);
check("levelup: state pauses into levelup", s?.state === "levelup", `state=${s?.state}`);
const cardCount = await page.locator(".levelup-card").count();
check("levelup: modal shows exactly 3 cards", cardCount === 3, `cards=${cardCount}`);
await page.screenshot({ path: "tests/shot2-levelup.png" });
const before = statsKey(s);
const beforeLevel = s.level;
await clearLevelUps(page);
s = await state(page);
check(
  "levelup: picking a card applies an effect + resumes play",
  s?.state === "playing" && statsKey(s) !== before,
  `level ${beforeLevel} -> ${s.level}, stats changed=${statsKey(s) !== before}`,
);

// ---- Weapon unlock: roll level-ups until a weapon card appears, take it ----
let unlockedWeapon = null;
for (let i = 0; i < 14 && !unlockedWeapon; i++) {
  await page.evaluate(() => window.__MR__.grantXp(300));
  await sleep(500);
  s = await state(page);
  if (s?.state !== "levelup") break;
  const opts = await page.evaluate(() => window.__MR__.options());
  const weaponOpt = opts.find((o) => o.startsWith("weapon-"));
  if (weaponOpt) {
    await page.locator(`.levelup-card[data-id="${weaponOpt}"]`).click();
    unlockedWeapon = weaponOpt;
  } else {
    await page.locator(".levelup-card").first().click();
  }
  await sleep(400);
}
await clearLevelUps(page);
s = await state(page);
check(
  "weapons: a weapon unlock card appears and equips",
  !!unlockedWeapon && s.weapons.includes(unlockedWeapon.replace("weapon-", "")),
  `unlocked=${unlockedWeapon}, weapons=${s.weapons.join(",")}`,
);
await sleep(2000);
await clearLevelUps(page);
s = await state(page);
check("weapons: owned weapons keep firing", (s?.bullets ?? 0) > 0, `bullets=${s?.bullets}`);

// ---- Power-ups: shield + hp pickups work ----
await page.evaluate(() => window.__MR__.setHp(50));
await page.evaluate(([x, y]) => window.__MR__.spawnPowerup("shield", x + 130, y), [s.playerX, s.playerY]);
s = await pollFor(page, (x) => x.shieldCharges >= 1, 8000);
check("powerup: shield pickup grants a charge", s.shieldCharges >= 1, `shield=${s.shieldCharges}`);
await page.evaluate(([x, y]) => window.__MR__.spawnPowerup("hp", x + 130, y), [s.playerX, s.playerY]);
s = await pollFor(page, (x) => x.hp > 50, 8000);
check("powerup: hp pickup heals", s.hp > 50, `hp=${s.hp}`);

// ---- Shield blocks a hit ----
// Re-grant a fresh charge right before the hit: a random meteor could
// have eaten the earlier one. Poll for the pickup, then hit immediately.
await page.evaluate(([x, y]) => window.__MR__.spawnPowerup("shield", x + 130, y), [s.playerX, s.playerY]);
s = await pollFor(page, (x) => x.shieldCharges >= 1, 8000);
const shieldReady = s.shieldCharges >= 1;
check("shield: fresh charge granted for the block test", shieldReady, `shield=${s.shieldCharges}`);
// Hit attempt loop: a random meteor can re-arm the 1100ms invulnerability
// window (or a level-up modal can freeze the test meteor mid-flight), so
// retry the spawn until the block is observed or attempts run out.
let blocked = false;
for (let i = 0; i < 4 && !blocked; i++) {
  await clearLevelUps(page);
  await pollFor(page, (x) => !x.invulnerable, 3000);
  s = await state(page);
  if (s.shieldCharges < 1) break; // a random hit ate the charge; test below fails honestly
  const hpBeforeShield = s.hp;
  await page.evaluate(([x, y]) => window.__MR__.spawn("small", y, x + 40), [s.playerX, s.playerY]);
  s = await pollFor(page, (x) => x.shieldCharges === 0, 2500);
  blocked = s.hp === hpBeforeShield && s.shieldCharges === 0;
}
check(
  "shield: a hit consumes the charge instead of HP",
  blocked,
  `hp/shield after attempts: hp=${s.hp}, shield=${s.shieldCharges}`,
);

// ---- Boss: spawns with health bar, phase 2 shoots, can be defeated ----
await clearLevelUps(page);
s = await state(page);
const scoreBeforeBoss = s.score;
await page.evaluate(() => window.__MR__.spawnBoss());
await sleep(2500); // boss drifts in from the right edge
await clearLevelUps(page);
s = await state(page);
check("boss: spawns with HP + phase 1", !!s.boss && s.boss.phase === 1 && s.boss.hp > 0, JSON.stringify(s.boss));
check("boss: health bar visible in HUD", (await page.locator(".boss-bar").count()) === 1);
await page.screenshot({ path: "tests/shot2-boss.png" });
// Force phase 2 and confirm it shoots enemy orbs at the player.
await page.evaluate(() => window.__MR__.setBossHp(200));
s = await pollFor(page, (x) => x.boss?.phase === 2, 5000);
check("boss: drops to phase 2 below half HP", s.boss?.phase === 2, `phase=${s.boss?.phase}`);
s = await pollFor(page, (x) => (x.enemyBullets ?? 0) > 0, 8000);
check("boss: phase 2 fires enemy orbs", (s?.enemyBullets ?? 0) > 0, `enemyBullets=${s?.enemyBullets}`);
// Defeat it: 12 HP left, auto-fire finishes the job.
await page.evaluate(() => window.__MR__.setBossHp(12));
s = await pollFor(page, (x) => x.boss === null, 8000);
check(
  "boss: can be defeated, score jumps by ~2000",
  s.boss === null && s.score >= scoreBeforeBoss + 1900,
  `boss=${JSON.stringify(s.boss)}, score ${scoreBeforeBoss} -> ${s.score}`,
);

// ---- Game over + PLAY AGAIN still work (Phase 1 regression) ----
// Attempt loop: a level-up modal can open mid-wait and let the killer
// meteor sail past (hits are ignored while the modal is open), and a
// random hit can re-arm invulnerability, so retry until the run ends.
let isOver = false;
for (let i = 0; i < 5 && !isOver; i++) {
  await clearLevelUps(page);
  await page.evaluate(() => window.__MR__.setHp(5));
  // Wait out any invulnerability window (see shield test above) so the
  // killer meteor actually lands. A random hit during the wait would kill
  // the player early (hp 5) — that still satisfies the checks below.
  await pollFor(page, (x) => !x.invulnerable || x.state === "over", 3000);
  s = await state(page);
  if (s.state === "over") {
    isOver = true;
    break;
  }
  await page.evaluate(([x, y]) => window.__MR__.spawn("small", y, x + 40), [s.playerX, s.playerY]);
  s = await pollFor(page, (x) => x.state === "over", 4000);
  isOver = s.state === "over";
}
// The React overlay renders ~900ms after the run ends (emitGameOver is
// delayed so the death explosion plays first); wait for it before
// checking its contents.
await sleep(1200);
check("game over: overlay appears", isOver && (await page.locator("text=GAME OVER").isVisible()));
s = await state(page);
check("game over: run state is over", s?.state === "over", JSON.stringify(s));
check("game over: level reached shown", (await page.locator("text=Level reached").count()) === 1);
await page.screenshot({ path: "tests/shot2-gameover.png" });
await page.evaluate(() => { window.__RELOAD_MARKER__ = "alive"; });
await page.getByRole("button", { name: "PLAY AGAIN" }).click();
await sleep(800);
const marker = await page.evaluate(() => window.__RELOAD_MARKER__);
check("restart: PLAY AGAIN restarts without reload", marker === "alive", `marker=${marker}`);
s = await state(page);
check(
  "restart: new run resets level/XP/weapons",
  s?.state === "playing" && s.hp === 100 && s.level === 1 && s.xp === 0 && s.weapons.length === 1,
  JSON.stringify({ state: s?.state, hp: s?.hp, level: s?.level, xp: s?.xp, weapons: s?.weapons }),
);

check("no page errors during desktop run", pageErrors.length === 0, pageErrors.join(" | "));
await ctx.close();

// ---- mobile landscape run (844x390) ----
const mctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
const mpage = await mctx.newPage();
mpage.setDefaultTimeout(15000);
const mErrors = [];
mpage.on("pageerror", (e) => mErrors.push(String(e).slice(0, 200)));
mpage.on("console", (m) => { if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) mErrors.push(m.text().slice(0, 200)); });
await mpage.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2000);
await ensureLoggedIn(mpage, sleep);
const overflow = await mpage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check("layout mobile landscape: no horizontal overflow", overflow === 0, `overflow=${overflow}px`);
await mpage.locator("button.btn-primary").first().click();
await sleep(2500);
const ms = await mpage.evaluate(() => window.__MR__?.state());
check("layout mobile landscape: run starts", ms?.state === "playing", JSON.stringify(ms));
check("layout mobile landscape: XP bar visible", (await mpage.locator(".xp-bar").count()) === 1);
await mpage.screenshot({ path: "tests/shot2-play-mobile.png" });
check("no page errors during mobile run", mErrors.length === 0, mErrors.join(" | "));
await mctx.close();

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} e2e checks passed`);
process.exit(failed ? 1 : 0);
