// Meteor Rush Phase 5 size verification.
// Part A (node): config numbers + the bullet-reach arithmetic.
// Part B (browser): at the top and bottom clamps, a live bullet's Y
// lands inside a small meteor's hitbox spawned at the band edge, and
// the meteor actually dies to the volley. Astra + Zero in the browser
// (the two muzzle extremes); Raven is covered by the arithmetic.
// Run: node tests/phase5-size-verify.mjs   (vite preview on :4176 first)
import { execSync } from "node:child_process";
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Part A: config + reach math ----------
execSync("npx esbuild src/game/config.ts --bundle --format=esm --outfile=/tmp/mr5-cfg.mjs --log-level=error", { stdio: "inherit" });
execSync("npx esbuild src/game/characters.ts --bundle --format=esm --outfile=/tmp/mr5-chars.mjs --log-level=error", { stdio: "inherit" });
const cfg = await import("/tmp/mr5-cfg.mjs");
const chars = await import("/tmp/mr5-chars.mjs");

check("size: Astra displayHeight is 96 (was 124)", cfg.PLAYER.displayHeight === 96, `got ${cfg.PLAYER.displayHeight}`);
check("size: top clamp minY is 106 (was 128)", cfg.PLAYER.minY === 106, `got ${cfg.PLAYER.minY}`);
check("size: bottom clamp maxY is 664 (was 650)", cfg.PLAYER.maxY === 664, `got ${cfg.PLAYER.maxY}`);
check("size: hair clears the HP bar (106 - 48 = 58 >= 54)", cfg.PLAYER.minY - cfg.PLAYER.displayHeight / 2 >= 54, `top=${cfg.PLAYER.minY - cfg.PLAYER.displayHeight / 2}`);
check("size: sprite fully visible at bottom (664 + 48 = 712 <= 720)", cfg.PLAYER.maxY + cfg.PLAYER.displayHeight / 2 <= 720, `bottom=${cfg.PLAYER.maxY + cfg.PLAYER.displayHeight / 2}`);
check("size: spawn band is [72, 668] (was [90, 650])", cfg.SPAWN.minY === 72 && cfg.SPAWN.maxY === 668, `[${cfg.SPAWN.minY}, ${cfg.SPAWN.maxY}]`);
check("size: muzzleY Astra -17", chars.CHARACTERS.astra.muzzleY === -17, `got ${chars.CHARACTERS.astra.muzzleY}`);
check("size: muzzleY Raven -17", chars.CHARACTERS.raven.muzzleY === -17, `got ${chars.CHARACTERS.raven.muzzleY}`);
check("size: muzzleY Zero -12", chars.CHARACTERS.zero.muzzleY === -12, `got ${chars.CHARACTERS.zero.muzzleY}`);

const SMALL_R = cfg.METEORS.small.radius; // 24, the smallest hitbox
for (const id of ["astra", "raven", "zero"]) {
  const mz = chars.CHARACTERS[id].muzzleY;
  const topBulletY = cfg.PLAYER.minY + mz;
  const botBulletY = cfg.PLAYER.maxY + mz;
  check(`reach: ${id} top bullet Y ${topBulletY} hits band-top meteor (${cfg.SPAWN.minY})`, Math.abs(cfg.SPAWN.minY - topBulletY) <= SMALL_R, `diff=${Math.abs(cfg.SPAWN.minY - topBulletY)} <= ${SMALL_R}`);
  check(`reach: ${id} bottom bullet Y ${botBulletY} hits band-bottom meteor (${cfg.SPAWN.maxY})`, Math.abs(cfg.SPAWN.maxY - botBulletY) <= SMALL_R, `diff=${Math.abs(cfg.SPAWN.maxY - botBulletY)} <= ${SMALL_R}`);
}
// The test would have caught the old bug: old band edge 50 vs Zero's
// old top bullet (148 - 20 = 128) is 78px off, far outside radius 24.
check("reach: old band top 50 was out of reach (sanity)", Math.abs(50 - (148 - 20)) > SMALL_R, `diff=${Math.abs(50 - 128)} > ${SMALL_R}`);

// ---------- Part B: live clamps + real hits ----------
const BASE = "http://localhost:4176/?renderer=canvas&unlock=1";
// Freshest bullet = smallest x (bullets spawn at the muzzle and fly
// right; getChildren() order is creation order, so [0] is the oldest
// and may be a stale bullet from while the ship was still moving).
const freshestBulletY = (list) => {
  if (!list.length) return -1;
  let best = list[0];
  for (const b of list) if (b.x < best.x) best = b;
  return best.y;
};
const state = (page) => page.evaluate(() => window.__MR__?.state());
const bullets = (page) => page.evaluate(() => window.__MR__?.bullets?.() ?? []);
async function clearLevelUps(page) {
  for (let i = 0; i < 10; i++) {
    const s = await state(page);
    if (s?.state !== "levelup") return;
    await page.locator(".levelup-card").first().click();
    await sleep(400);
  }
}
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
const failedReqs = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page.on("requestfailed", (r) => failedReqs.push(r.url()));
page.on("console", (m) => {
  // The headless browser cannot reach the Gno RPC through the VM's
  // egress proxy (ERR_TUNNEL_CONNECTION_FAILED); the menu falls back
  // to LOCAL honestly. That environmental failure is not a page bug.
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) {
    pageErrors.push(m.text().slice(0, 200));
  }
});

for (const char of ["astra", "zero"]) {
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  await ensureLoggedIn(page, sleep);
  await page.locator(".char-card", { hasText: char.toUpperCase() }).click();
  await sleep(300);
  await page.locator(".menu .btn-primary").click();
  await sleep(800);
  let s = await state(page);
  check(`${char}: run is playing`, s?.state === "playing", JSON.stringify(s));
  await page.evaluate(() => window.__MR__.setHp(9999));

  // --- top clamp ---
  await page.keyboard.down("ArrowUp");
  await sleep(2200);
  await page.keyboard.up("ArrowUp");
  s = await state(page);
  check(`${char}: top clamp playerY ~106`, s.playerY >= 98 && s.playerY <= 114, `y=${s.playerY}`);
  await page.screenshot({ path: `tests/shot5-top-${char}.png` });
  await sleep(1200);
  const topBullets = await bullets(page);
  const topBulletY = freshestBulletY(topBullets);
  check(`${char}: live bullet Y at top clamp is ${s.playerY + chars.CHARACTERS[char].muzzleY}`, Math.abs(topBulletY - (s.playerY + chars.CHARACTERS[char].muzzleY)) <= 2, `bulletY=${topBulletY} playerY=${s.playerY}`);
  check(`${char}: top bullet Y ${topBulletY} inside band-top meteor hitbox (${cfg.SPAWN.minY} +/- ${SMALL_R})`, Math.abs(topBulletY - cfg.SPAWN.minY) <= SMALL_R, `diff=${Math.abs(topBulletY - cfg.SPAWN.minY)}`);
  const destroyedTop0 = s.destroyed;
  for (let i = 0; i < 6; i++) {
    await page.evaluate(([y, x]) => window.__MR__.spawn("small", y, x), [cfg.SPAWN.minY, 700 + i * 80]);
    await sleep(150);
  }
  s = await pollFor(page, (x) => x.destroyed > destroyedTop0, 12000);
  check(`${char}: band-top meteor actually dies to the volley`, s.destroyed > destroyedTop0, `destroyed ${destroyedTop0} -> ${s.destroyed}`);

  // --- bottom clamp ---
  await clearLevelUps(page);
  await page.keyboard.down("ArrowDown");
  await sleep(2200);
  await page.keyboard.up("ArrowDown");
  s = await state(page);
  check(`${char}: bottom clamp playerY ~664`, s.playerY >= 656 && s.playerY <= 672, `y=${s.playerY}`);
  await page.screenshot({ path: `tests/shot5-bottom-${char}.png` });
  await sleep(1200);
  const botBullets = await bullets(page);
  const botBulletY = freshestBulletY(botBullets);
  check(`${char}: live bullet Y at bottom clamp is ${s.playerY + chars.CHARACTERS[char].muzzleY}`, Math.abs(botBulletY - (s.playerY + chars.CHARACTERS[char].muzzleY)) <= 2, `bulletY=${botBulletY} playerY=${s.playerY}`);
  check(`${char}: bottom bullet Y ${botBulletY} inside band-bottom meteor hitbox (${cfg.SPAWN.maxY} +/- ${SMALL_R})`, Math.abs(botBulletY - cfg.SPAWN.maxY) <= SMALL_R, `diff=${Math.abs(botBulletY - cfg.SPAWN.maxY)}`);
  const destroyedBot0 = s.destroyed;
  for (let i = 0; i < 6; i++) {
    await page.evaluate(([y, x]) => window.__MR__.spawn("small", y, x), [cfg.SPAWN.maxY, 700 + i * 80]);
    await sleep(150);
  }
  s = await pollFor(page, (x) => x.destroyed > destroyedBot0, 12000);
  check(`${char}: band-bottom meteor actually dies to the volley`, s.destroyed > destroyedBot0, `destroyed ${destroyedBot0} -> ${s.destroyed}`);
}

check("page errors: 0 (excluding the environmental RPC tunnel failure)", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));
check("failed requests: only the Gno RPC (environmental proxy block)", failedReqs.length > 0 && failedReqs.every((u) => u.includes("rpc.latest.testnets.gno.land")), `${failedReqs.length} failed: ${failedReqs[0]?.slice(0, 80) ?? "none"}`);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
