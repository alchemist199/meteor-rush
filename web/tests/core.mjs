// Core game end-to-end checks.
// Runs against vite preview on port 4176 (start it first: npm run preview).
// Usage: node tests/core.mjs
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const BASE = "http://localhost:4176/?renderer=canvas";
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ", " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (page) => page.evaluate(() => window.__MR__?.state());

// Level-up mechanics can open a modal at any time (XP from bullet
// kills) and pause the game; click through any open modal(s) until playing.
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
await page.evaluate(() => { window.__RELOAD_MARKER__ = "alive"; });
await sleep(2500);
await ensureLoggedIn(page, sleep);

check("menu: PLAY button visible", await page.locator("button.btn-primary").first().isVisible());
check("menu: Astra showcase image visible", await page.locator(".astra-img").isVisible());
check("menu: character roster shows Astra + 2 locked", (await page.locator(".char-card").count()) === 3);
await page.screenshot({ path: "tests/shot-menu.png" });

await page.locator("button.btn-primary").first().click();
await sleep(500);
check("play: HUD visible after start", await page.locator(".hud").isVisible());
let s = await state(page);
check("play: run state is playing", s?.state === "playing", JSON.stringify(s));

await sleep(3000);
s = await state(page);
check("shooting: bullets exist without input", (s?.bullets ?? 0) > 0, `bullets=${s?.bullets}`);
check("spawning: meteors arrive from the right", (s?.meteors ?? 0) > 0, `meteors=${s?.meteors}`);
check("score: no points before the first kill", (s?.destroyed ?? 0) > 0 || (s?.score ?? 0) === 0, `score=${s?.score} destroyed=${s?.destroyed}`);

// Movement: up then down.
const y0 = (await state(page)).playerY;
await page.keyboard.down("ArrowUp");
await sleep(450);
await page.keyboard.up("ArrowUp");
const yUp = (await state(page)).playerY;
check("movement: ArrowUp moves Astra up", yUp < y0 - 20, `y ${y0} -> ${yUp}`);
await page.keyboard.down("ArrowDown");
await sleep(450);
await page.keyboard.up("ArrowDown");
const yDown = (await state(page)).playerY;
check("movement: ArrowDown moves Astra down", yDown > yUp + 20, `y ${yUp} -> ${yDown}`);
s = await state(page);
check("movement: Astra stays on the left side", s.playerX < 400, `x=${s.playerX}`);

// Bounds: hold up for a long time, must not leave the arena.
await page.keyboard.down("ArrowUp");
await sleep(1500);
await page.keyboard.up("ArrowUp");
s = await state(page);
check("movement: Astra clamped inside arena top", s.playerY >= 60, `y=${s.playerY}`);

// Shooting destroys: spawn a small meteor right in the bullet line.
s = await state(page);
const destroyed0 = s.destroyed;
await page.evaluate(([y]) => window.__MR__.spawn("small", y, 520), [s.playerY]);
await sleep(1800);
s = await state(page);
check("combat: bullet destroys a meteor, score/destroyed rise", s.destroyed > destroyed0, `destroyed ${destroyed0} -> ${s.destroyed}`);

// Meteor types exist via debug spawn.
await page.evaluate(() => { window.__MR__.spawn("heavy", 200, 1100); window.__MR__.spawn("energy", 500, 1100); });
await sleep(400);
s = await state(page);
check("meteors: heavy + energy types spawn", s.meteors >= 2, `meteors=${s.meteors}`);
await page.screenshot({ path: "tests/shot-play.png" });

// Collision: meteor placed on Astra reduces HP. Spawn it ON the
// player: 40px ahead dies to auto-fire first, and a level-up modal
// pauses hit processing, so retry with modal clears until HP drops.
await clearLevelUps(page);
await page.evaluate(() => window.__MR__.setHp(100));
let hit = false;
for (let i = 0; i < 5 && !hit; i++) {
  await clearLevelUps(page);
  s = await state(page);
  await page.evaluate(([x, y]) => window.__MR__.spawn("small", y, x), [s.playerX, s.playerY]);
  s = await pollFor(page, (x) => x.hp < 100, 3000);
  hit = s.hp < 100;
}
check("collision: meteor hit reduces HP", hit, `hp=${s.hp}`);

// Game over: drop HP to 5, then take a hit.
await page.evaluate(() => window.__MR__.setHp(5));
// The collision hit above left a 1100ms invulnerability window, and a
// level-up modal can open mid-wait; retry the killer meteor until the
// run ends.
let isOver = false;
for (let i = 0; i < 5 && !isOver; i++) {
  await clearLevelUps(page);
  await page.evaluate(() => window.__MR__.setHp(5));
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
// delayed so the death explosion plays first).
await sleep(1200);
check("game over: overlay appears", isOver && (await page.locator("text=GAME OVER").isVisible()));
s = await state(page);
check("game over: run state is over", s?.state === "over", JSON.stringify(s));
check("game over: final score shown", await page.locator(".final-score").isVisible());
await page.screenshot({ path: "tests/shot-gameover.png" });

// Play Again without reload.
await page.getByRole("button", { name: "PLAY AGAIN" }).click();
await sleep(800);
const marker = await page.evaluate(() => window.__RELOAD_MARKER__);
check("restart: PLAY AGAIN restarts without reload", marker === "alive", `marker=${marker}`);
s = await state(page);
check("restart: new run is playing with full HP", s?.state === "playing" && s.hp === 100, JSON.stringify(s));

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
check("layout mobile landscape: HUD visible", await mpage.locator(".hud").isVisible());
// Touch drag moves Astra: drag from center upward.
const my0 = ms.playerY;
await mpage.touchscreen.tap(420, 200);
await mpage.mouse.move(420, 200);
await mpage.mouse.down();
await mpage.mouse.move(420, 120, { steps: 8 });
await sleep(400);
await mpage.mouse.up();
const ms2 = await mpage.evaluate(() => window.__MR__?.state());
check("touch: drag moves Astra up", ms2.playerY < my0, `y ${my0} -> ${ms2.playerY}`);
await mpage.screenshot({ path: "tests/shot-play-mobile.png" });
check("no page errors during mobile run", mErrors.length === 0, mErrors.join(" | "));
await mctx.close();

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} e2e checks passed`);
process.exit(failed ? 1 : 0);
