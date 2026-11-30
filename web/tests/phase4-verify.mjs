// Meteor Rush Phase 4 end-to-end verification.
// Runs against vite preview on port 4176 (start it first: npm run preview).
// Usage: node tests/phase4-verify.mjs
//
// Covers: daily challenge (same date = same goal, different date =
// different goal, goal completion, daily best saved separately),
// local leaderboard (saves, displays, survives reload, top 5 on menu
// and game over), Phase 7 quests removal (no .quests anywhere), Gno
// wiring honesty (LOCAL tag when the browser cannot reach the RPC;
// the realm itself is live since Phase 7), ult floater + hint
// fixes, game over + PLAY AGAIN still work, desktop 1280x720 +
// mobile 844x390.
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
const daily = (page) => page.evaluate(() => window.__MR__?.daily());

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

// Kill the current run: set HP to 1, spawn a meteor on the player,
// retry a few times (a level-up modal can block the hit).
async function killRun(page) {
  let dead = false;
  for (let i = 0; i < 4 && !dead; i++) {
    await clearLevelUps(page);
    await page.evaluate(() => window.__MR__.setHp(1));
    const s0 = await state(page);
    await page.evaluate((y) => window.__MR__.spawn("small", y, window.__MR__.state().playerX + 10), s0.playerY);
    const s1 = await pollFor(page, (x) => x && x.state === "over", 3000);
    dead = s1?.state === "over";
    if (!dead) await clearLevelUps(page);
  }
  return dead;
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

// ---- menu: daily card, board, quests ----
const menuText = await page.locator("body").innerText();
check("menu: daily card present", await page.locator(".daily-card").count() === 1);
check("menu: daily id is today (METEOR-2026-11-30)", menuText.includes("METEOR-2026-11-30"));
check("menu: daily goal is Stay alive 60 seconds", menuText.includes("Stay alive 60 seconds"));
check("menu: Play daily button present", await page.locator(".daily-play").count() === 1);
check("menu: leaderboard panel present", await page.locator(".board-panel").count() === 1);
check("menu: board says LOCAL (browser cannot reach the RPC here)", menuText.includes("LOCAL"));
check("menu: board empty state", menuText.includes("No runs yet. Be the first."));
// Phase 7: the Quests section is gone from the menu entirely.
check("menu: no quests section anywhere", (await page.locator(".quests").count()) === 0);
check("menu: no quest links anywhere", (await page.locator(".quest-links").count()) === 0);
check("menu: no 'Quests' text anywhere", menuText.includes("Quests") === false);
await page.screenshot({ path: "tests/shot4-menu.png" });
// Scroll the menu overlay down so the board is in frame.
await page.locator(".overlay.menu").evaluate((el) => { el.scrollTop = el.scrollHeight; });
await sleep(300);
await page.screenshot({ path: "tests/shot4-menu-bottom.png" });
await page.locator(".overlay.menu").evaluate((el) => { el.scrollTop = 0; });

// ---- daily determinism: same date = same goal, other date = other goal ----
await page.goto(BASE + "&day=2026-11-30", { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2000);
await ensureLoggedIn(page, sleep);
await page.locator(".daily-play").click();
await sleep(1000);
let d = await daily(page);
check("daily: 2026-11-30 id + survive 60s goal", d?.dayId === "METEOR-2026-11-30" && d?.goal?.type === "survive" && d?.goal?.target === 60, JSON.stringify(d));
let s = await state(page);
check("daily: run is daily mode", s?.mode === "daily" && s?.daily?.goalLabel === "Stay alive 60 seconds", `mode=${s?.mode}`);
check("daily: HUD chip shows the goal", (await page.locator(".daily-chip").innerText()).includes("Stay alive 60 seconds"));
await page.screenshot({ path: "tests/shot4-daily.png" });

await page.goto(BASE + "&day=2026-12-01", { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2000);
await ensureLoggedIn(page, sleep);
await page.locator(".daily-play").click();
await sleep(1000);
d = await daily(page);
check("daily: 2026-12-01 is a different goal (smash 40)", d?.dayId === "METEOR-2026-12-01" && d?.goal?.type === "smash" && d?.goal?.target === 40, JSON.stringify(d));

// ---- daily goal completion: smash 40 via debug spawns in the bullet path ----
await clearLevelUps(page);
let smashed = 0;
for (let round = 0; round < 40 && smashed < 40; round++) {
  await clearLevelUps(page);
  const cur = await state(page);
  if (cur?.state !== "playing") break;
  // Spawn 3 small meteors right in front of the guns; auto-fire kills them.
  for (const dy of [-30, 0, 30]) {
    await page.evaluate((yy) => window.__MR__.spawn("small", yy, 700), cur.playerY + dy);
  }
  await sleep(1400);
  const after = await pollFor(page, (x) => x && x.destroyed > smashed, 3000);
  smashed = after?.destroyed ?? smashed;
}
s = await pollFor(page, (x) => x && x.daily?.done === true, 8000);
check("daily: goal completes (smash 40)", s?.daily?.done === true, `destroyed=${s?.destroyed} done=${s?.daily?.done}`);
check("daily: HUD chip reads Daily done!", (await page.locator(".daily-chip").innerText()).includes("Daily done!"));

// ---- daily run ends: daily best saves separately from classic ----
const deadDaily = await killRun(page);
check("daily: run ends", deadDaily);
await page.locator(".gameover .panel").waitFor({ state: "visible", timeout: 5000 });
await sleep(300);
const dailyBoard = await page.evaluate(() => JSON.parse(localStorage.getItem("meteor-rush-board-daily-METEOR-2026-12-01") ?? "[]"));
const classicBoardNow = await page.evaluate(() => JSON.parse(localStorage.getItem("meteor-rush-board-classic") ?? "[]"));
check("daily: daily board saved the run", dailyBoard.length === 1 && dailyBoard[0].score > 0, `entries=${dailyBoard.length}`);
check("daily: classic board untouched by the daily run", classicBoardNow.length === 0, `entries=${classicBoardNow.length}`);
check("gameover: daily board shown", (await page.locator(".gameover .board-title").innerText()).includes("Today's board"));
check("gameover: rank line shown", (await page.locator(".board-rank-line").innerText()).includes("#1 on the board!"));
await page.screenshot({ path: "tests/shot4-gameover.png" });

// Back to the menu: daily card shows today's best.
await page.locator(".gameover button", { hasText: "MENU" }).click();
await sleep(500);
check("menu: daily card shows your best today", (await page.locator(".daily-card").innerText()).includes("Your best today:"));

// ---- classic run: board saves, displays, survives reload ----
await page.locator(".menu .btn-primary").click();
await sleep(1200);
s = await state(page);
check("classic: run is classic mode", s?.mode === "classic" && s?.daily === null, `mode=${s?.mode}`);
const deadClassic = await killRun(page);
check("classic: run ends", deadClassic);
await page.locator(".gameover .panel").waitFor({ state: "visible", timeout: 5000 });
await sleep(300);
const classicBoard = await page.evaluate(() => JSON.parse(localStorage.getItem("meteor-rush-board-classic") ?? "[]"));
check("classic: classic board saved the run", classicBoard.length === 1 && classicBoard[0].score > 0 && classicBoard[0].dayId === null, `entries=${classicBoard.length}`);
check("gameover: classic board shown", (await page.locator(".gameover .board-title").innerText()).includes("Leaderboard"));
check("gameover: no quests anywhere (Phase 7)", await page.locator(".gameover .quests").count() === 0);
await page.locator(".gameover .btn-primary").click();
await sleep(1000);
s = await state(page);
check("play again: back in a classic run", s?.state === "playing" && s?.mode === "classic", `state=${s?.state} mode=${s?.mode}`);

// Reload: the board survives (localStorage).
await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page, sleep);
const menuBoard = await page.locator(".menu .board-list").innerText();
check("leaderboard: survives reload (menu shows the run)", menuBoard.includes("YOU") && /\d/.test(menuBoard), menuBoard.slice(0, 80));

// ---- hint fix + ult floater fix (visual, read by eye) ----
await page.locator(".menu .btn-primary").click();
await sleep(1200);
const hintText = await page.locator(".hint").innerText();
check("hint: plain words Up / Down, no arrow glyphs", hintText.includes("Up / Down") && !hintText.includes("↑") && !hintText.includes("↓"), hintText);
await clearLevelUps(page);
await page.evaluate(() => window.__MR__.setUltCharge(100));
await sleep(200);
await page.keyboard.press("Space");
await sleep(400);
await page.screenshot({ path: "tests/shot4-ult.png" });
s = await state(page);
check("ult: Astra barrage firing (Space key)", (s?.ult.barrageMs ?? 0) > 0, `barrageMs=${s?.ult.barrageMs}`);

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
check("mobile: daily card visible", await mpage.locator(".daily-card").isVisible());
check("mobile: no quests anywhere (Phase 7)", (await mpage.locator(".quests").count()) === 0);
await mpage.locator(".overlay.menu").evaluate((el) => { el.scrollTop = el.scrollHeight; });
await sleep(300);
await mpage.screenshot({ path: "tests/shot4-mobile.png" });
await mpage.locator(".overlay.menu").evaluate((el) => { el.scrollTop = 0; });
await mpage.locator(".daily-play").click();
await sleep(1200);
const ms = await state(mpage);
check("mobile: daily run starts", ms?.state === "playing" && ms?.mode === "daily", `state=${ms?.state} mode=${ms?.mode}`);
check("mobile: daily chip visible", await mpage.locator(".daily-chip").isVisible());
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
