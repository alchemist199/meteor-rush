// Meteor Rush Phase 3 end-to-end verification.
// Runs against vite preview on port 4176 (start it first: npm run preview).
// Usage: node tests/phase3-verify.mjs
//
// Covers: character select (Raven + Zero playable, own art/stats), all three
// ultimates (trigger, effect, cooldown), procedural audio + mute toggle,
// game over + PLAY AGAIN still work, desktop 1280x720 + mobile 844x390.
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const BASE = "http://localhost:4176/?renderer=canvas&unlock=1";
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (page) => page.evaluate(() => window.__MR__?.state());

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

// ---- character select ----
check("menu: no COMING SOON anywhere", (await page.locator("body").innerText()).includes("COMING SOON") === false);
check("menu: 3 character cards", (await page.locator(".char-card").count()) === 3);
check("menu: Raven card is a button", await page.locator(".char-card", { hasText: "RAVEN" }).evaluate((el) => el.tagName === "BUTTON"));
check("menu: Zero card is a button", await page.locator(".char-card", { hasText: "ZERO" }).evaluate((el) => el.tagName === "BUTTON"));

await page.locator(".char-card", { hasText: "RAVEN" }).click();
await sleep(300);
check("select: Raven card picked", await page.locator(".char-card", { hasText: "RAVEN" }).evaluate((el) => el.getAttribute("aria-pressed") === "true"));
check("select: showcase shows Raven art", (await page.locator(".astra-img").getAttribute("src"))?.includes("raven.png") ?? false);
await page.screenshot({ path: "tests/shot3-menu.png" });

// ---- Raven run ----
await page.locator(".menu .btn-primary").click();
await sleep(1200);
let s = await state(page);
check("raven: run starts as Raven", s?.character === "raven", `character=${s?.character}`);
check("raven: max HP 90", s?.maxHp === 90, `maxHp=${s?.maxHp}`);
check("raven: damage 20 per shot", s?.damage === 20, `damage=${s?.damage}`);
check("raven: fire interval 520ms", s?.fireIntervalMs === 520, `interval=${s?.fireIntervalMs}`);
s = await pollFor(page, (x) => x && x.bullets > 0);
check("raven: firing (bullets on screen)", (s?.bullets ?? 0) > 0, `bullets=${s?.bullets}`);
check("audio: shots played sound hooks", (s?.audio.played ?? 0) > 0, `played=${s?.audio.played}`);
await page.screenshot({ path: "tests/shot3-raven.png" });

// ---- Raven ult: Meteor Breaker ----
await clearLevelUps(page);
await page.evaluate(() => window.__MR__.spawn("small", 360, 1100));
await page.evaluate(() => window.__MR__.spawn("small", 300, 1150));
await page.evaluate(() => window.__MR__.spawn("small", 420, 1200));
await sleep(200);
const beforeUlt = await state(page);
const m0 = beforeUlt?.meteors ?? 0;
const d0 = beforeUlt?.destroyed ?? 0;
await page.evaluate(() => window.__MR__.setUltCharge(100));
const sReady = await state(page);
check("ult: Raven ready at full charge", sReady?.ult.ready === true, `charge=${sReady?.ult.charge}`);
const fired = await page.evaluate(() => window.__MR__.fireUlt());
check("ult: Raven fires", fired === true);
await sleep(400);
s = await state(page);
check("ult: Raven blast smashed everything on screen", (s?.destroyed ?? 0) >= d0 + m0, `destroyed ${d0} -> ${s?.destroyed} (was ${m0} meteors)`);
check("ult: charge spent after firing (breaker kills refill a little)", (s?.ult.charge ?? 100) < 100, `charge=${s?.ult.charge}`);
check("ult: cooldown active after firing", (s?.ult.cooldownMs ?? 0) > 0, `cooldownMs=${s?.ult.cooldownMs}`);
const firedAgain = await page.evaluate(() => window.__MR__.fireUlt());
check("ult: cannot fire again during cooldown", firedAgain === false);
// Charge refills from smashing meteors (real path, not the debug hook).
await page.evaluate(() => window.__MR__.spawn("small", 360, 700));
s = await pollFor(page, (x) => x && x.ult.charge > 0, 10000);
check("ult: charge grows as meteors go down", (s?.ult.charge ?? 0) > 0, `charge=${s?.ult.charge}`);

// ---- Raven game over + PLAY AGAIN ----
// A level-up modal can block the killing meteor (onPlayerHit only runs
// while playing), so retry the kill a few times, clearing modals between.
await clearLevelUps(page);
let dead = false;
for (let i = 0; i < 4 && !dead; i++) {
  await page.evaluate(() => window.__MR__.setHp(1));
  const s0 = await state(page);
  await page.evaluate((y) => window.__MR__.spawn("small", y, window.__MR__.state().playerX + 10), s0.playerY);
  const s1 = await pollFor(page, (x) => x && x.state === "over", 3000);
  dead = s1?.state === "over";
  if (!dead) await clearLevelUps(page);
}
check("gameover: Raven run ends", dead);
// The panel arrives ~900ms after the death animation starts.
await page.locator(".gameover .panel").waitFor({ state: "visible", timeout: 5000 });
await sleep(300);
await page.screenshot({ path: "tests/shot3-gameover.png" });
await page.locator(".gameover .btn-primary").click();
await sleep(1000);
s = await state(page);
check("play again: back in a Raven run", s?.state === "playing" && s?.character === "raven" && s?.hp === 90, `state=${s?.state} char=${s?.character} hp=${s?.hp}`);

// ---- Zero run (fresh load back to the menu) ----
await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2000);
await ensureLoggedIn(page, sleep);
await page.locator(".char-card", { hasText: "ZERO" }).click();
await sleep(300);
check("select: showcase shows Zero art", (await page.locator(".astra-img").getAttribute("src"))?.includes("zero.png") ?? false);
await page.locator(".menu .btn-primary").click();
await sleep(1200);
s = await state(page);
check("zero: run starts as Zero", s?.character === "zero", `character=${s?.character}`);
check("zero: max HP 150", s?.maxHp === 150, `maxHp=${s?.maxHp}`);
check("zero: damage 42 per shot", s?.damage === 42, `damage=${s?.damage}`);
check("zero: fire interval 850ms", s?.fireIntervalMs === 850, `interval=${s?.fireIntervalMs}`);
await page.screenshot({ path: "tests/shot3-zero.png" });

// ---- Zero ult: Aegis Shield (via the HUD button, the real path) ----
await clearLevelUps(page);
await page.evaluate(() => window.__MR__.setUltCharge(100));
await sleep(300);
check("ult: Zero ready, HUD button enabled", await page.locator(".hud .ult-btn").isEnabled());
await page.locator(".hud .ult-btn").click();
await sleep(300);
s = await state(page);
check("ult: Zero Aegis active", (s?.ult.aegisMs ?? 0) > 0, `aegisMs=${s?.ult.aegisMs}`);
check("ult: Zero cooldown active", (s?.ult.cooldownMs ?? 0) > 0);
// A meteor to the face while Aegis is up costs nothing.
await page.evaluate((y) => window.__MR__.spawn("small", y, window.__MR__.state().playerX + 10), s.playerY);
await sleep(1200);
s = await state(page);
check("ult: Aegis blocked the hit (HP still 150)", s?.hp === 150, `hp=${s?.hp}`);

// ---- Astra ult: Plasma Barrage (via Space key, the real path) ----
await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2000);
await ensureLoggedIn(page, sleep);
await page.locator(".char-card", { hasText: "ASTRA" }).click();
await page.locator(".menu .btn-primary").click();
await sleep(1200);
s = await state(page);
check("astra: run starts as Astra", s?.character === "astra" && s?.maxHp === 100 && s?.damage === 12, `char=${s?.character} hp=${s?.maxHp} dmg=${s?.damage}`);
await clearLevelUps(page);
await page.evaluate(() => window.__MR__.setUltCharge(100));
await sleep(200);
await page.keyboard.press("Space");
await sleep(500);
s = await state(page);
check("ult: Astra barrage firing (Space key)", (s?.ult.barrageMs ?? 0) > 0, `barrageMs=${s?.ult.barrageMs}`);
await page.screenshot({ path: "tests/shot3-ult.png" });
s = await pollFor(page, (x) => x && x.bullets > 2, 3000);
check("ult: barrage puts extra bolts on screen", (s?.bullets ?? 0) > 2, `bullets=${s?.bullets}`);
s = await state(page);
check("ult: Astra cooldown active after barrage", (s?.ult.cooldownMs ?? 0) > 0 && (s?.ult.charge ?? 100) < 100, `cooldownMs=${s?.ult.cooldownMs} charge=${s?.ult.charge}`);

// ---- Mute toggle (HUD button, real path) ----
await clearLevelUps(page);
check("audio: sounds played during runs", (s?.audio.played ?? 0) > 0, `played=${s?.audio.played}`);
await page.locator(".hud .mute-btn").click();
await sleep(200);
s = await state(page);
const storedMuted = await page.evaluate(() => localStorage.getItem("meteor-rush-muted"));
check("audio: mute on (HUD button)", s?.audio.muted === true && storedMuted === "1", `muted=${s?.audio.muted} stored=${storedMuted}`);
check("audio: mute button reads Muted", (await page.locator(".hud .mute-btn").innerText()) === "Muted");
await page.locator(".hud .mute-btn").click();
await sleep(200);
s = await state(page);
const storedUnmuted = await page.evaluate(() => localStorage.getItem("meteor-rush-muted"));
check("audio: mute off again, saved", s?.audio.muted === false && storedUnmuted === "0", `muted=${s?.audio.muted} stored=${storedUnmuted}`);

check("desktop: 0 page errors", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));

// ---- mobile landscape (844x390) ----
const mctx = await browser.newContext({ viewport: { width: 844, height: 390 } });
const mpage = await mctx.newPage();
mpage.setDefaultTimeout(15000);
mpage.on("pageerror", (e) => pageErrors.push("mobile: " + String(e).slice(0, 200)));
await mpage.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(mpage, sleep);
const mOverflow = await mpage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check("mobile: menu fits, no horizontal overflow", mOverflow <= 0, `overflow=${mOverflow}px`);
await mpage.locator(".char-card", { hasText: "ZERO" }).click();
await mpage.screenshot({ path: "tests/shot3-mobile.png" });
await mpage.locator(".menu .btn-primary").click();
await sleep(1200);
const ms = await state(mpage);
check("mobile: Zero run starts", ms?.state === "playing" && ms?.character === "zero", `state=${ms?.state} char=${ms?.character}`);
check("mobile: ult button visible", await mpage.locator(".hud .ult-btn").isVisible());
const mOverflow2 = await mpage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check("mobile: in-game fits, no horizontal overflow", mOverflow2 <= 0, `overflow=${mOverflow2}px`);
check("mobile: 0 page errors", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
