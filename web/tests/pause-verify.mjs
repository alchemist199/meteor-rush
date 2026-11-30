// Meteor Rush Phase 7.2 verification: pause / quit.
// Desktop: Esc pauses (overlay + frozen clock + frozen score), Esc
// again resumes. The ⏸ button in the HUD pauses on every platform.
// Resume returns to play. Quit run goes back to the menu and the
// score is lost (best + local board unchanged, no game-over save).
// Telegram portrait: the ⏸ button is visible and pauses the run.
// Run: node tests/pause-verify.mjs   (vite preview on :4176 first)
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BASE = "http://localhost:4176/?renderer=canvas";
const state = (page) => page.evaluate(() => window.__MR__?.state());
const pageErrors = [];
const browser = await chromium.launch({ headless: true });

// ---------- Part A: desktop (Esc + HUD button + quit) ----------
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});

await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page, sleep);

// Best + menu board before the run (quit must not touch either).
const bestBefore = await page.evaluate(() => localStorage.getItem("meteor-rush-best"));
const boardBefore = await page.evaluate(() => document.querySelector(".board-panel")?.innerText ?? "");

await page.locator(".menu .btn-primary").click();
await sleep(4000);
check("run started", (await state(page))?.state === "playing", (await state(page))?.state);

// Esc pauses: overlay + frozen clock + frozen score.
await page.keyboard.press("Escape");
await sleep(300);
const paused1 = await state(page);
check("esc: overlay visible", (await page.locator(".pause-panel").count()) === 1);
check("esc: scene paused", paused1?.state === "paused", paused1?.state);
await sleep(1000);
const paused2 = await state(page);
check("esc: clock frozen while paused", paused2?.timeSec === paused1?.timeSec, `${paused1?.timeSec} -> ${paused2?.timeSec}`);
check("esc: score frozen while paused", paused2?.score === paused1?.score, `${paused1?.score} -> ${paused2?.score}`);

// Esc again resumes.
await page.keyboard.press("Escape");
await sleep(300);
check("esc again: overlay gone", (await page.locator(".pause-panel").count()) === 0);
check("esc again: scene playing", (await state(page))?.state === "playing");
const t1 = (await state(page))?.timeSec;
await sleep(1000);
check("esc again: clock runs after resume", (await state(page))?.timeSec > t1, `${t1} -> ${(await state(page))?.timeSec}`);

// HUD pause button pauses, Resume button resumes.
await page.locator("button[aria-label='Pause game']").click();
await sleep(300);
check("hud button: pauses", (await state(page))?.state === "paused" && (await page.locator(".pause-panel").count()) === 1);
await page.locator(".pause-panel button", { hasText: "Resume" }).click();
await sleep(300);
check("resume button: back to playing", (await state(page))?.state === "playing" && (await page.locator(".pause-panel").count()) === 0);

// Quit: pause, Quit run, back to menu, score lost.
await page.keyboard.press("Escape");
await sleep(300);
const quitScore = (await state(page))?.score;
await page.locator(".pause-panel button", { hasText: "Quit run" }).click();
await sleep(800);
check("quit: back at the menu", (await page.locator(".menu .btn-primary").count()) >= 1);
check("quit: no game-over screen", (await page.locator(".gameover").count()) === 0);
check("quit: best unchanged", (await page.evaluate(() => localStorage.getItem("meteor-rush-best"))) === bestBefore, `best=${bestBefore}, quit score was ${quitScore}`);
const boardAfter = await page.evaluate(() => document.querySelector(".board-panel")?.innerText ?? "");
check("quit: menu board unchanged", boardAfter === boardBefore);
await ctx.close();

// ---------- Part B: Telegram portrait (pause button) ----------
const tg = await browser.newContext({ viewport: { width: 390, height: 844 } });
const tpage = await tg.newPage();
tpage.setDefaultTimeout(20000);
tpage.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
tpage.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) pageErrors.push(m.text().slice(0, 200));
});
await tpage.addInitScript(() => {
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
await tpage.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(4000);
await ensureLoggedIn(tpage, sleep);
await tpage.locator(".menu .btn-primary").click();
await sleep(4000);
check("telegram: run started", (await state(tpage))?.state === "playing", (await state(tpage))?.state);
check("telegram: pause button visible", await tpage.locator("button[aria-label='Pause game']").isVisible());
await tpage.locator("button[aria-label='Pause game']").click();
await sleep(300);
check("telegram: button pauses", (await state(tpage))?.state === "paused" && (await tpage.locator(".pause-panel").count()) === 1);
check("telegram: pause note says the score is lost", (await tpage.locator(".pause-note").innerText()).includes("score is lost"));
await tpage.locator(".pause-panel button", { hasText: "Resume" }).click();
await sleep(300);
check("telegram: resume works", (await state(tpage))?.state === "playing");
await tg.close();

await browser.close();
check("no page errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
