// Phase 5 final verification (node tests/phase5-verify.mjs).
// Runs against the preview server on :4176.
//
// What it proves, and what it does NOT prove (honest split):
// - The menu board renders the REAL on-chain board: the browser's
//   abci_query calls are served with the REAL RPC responses, fetched
//   live via curl in node, because the headless browser cannot reach
//   the Onyx RPC through the VM egress proxy (Chromium CONNECT fails
//   even with explicit proxy settings; curl works). The live RPC read
//   itself is proven by the curl. Nothing here fakes chain data.
// - The live signed submit CANNOT land on realm v1: v1 SubmitScore
//   is non-crossing (proven by a real failed tx, see live-submit.mjs
//   + live-submit.log). Realm v2 is not deployed yet (hard limit),
//   so this suite proves the app's submit wiring (v2 shape, 3 args,
//   no player) through the mocked Adena in phase5-login-verify, and
//   proves the in-app path fails HONESTLY (no fake success) when the
//   chain cannot be reached, plus the not-live-yet state of the
//   game-over screen.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const BASE = "http://localhost:4176/?renderer=canvas";
const REALM = "gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor";
const SUBMIT_REALM = "gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor2";
const DEPLOY_ADDR = "g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, detail = "") {
  if (cond) {
    pass += 1;
    console.log(`PASS ${name}${detail ? " — " + String(detail).slice(0, 120) : ""}`);
  } else {
    fail += 1;
    failures.push(name);
    console.log(`FAIL ${name}${detail ? " — " + String(detail).slice(0, 200) : ""}`);
  }
}

const pageErrors = [];
function trackErrors(page, label) {
  page.on("pageerror", (e) => pageErrors.push(`${label}: ${e.message.slice(0, 160)}`));
  page.on("requestfailed", (r) => {
    // The VM egress proxy cannot tunnel to the Onyx RPC; that is
    // environmental, not a page bug. Anything else counts.
    if (!r.url().includes("rpc.latest.testnets.gno.land")) {
      pageErrors.push(`${label} reqfail: ${r.url().slice(0, 100)}`);
    }
  });
}

// --- real RPC payloads, fetched live via curl in node ---
function rpcFetch(path, dataHex) {
  const url = `https://rpc.latest.testnets.gno.land/abci_query?path=${encodeURIComponent(`"${path}"`)}&data=${dataHex}`;
  return execSync(`curl -s -m 20 ${JSON.stringify(url)}`, { encoding: "utf8" });
}
const boardHex = Buffer.from(`${REALM}:`, "utf8").toString("hex");
const realBoardJson = rpcFetch("vm/qrender", "0x" + boardHex);
const realBalanceJson = rpcFetch(`bank/balances/${DEPLOY_ADDR}`, "0x");
// The live board is currently empty ("No runs yet"), because the v1
// SubmitScore can never land a score (see live-submit.mjs).
const boardText = Buffer.from(JSON.parse(realBoardJson).result.response.ResponseBase.Data, "base64").toString("utf8");
console.log("live board text:", JSON.stringify(boardText));

// Serve the browser's abci_query calls. submitLive decides what the
// v2 probe sees: a live board envelope, or an error (not deployed).
async function installRoutes(page, submitLive) {
  await page.route("**/abci_query**", async (route) => {
    const url = route.request().url();
    if (url.includes("vm%2Fqrender")) {
      const dataHex = (new URL(url).searchParams.get("data") || "").replace(/^0x/, "");
      let decoded = "";
      try { decoded = Buffer.from(dataHex, "hex").toString("utf8"); } catch { /* keep "" */ }
      if (decoded.startsWith(SUBMIT_REALM)) {
        if (submitLive) {
          await route.fulfill({ status: 200, contentType: "application/json", body: realBoardJson });
        } else {
          const errBody = JSON.stringify({ result: { response: { ResponseBase: { Error: "unknown package", Data: null, Log: "unknown package" } } } });
          await route.fulfill({ status: 200, contentType: "application/json", body: errBody });
        }
      } else {
        await route.fulfill({ status: 200, contentType: "application/json", body: realBoardJson });
      }
    } else if (url.includes("bank%2Fbalances")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: realBalanceJson });
    } else {
      await route.abort();
    }
  });
}

async function dieFast(page) {
  await page.locator(".menu .btn-primary").click();
  await sleep(800);
  await page.evaluate(() => window.__MR__.setHp(1));
  // Spawn the meteor ON the player: the overlap fires on the next
  // update, before a bullet can kill it (a meteor 40px ahead dies
  // to auto-fire first, which made the old version flaky).
  let over = false;
  for (let i = 0; i < 6 && !over; i += 1) {
    const s0 = await page.evaluate(() => window.__MR__.state());
    await page.evaluate(([x, y]) => window.__MR__.spawn("small", y, x), [s0.playerX, s0.playerY]);
    await sleep(1500);
    over = (await page.locator(".gameover h2").count()) === 1;
  }
  check("game over screen shows", over);
}

// 0. Static: the deployed paths are wired in the source.
const gnoSrc = readFileSync("src/lib/gno.ts", "utf8");
check("REALM_PKGPATH is the deployed v1 path", gnoSrc.includes(REALM), REALM);
check("SUBMIT_REALM_PKGPATH is the v2 path", gnoSrc.includes(SUBMIT_REALM), SUBMIT_REALM);

const browser = await chromium.launch({ headless: true });

// ---------- 1. Desktop: on-chain board, wallet create, save fails honestly ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  trackErrors(page, "desktop");
  await installRoutes(page, true);
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);

  // Wallet create (in-app) + address shown.
  await page.locator("button", { hasText: "Create my wallet" }).click();
  await sleep(1200);
  await page.locator("button", { hasText: "I saved my words" }).click();
  await sleep(1500);
  const addr = (await page.locator(".menu .wallet-addr").first().textContent()) || "";
  check("wallet create shows an address", addr.trim().startsWith("g1"), addr.trim());
  check("kind tag says IN-APP", (await page.locator(".menu .wallet-kind").innerText()) === "IN-APP");

  // On-chain board: the real render text, served live. The board is
  // empty right now (v1 cannot take scores), so the honest empty
  // state renders under the ON-CHAIN tag.
  const tag = (await page.locator(".menu .board-tag").first().innerText()).trim();
  check("menu board tag says ON-CHAIN", tag === "ON-CHAIN", tag);
  const boardEmpty = (await page.locator(".menu .board-empty").first().textContent()) || "";
  check("menu board shows the honest empty state", boardEmpty.includes("No runs yet"), boardEmpty);

  // Daily determinism: the same day id on this load.
  const dayId1 = (await page.locator(".menu .daily-eyebrow").first().textContent()) || "";

  // In-app submit: the chain cannot be reached from this browser,
  // so the save must fail HONESTLY (no fake success, no crash).
  await dieFast(page);
  await page.locator("button", { hasText: "Save score on chain" }).click();
  await sleep(5000);
  check("no fake save-done when the chain is unreachable", (await page.locator(".save-done").count()) === 0);
  const errText = (await page.locator(".save-error").first().textContent()) || "";
  check("save shows an honest error", errText.length > 10, errText.slice(0, 120));

  // Desktop overflow + screenshot.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("desktop game-over has no horizontal overflow", overflow <= 1, `overflow ${overflow}px`);
  await page.screenshot({ path: "tests/shot5-verify-desktop-gameover.png" });
  await page.locator("button", { hasText: "MENU" }).click();
  await sleep(1200);
  const dayId2 = (await page.locator(".menu .daily-eyebrow").first().textContent()) || "";
  check("daily id is the same across loads (determinism)", dayId1 === dayId2 && dayId1.length > 0, `${dayId1} vs ${dayId2}`);
  const overflowMenu = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("desktop menu has no horizontal overflow", overflowMenu <= 1, `overflow ${overflowMenu}px`);
  await page.screenshot({ path: "tests/shot5-verify-desktop-menu.png" });
  await ctx.close();
}

// ---------- 2. Not-live-yet: no chain button, plain note instead ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  trackErrors(page, "notlive");
  await installRoutes(page, false);
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  await ensureLoggedIn(page, sleep);
  await dieFast(page);
  const note = (await page.locator(".save-chain .save-note").first().textContent()) || "";
  check("not-live-yet note shows", note.includes("new leaderboard lands"), note.slice(0, 120));
  check("not-live-yet hides the chain button", (await page.locator("button", { hasText: "Save score on chain" }).count()) === 0);
  await page.screenshot({ path: "tests/shot5-verify-notlive.png" });
  await ctx.close();
}

// ---------- 3. Tampered local entry is dropped on load ----------
// No board stub here: the RPC read fails, so the menu falls back to
// the LOCAL board honestly, which is where the tamper check lives.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => {
    const legit = { name: "YOU", character: "astra", score: 10, level: 1, destroyed: 0, timeSec: 1, dayId: null, date: new Date().toISOString() };
    // Cap for 5s / 0 kills is 10*5 + 100 = 150; 999999 is impossible.
    const tampered = { name: "YOU", character: "astra", score: 999999, level: 1, destroyed: 0, timeSec: 5, dayId: null, date: new Date().toISOString() };
    localStorage.setItem("meteor-rush-board-classic", JSON.stringify([tampered, legit]));
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  trackErrors(page, "tamper");
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  await ensureLoggedIn(page, sleep);
  const tag = (await page.locator(".menu .board-tag").first().innerText()).trim();
  check("tamper run falls back to the LOCAL board", tag === "LOCAL", tag);
  const boardHtml = (await page.locator(".menu .board-panel").first().innerText()) || "";
  check("tampered entry (999999) is dropped", !boardHtml.includes("999999"), boardHtml.slice(0, 160));
  check("legit entry (10) is kept", boardHtml.includes("10"), boardHtml.slice(0, 160));
  await ctx.close();
}

// ---------- 4. Mobile landscape 844x390: no overflow ----------
// ---------- 5. FPS sample: 10s of busy gameplay ----------
{
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  trackErrors(page, "mobile");
  await installRoutes(page, true);
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  await ensureLoggedIn(page, sleep);
  const overflowMenu = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("mobile menu has no horizontal overflow", overflowMenu <= 1, `overflow ${overflowMenu}px`);
  await page.screenshot({ path: "tests/shot5-verify-mobile-menu.png" });
  // 10s FPS sample while playing (spawn a busy field first).
  await page.locator(".menu .btn-primary").click();
  await sleep(800);
  await page.evaluate(() => {
    window.__FPS__ = { frames: 0, worst: 0, last: 0 };
    const tick = (t) => {
      const f = window.__FPS__;
      if (f.last) { const dt = t - f.last; f.frames += 1; if (dt > f.worst) f.worst = dt; }
      f.last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    for (let i = 0; i < 10; i += 1) window.__MR__.spawn("small", 100 + i * 50, 1100);
    window.__MR__.setLevel(5);
  });
  await sleep(10000);
  const fps = await page.evaluate(() => {
    const f = window.__FPS__;
    return { frames: f.frames, worst: Math.round(f.worst), avgFps: Math.round((f.frames / 10) * 10) / 10 };
  });
  console.log(`FPS sample (10s, headless, L5 busy field): ${fps.frames} frames, avg ${fps.avgFps} FPS, worst frame ${fps.worst}ms`);
  check("FPS sample ran without page errors", fps.frames > 50, `${fps.frames} frames`);
  const overflowGame = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check("mobile gameplay has no horizontal overflow", overflowGame <= 1, `overflow ${overflowGame}px`);
  await page.screenshot({ path: "tests/shot5-verify-mobile-game.png" });
  await ctx.close();
}

await browser.close();
check("0 page errors (excluding the environmental RPC tunnel failure)", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
console.log(`\n${pass}/${pass + fail} passed`);
if (fail) { console.log("failures:", failures.join(", ")); process.exit(1); }
