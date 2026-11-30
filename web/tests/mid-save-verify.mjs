// Meteor Rush Phase 7.2 verification: mid-run save comes back at
// every level-up. Save once in a run, then open the next level-up
// modal: the "Save score on chain" button must be there again, with
// no stale "saved" or error text from the earlier save. In this
// sandbox the chain is unreachable, so the first save lands in the
// error state; the reset under test is the same code path for both
// the error and the done state (the onLevelUp callback resets on
// every new modal). The realm side (best score per player only) is
// covered by the realm unit test TestOnlyBestPerPlayer.
// Run: node tests/mid-save-verify.mjs   (vite preview on :4176 first)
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
await page.locator(".menu .btn-primary").click();
await sleep(3000);
check("run started", (await state(page))?.state === "playing");

// Level-up modal 1: the save button is there. grantXp(60) is one
// level only (L1 needs 50), so picking the card closes the modal
// instead of opening the next queued one at once.
await page.evaluate(() => window.__MR__.grantXp(60));
await sleep(600);
check("modal 1 opens", (await page.locator(".levelup-panel").count()) === 1);
check("modal 1: save button present", (await page.locator(".levelup-save button", { hasText: "Save score on chain" }).count()) === 1);

// Click save. The sandbox cannot reach the chain, so this lands in
// the error state (the honest "took too long" path). Poll for it.
await page.locator(".levelup-save button", { hasText: "Save score on chain" }).click();
let saveSettled = false;
for (let i = 0; i < 30; i++) {
  await sleep(1000);
  if ((await page.locator(".save-error").count()) > 0 || (await page.locator(".save-done").count()) > 0) {
    saveSettled = true;
    break;
  }
}
check("modal 1: save settles (error in sandbox, no chain)", saveSettled);

// Pick a card, then open the next level-up modal.
await page.locator(".levelup-card").first().click();
await sleep(500);
check("modal 1 closed after picking", (await page.locator(".levelup-panel").count()) === 0);
await page.evaluate(() => window.__MR__.grantXp(500));
await sleep(600);
check("modal 2 opens", (await page.locator(".levelup-panel").count()) === 1);
check("modal 2: save button is back", (await page.locator(".levelup-save button", { hasText: "Save score on chain" }).count()) === 1);
check("modal 2: no stale saved text", (await page.locator(".save-done").count()) === 0);
check("modal 2: no stale error text", (await page.locator(".save-error").count()) === 0);

await browser.close();
check("no page errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
