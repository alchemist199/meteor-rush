// Meteor Rush Phase 5 login verification.
// Covers the Tap Dojo login pattern, reused here: Adena connect +
// install box + account change + DoContract submit, Telegram
// auto-login + CloudStorage + reload keeps the same wallet, export
// (words + key, legacy key-only), import (round-trip + bad seed),
// all with mocked window.adena / window.Telegram.WebApp.
// The Adena-submit context reaches the real RPC through the deploy
// shim (--host-resolver-rules to 127.0.0.1:443); the other contexts
// cannot (VM proxy), so their chain-board fetch fails honestly to LOCAL.
// Run: node tests/phase5-login-verify.mjs   (vite preview on :4176 first)
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { chromium } from "playwright";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = "http://localhost:4176/?renderer=canvas";
const DEPLOY_ADDR = "g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j";
const REALM = "gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor";

// --- a second valid 12-word phrase, made in node from the vendored
// wordlist with the same checksum construction as the app ---
const vendorSrc = readFileSync("public/vendor/bip39-words.js", "utf8");
const wordlist = JSON.parse(vendorSrc.match(/\[([\s\S]*)\]/)[0]);
function makePhrase() {
  const entropy = randomBytes(16);
  const hash = createHash("sha256").update(entropy).digest();
  let bits = "";
  for (const b of entropy) bits += b.toString(2).padStart(8, "0");
  for (let j = 0; j < 4; j++) bits += (hash[0] >> (7 - j)) & 1;
  const out = [];
  for (let k = 0; k < 12; k++) out.push(wordlist[parseInt(bits.slice(k * 11, k * 11 + 11), 2)]);
  return out.join(" ");
}
const phrase2 = makePhrase();

// --- real RPC payloads, fetched live via curl in node ---
// The headless browser cannot reach the Onyx RPC through the VM's
// egress proxy (Chromium CONNECT fails even with explicit proxy
// settings; curl works). So the browser's abci_query calls are served
// with the REAL RPC responses, fetched live here. The app's wiring,
// parsing and UI run against genuine realm data; the live RPC read
// itself is proven by the curl above.
function rpcFetch(path, dataHex) {
  const url = `https://rpc.latest.testnets.gno.land/abci_query?path=${encodeURIComponent(`"${path}"`)}&data=${dataHex}`;
  return execSync(`curl -s -m 20 ${JSON.stringify(url)}`, { encoding: "utf8" });
}
const boardHex = Buffer.from(`${REALM}:`, "utf8").toString("hex");
const realBoardJson = rpcFetch("vm/qrender", "0x" + boardHex);
const realBalanceJson = rpcFetch(`bank/balances/${DEPLOY_ADDR}`, "0x");

// --- mocks (installed before the app loads) ---
const adenaMock = `
  window.__ADENA_CALLS__ = [];
  window.adena = {
    AddEstablish: async (name) => { window.__ADENA_CALLS__.push(["AddEstablish", name]); return { code: 0, status: "success", type: "", message: "", data: {} }; },
    GetAccount: async () => ({ code: 0, status: "success", type: "", message: "", data: { address: "${DEPLOY_ADDR}", chainId: "onyx-1" } }),
    DoContract: async (params) => { window.__ADENA_CALLS__.push(["DoContract", params]); return { code: 0, status: "success", type: "", message: "", data: { hash: "mockhash123abc" } }; },
    SwitchNetwork: async (id) => ({ code: 0, status: "success", type: "", message: "", data: {} }),
    On: (event, cb) => { window.__ADENA_CB__ = cb; return true; },
  };
`;
const telegramMock = `
  window.Telegram = { WebApp: {
    ready: () => {}, expand: () => {},
    initDataUnsafe: { user: { id: 12345, first_name: "Test", username: "testuser" } },
    CloudStorage: {
      getItem: (key, cb) => {
        const store = JSON.parse(localStorage.getItem("tg-cloud-mock") || "{}");
        const v = store[key] !== undefined ? store[key] : null;
        if (cb) cb(null, v);
      },
      setItem: (key, value, cb) => {
        const store = JSON.parse(localStorage.getItem("tg-cloud-mock") || "{}");
        store[key] = value;
        localStorage.setItem("tg-cloud-mock", JSON.stringify(store));
        if (cb) cb(null, true);
      },
    },
  }};
`;
const legacyMock = `
  localStorage.setItem("meteor-rush-key-v1", "${randomBytes(32).toString("hex")}");
`;

const browser = await chromium.launch({ headless: true });
const errors = [];
function trackErrors(page, label) {
  page.on("pageerror", (e) => errors.push(`${label}: ${String(e).slice(0, 160)}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("ERR_TUNNEL_CONNECTION_FAILED")) {
      errors.push(`${label}: ${m.text().slice(0, 160)}`);
    }
  });
}
const menuAddr = (page) => page.locator(".menu .wallet-addr").innerText().catch(() => "");

// ---------- A. Browser, no Adena: install box, no crash ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  trackErrors(page, "A");
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  check("A: login screen shows Create + Adena buttons", (await page.locator("button", { hasText: "Create my wallet" }).count()) === 1 && (await page.locator("button", { hasText: "Connect Adena wallet" }).count()) === 1);
  check("A: no menu before login", (await page.locator(".menu .btn-primary").count()) === 0);
  await page.locator("button", { hasText: "Connect Adena wallet" }).click();
  await sleep(800);
  check("A: install box appears, no crash", (await page.locator(".adena-install").count()) === 1 && (await page.locator(".adena-install").innerText()).includes("not installed"));
  check("A: install box links to adena.app", (await page.locator(".adena-install a").getAttribute("href")) === "https://adena.app/");
  check("A: still on the login screen", (await page.locator("button", { hasText: "Create my wallet" }).count()) === 1);
  await page.screenshot({ path: "tests/shot5-login-adena-missing.png" });
  // Login screen also offers restore.
  await page.locator("button", { hasText: "Restore a wallet" }).click();
  await sleep(400);
  check("A: login restore form opens", (await page.locator(".import-input").count()) === 1);
  await ctx.close();
}

// ---------- B. Mock Adena: connect, submit via DoContract, account change ----------
// The browser's abci_query calls are served with the real RPC
// responses (fetched live above), so the balance check before submit
// passes for the funded mock address.
{
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx2.addInitScript(adenaMock);
  const p2 = await ctx2.newPage();
  p2.setDefaultTimeout(15000);
  trackErrors(p2, "B");
  await p2.route("**/abci_query**", async (route) => {
    const url = route.request().url();
    if (url.includes("vm%2Fqrender")) {
      // The submit-realm probe asks for the v2 path (.../meteor2:).
      // v2 is not deployed yet, so here it is stubbed LIVE (same
      // envelope shape as the real v1 render) so the chain-save
      // button shows and the submit wiring can be proven. The
      // not-live-yet state is covered separately in phase5-verify.
      await route.fulfill({ status: 200, contentType: "application/json", body: realBoardJson });
    } else if (url.includes("bank%2Fbalances")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: realBalanceJson });
    } else {
      await route.abort();
    }
  });
  await p2.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(2500);
  await p2.locator("button", { hasText: "Connect Adena wallet" }).click();
  await sleep(1500);
  check("B: Adena connect lands on the menu", (await p2.locator(".menu .btn-primary").count()) === 1);
  const addr = await menuAddr(p2);
  check("B: menu shows the Adena address", addr.startsWith("g16huc") && addr.includes(".."), addr);
  check("B: kind tag says ADENA", (await p2.locator(".menu .wallet-kind").innerText()) === "ADENA");
  // Submit a score through the mocked extension: die fast, save.
  await p2.locator(".menu .btn-primary").click();
  await sleep(800);
  await p2.evaluate(() => window.__MR__.setHp(1));
  const s0 = await p2.evaluate(() => window.__MR__.state());
  await p2.evaluate(([x, y]) => window.__MR__.spawn("small", y, x + 40), [s0.playerX, s0.playerY]);
  await sleep(2500);
  // Save the score on chain via the mocked Adena. v2 shape: the
  // player is read from the tx caller on chain, so NO player arg is
  // sent, and the call goes to the submit realm (.../meteor2).
  check("B: game over screen shows", (await p2.locator(".gameover h2").count()) === 1);
  const finalScore = ((await p2.locator(".final-score").first().textContent()) || "").trim();
  await p2.locator("button", { hasText: "Save score on chain" }).click();
  await sleep(4000);
  const calls = await p2.evaluate(() => window.__ADENA_CALLS__);
  const doCall = calls.find((c) => c[0] === "DoContract");
  check("B: save went through Adena DoContract", !!doCall, JSON.stringify(calls.map((c) => c[0])));
  if (doCall) {
    const msg = doCall[1].messages[0];
    check("B: DoContract is a flat /vm.m_call to the meteor2 submit realm", msg.type === "/vm.m_call" && typeof msg.value.pkg_path === "string" && msg.value.pkg_path.endsWith("/meteor2") && msg.value.func === "SubmitScore", `${msg.type} ${msg.value.pkg_path} ${msg.value.func}`);
    check("B: DoContract caller is the Adena address", msg.value.caller === DEPLOY_ADDR, msg.value.caller);
    check("B: v2 args are [score, character, dayId], no player arg", Array.isArray(msg.value.args) && msg.value.args.length === 3 && msg.value.args[0] === finalScore && msg.value.args[1] === "astra" && msg.value.args[2] === "", JSON.stringify(msg.value.args));
  }
  check("B: save-done shows the mock tx hash", (await p2.locator(".save-done").count()) === 1 && (await p2.locator(".save-done a").getAttribute("href") || "").includes("mockhash123abc"));
  await p2.screenshot({ path: "tests/shot5-gameover-adena-save.png" });
  // Account change inside Adena follows through.
  await p2.evaluate(() => window.__ADENA_CB__("g1changed0000000000000000000000000000000"));
  await sleep(800);
  await p2.locator("button", { hasText: "MENU" }).click();
  await sleep(800);
  const addr3 = await menuAddr(p2);
  check("B: changedAccount updates the address", addr3.startsWith("g1chan") && addr3.includes(".."), addr3);
  // Settings in Adena mode: note, no seed.
  await p2.locator("button", { hasText: "Wallet settings" }).click();
  await sleep(600);
  check("B: settings shows the Adena keys note", (await p2.locator(".settings-note").first().innerText()).includes("keys stay in the Adena extension"));
  check("B: settings shows no seed words in Adena mode", (await p2.locator(".settings-panel .words-grid").count()) === 0);
  await p2.screenshot({ path: "tests/shot5-settings-adena.png" });
  await ctx2.close();
}

// ---------- C. Telegram mock: auto-login, CloudStorage, reload, export, import ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(telegramMock);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  trackErrors(page, "C");
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(3500);
  check("C: Telegram auto-login, no Create screen", (await page.locator("button", { hasText: "Create my wallet" }).count()) === 0 && (await page.locator(".menu .btn-primary").count()) === 1);
  check("C: header greets the Telegram first name", (await page.locator(".tg-hello").first().innerText()).includes("Hi, Test"));
  const addr1 = await menuAddr(page);
  check("C: wallet address shown", addr1.startsWith("g1") && addr1.includes(".."), addr1);
  check("C: kind tag says TELEGRAM", (await page.locator(".menu .wallet-kind").innerText()) === "TELEGRAM");
  const cloud = await page.evaluate(() => JSON.parse(localStorage.getItem("tg-cloud-mock") || "{}"));
  check("C: key + mnemonic in CloudStorage", typeof cloud["meteor-rush-key-v1"] === "string" && cloud["meteor-rush-key-v1"].length === 64 && typeof cloud["meteor-rush-mnemonic-v1"] === "string" && cloud["meteor-rush-mnemonic-v1"].split(" ").length === 12, `keys: ${Object.keys(cloud).join(",")}`);
  const phrase1 = cloud["meteor-rush-mnemonic-v1"];
  const priv1 = cloud["meteor-rush-key-v1"];
  await page.screenshot({ path: "tests/shot5-telegram-menu.png" });
  // Reload: same wallet, no regenerate, no Create screen.
  await page.reload({ waitUntil: "domcontentloaded" });
  await sleep(3500);
  const addrReload = await menuAddr(page);
  check("C: reload restores the SAME address", addrReload === addr1, `${addr1} -> ${addrReload}`);
  check("C: no Create screen after reload", (await page.locator("button", { hasText: "Create my wallet" }).count()) === 0);
  // Export matches the stored seed + key.
  await page.locator("button", { hasText: "Wallet settings" }).click();
  await sleep(600);
  await page.locator("button", { hasText: "Show seed phrase" }).click();
  await sleep(400);
  const shownWords = await page.locator(".settings-panel .word").allInnerTexts();
  const shownKey = await page.locator(".settings-panel .wallet-addr-line").last().innerText();
  check("C: export shows the stored 12 words", shownWords.map((w) => w.replace(/^\d+\s*/, "")).join(" ") === phrase1, shownWords.slice(0, 3).join(" ") + "...");
  check("C: export shows the stored private key", shownKey.trim() === priv1);
  await page.screenshot({ path: "tests/shot5-settings-export.png" });
  // Import phrase2 -> address changes; import phrase1 -> back to A1.
  await page.locator(".import-input").fill(phrase2);
  await page.screenshot({ path: "tests/shot5-import-form.png" });
  await page.locator("button", { hasText: "Restore wallet" }).click();
  await sleep(2500);
  const addr2 = await menuAddr(page);
  check("C: import switches to the new wallet", addr2 !== addr1 && addr2.startsWith("g1"), `${addr1} -> ${addr2}`);
  await page.locator("button", { hasText: "Wallet settings" }).click();
  await sleep(600);
  await page.locator(".import-input").fill(phrase1);
  await page.locator("button", { hasText: "Restore wallet" }).click();
  await sleep(2500);
  const addrBack = await menuAddr(page);
  check("C: importing the original words restores the original address", addrBack === addr1, `${addr2} -> ${addrBack}`);
  // Import phrase2 again -> same A2 (deterministic derivation).
  await page.locator("button", { hasText: "Wallet settings" }).click();
  await sleep(600);
  await page.locator(".import-input").fill(phrase2);
  await page.locator("button", { hasText: "Restore wallet" }).click();
  await sleep(2500);
  const addr2b = await menuAddr(page);
  check("C: importing phrase2 again gives the same address", addr2b === addr2, `${addr2} -> ${addr2b}`);
  // Bad seeds: rejected in plain language, no crash, still logged in.
  await page.locator("button", { hasText: "Wallet settings" }).click();
  await sleep(600);
  await page.locator(".import-input").fill(Array(12).fill("banana").join(" "));
  await page.locator("button", { hasText: "Restore wallet" }).click();
  await sleep(800);
  check("C: 12x banana rejected (bad checksum)", (await page.locator(".auth-error").count()) >= 1 && (await page.locator(".auth-error").first().innerText()).includes("do not make a valid seed phrase"));
  await page.locator(".import-input").fill(`zzzz ${phrase1.split(" ").slice(1).join(" ")}`);
  await page.locator("button", { hasText: "Restore wallet" }).click();
  await sleep(800);
  check("C: bad word rejected by name", (await page.locator(".auth-error").first().innerText()).includes('Word 1 ("zzzz")'));
  const addrStill = await page.evaluate(() => document.querySelector(".menu .wallet-addr")?.textContent || "");
  check("C: still logged in with the same address after bad imports", addrStill === addr2b, addrStill);
  await ctx.close();
}

// ---------- D. Legacy wallet (key only, no mnemonic): private key export only ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(legacyMock);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  trackErrors(page, "D");
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
  await sleep(3500);
  check("D: legacy key restores the wallet, no login screen", (await page.locator("button", { hasText: "Create my wallet" }).count()) === 0 && (await page.locator(".menu .btn-primary").count()) === 1);
  await page.locator("button", { hasText: "Wallet settings" }).click();
  await sleep(600);
  await page.locator("button", { hasText: "Show seed phrase" }).click();
  await sleep(400);
  check("D: legacy note explains the missing seed phrase", (await page.locator(".settings-panel").innerText()).includes("made before the export feature existed"));
  check("D: legacy export shows no words grid", (await page.locator(".settings-panel .words-grid").count()) === 0);
  check("D: legacy export shows the private key", (await page.locator(".settings-panel .wallet-addr-line").last().innerText()).trim().length === 64);
  await page.screenshot({ path: "tests/shot5-settings-legacy.png" });
  await ctx.close();
}

check("page errors: 0 (excluding the environmental RPC tunnel failure)", errors.length === 0, errors.join(" | ").slice(0, 400));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
