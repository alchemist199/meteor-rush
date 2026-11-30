// Meteor Rush Phase 6 portrait verification (Telegram Mini App +
// mobile browsers). A real phone viewport (390x844) with a mocked
// Telegram WebApp (expand + ready + a user + CloudStorage). Checks:
// the stage + canvas fill the portrait screen (no letterbox), the
// menu stacks and reads without zooming, drag moves the character,
// the on-screen up/down buttons work, and the portrait arena clamps
// are derived from the tall world. Screenshots read by eye.
// Run: node tests/phase6-portrait-verify.mjs   (vite preview on :4176 first)
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BASE = "http://localhost:4176/?renderer=canvas";
const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});
// Telegram WebApp mock: the app calls ready() + expand() on boot and
// auto-logs in with the Telegram user. Record the calls on window.
await page.addInitScript(() => {
  window.__TG_CALLS = [];
  const store = {};
  window.Telegram = {
    WebApp: {
      ready: () => window.__TG_CALLS.push("ready"),
      expand: () => window.__TG_CALLS.push("expand"),
      initDataUnsafe: { user: { id: 12345, first_name: "Test", username: "testuser" } },
      CloudStorage: {
        getItem: (k, cb) => cb(null, store[k] ?? null),
        setItem: (k, v, cb) => { store[k] = v; if (cb) cb(null); },
      },
      HapticFeedback: { impactOccurred: () => {} },
    },
  };
});

await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(4000);
await ensureLoggedIn(page, sleep);
const state = () => page.evaluate(() => window.__MR__?.state());

check("telegram: WebApp ready() + expand() called on boot", await page.evaluate(() => (window.__TG_CALLS || []).includes("ready") && (window.__TG_CALLS || []).includes("expand")), `calls=${JSON.stringify(await page.evaluate(() => window.__TG_CALLS))}`);

// --- menu fills the portrait screen ---
const stageBox = await page.locator(".stage").boundingBox();
const canvasBox = await page.locator(".phaser-host canvas").boundingBox();
const vp = page.viewportSize();
console.log(`viewport ${vp.width}x${vp.height}, stage ${JSON.stringify(stageBox)}, canvas ${JSON.stringify(canvasBox)}`);
check("portrait: stage fills the viewport (full-bleed)", !!stageBox && Math.abs(stageBox.width - vp.width) <= 2 && Math.abs(stageBox.height - vp.height) <= 2, `stage ${stageBox?.width}x${stageBox?.height} vs viewport ${vp.width}x${vp.height}`);
check("portrait: canvas fills the stage (no letterbox)", !!canvasBox && !!stageBox && canvasBox.height >= stageBox.height * 0.95 && canvasBox.width >= stageBox.width * 0.95, `canvas ${canvasBox?.width}x${canvasBox?.height}`);
check("portrait: no horizontal overflow", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `scrollWidth=${await page.evaluate(() => document.documentElement.scrollWidth)}`);
check("portrait: menu roster stacks vertically", (await page.locator(".roster").evaluate((el) => getComputedStyle(el).flexDirection)) === "column");
check("portrait: menu title fits without zooming", (await page.locator(".menu-titles h1").boundingBox())?.width <= vp.width, `title width=${(await page.locator(".menu-titles h1").boundingBox())?.width}`);
await page.screenshot({ path: "tests/shot6-portrait-menu.png" });

// --- gameplay in portrait ---
await page.locator(".menu .btn-primary").click();
await sleep(1200);
let s = await state();
check("portrait: run is playing", s?.state === "playing", JSON.stringify(s));
await page.evaluate(() => window.__MR__.setHp(9999));
const canvasBox2 = await page.locator(".phaser-host canvas").boundingBox();
check("portrait: gameplay canvas is large (>= 80% of screen height)", !!canvasBox2 && canvasBox2.height >= vp.height * 0.8, `canvas ${canvasBox2?.width}x${canvasBox2?.height}`);
const hudBox = await page.locator(".hud").boundingBox();
check("portrait: HUD fits inside the stage", !!hudBox && !!stageBox && hudBox.width <= stageBox.width + 1, `hud ${hudBox?.width}x${hudBox?.height}`);
// Drag moves the character at the new scale.
const y0 = (await state()).playerY;
await page.mouse.move(195, 300);
await page.mouse.down();
await page.mouse.move(195, 600, { steps: 12 });
await sleep(700);
await page.mouse.up();
s = await state();
check("portrait: drag moves the character down", s.playerY > y0 + 50, `${y0} -> ${s.playerY}`);
// Phase 7: the on-screen up/down buttons are GONE inside Telegram
// (drag is the only move control there). The hint says so too.
check("portrait: no up/down buttons inside Telegram", (await page.locator(".touch-nav").count()) === 0);
const hintText = await page.locator(".hint").innerText();
check("portrait: Telegram hint is drag-only (no ▲ ▼)", hintText.includes("Drag to move") && !hintText.includes("▲"), hintText);
// Portrait clamps come from the tall world (1558 high): top ~106, bottom ~1502.
await page.keyboard.down("ArrowUp");
await sleep(3000);
await page.keyboard.up("ArrowUp");
s = await state();
check("portrait: top clamp ~106 in the tall world", s.playerY >= 98 && s.playerY <= 120, `y=${s.playerY}`);
await page.keyboard.down("ArrowDown");
await sleep(4000);
await page.keyboard.up("ArrowDown");
s = await state();
check("portrait: bottom clamp ~1502 in the tall world", s.playerY >= 1450 && s.playerY <= 1520, `y=${s.playerY}`);
await page.screenshot({ path: "tests/shot6-portrait-game.png" });

// --- Phase 7.1: same portrait screen, plain mobile browser (no
// Telegram): the up/down buttons are GONE here too, drag is the only
// move control everywhere. The hint says so too.
const page2 = await ctx.newPage();
page2.setDefaultTimeout(20000);
page2.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page2.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});
await page2.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page2, sleep);
await page2.locator(".menu .btn-primary").click();
await sleep(1200);
const state2 = () => page2.evaluate(() => window.__MR__?.state());
let s2 = await state2();
check("portrait-browser: run is playing", s2?.state === "playing", JSON.stringify(s2));
await page2.evaluate(() => window.__MR__.setHp(9999));
check("portrait-browser: no up/down buttons in a plain browser either", (await page2.locator(".touch-nav").count()) === 0);
const hintText2 = await page2.locator(".hint").innerText();
check("portrait-browser: hint is drag-only (no ▲ ▼)", hintText2.includes("Drag to move") && !hintText2.includes("▲"), hintText2);
const yBeforeDrag2 = (await state2()).playerY;
await page2.mouse.move(195, 300);
await page2.mouse.down();
await page2.mouse.move(195, 600, { steps: 12 });
await sleep(700);
await page2.mouse.up();
s2 = await state2();
check("portrait-browser: drag moves the character down", s2.playerY > yBeforeDrag2 + 50, `${yBeforeDrag2} -> ${s2.playerY}`);

check("page errors: 0 (excluding the environmental RPC tunnel failure)", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 300));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
