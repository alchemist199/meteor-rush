// Harder difficulty checks.
// Part A (node): boss HP, energy speed, spawn/speed factors, character
// prices (characters.ts + gno.ts constants), realm v2 pkgpath.
// Part B (browser): quests gone, no "Gnome Tavern Hackathon" text
// anywhere, EVENT banner + TBA modal, character prices + locked cards,
// level-up save button, game-over Continue (10 GNOT) error path,
// __MR__.resume() keeps the level, boss maxHp 900 live, energy vx.
// Run: node tests/hard-mode.mjs   (vite preview on :4176 first)
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? ", " + extra : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Part A: numbers ----------
execSync("npx esbuild src/game/config.ts --bundle --format=esm --outfile=/tmp/mr7-cfg.mjs --log-level=error", { stdio: "inherit" });
const cfg = await import("/tmp/mr7-cfg.mjs");
execSync("npx esbuild src/game/characters.ts --bundle --format=esm --outfile=/tmp/mr7-chars.mjs --log-level=error", { stdio: "inherit" });
const chars = await import("/tmp/mr7-chars.mjs");

check("boss: HP 900 / 1250 / 1600", cfg.BOSS.hpFor(1) === 900 && cfg.BOSS.hpFor(2) === 1250 && cfg.BOSS.hpFor(3) === 1600, `${[1, 2, 3].map((n) => cfg.BOSS.hpFor(n)).join("/")}`);
check("boss: first spawn 60s, respawn 75s (unchanged)", cfg.BOSS.firstAtSec === 60 && cfg.BOSS.respawnAfterSec === 75, `${cfg.BOSS.firstAtSec}s / ${cfg.BOSS.respawnAfterSec}s`);
check("energy: speed 200-300", cfg.METEORS.energy.speedMin === 200 && cfg.METEORS.energy.speedMax === 300, `${cfg.METEORS.energy.speedMin}-${cfg.METEORS.energy.speedMax}`);
check("spawn: L1 1150 / L2 978 / L5 600 / L10 320", cfg.spawnIntervalForLevel(1) === 1150 && cfg.spawnIntervalForLevel(2) === 978 && cfg.spawnIntervalForLevel(5) === 600 && cfg.spawnIntervalForLevel(10) === 320);
check("speed: L1 1.00 / L5 1.24 / L10 1.54 / cap 1.7", Math.abs(cfg.speedFactorForLevel(1) - 1) < 1e-9 && Math.abs(cfg.speedFactorForLevel(5) - 1.24) < 1e-9 && Math.abs(cfg.speedFactorForLevel(10) - 1.54) < 1e-9 && cfg.speedFactorForLevel(20) === 1.7);
check("prices: Astra 0 / Raven 50 / Zero 100 (characters.ts)", chars.CHARACTERS.astra.priceGnot === 0 && chars.CHARACTERS.raven.priceGnot === 50 && chars.CHARACTERS.zero.priceGnot === 100, `${chars.CHARACTERS.astra.priceGnot}/${chars.CHARACTERS.raven.priceGnot}/${chars.CHARACTERS.zero.priceGnot}`);

// gno.ts constants (read as text: importing the module would pull the
// whole vendored gno-js-client into node for no reason).
const gnoSrc = readFileSync("src/lib/gno.ts", "utf8");
check("prices: gno.ts CHARACTER_PRICES_UGNOT astra 0 / raven 50M / zero 100M", /CHARACTER_PRICES_UGNOT[\s\S]{0,200}?astra:\s*0/.test(gnoSrc) && /raven:\s*50_000_000/.test(gnoSrc) && /zero:\s*100_000_000/.test(gnoSrc));
check("continue: gno.ts CONTINUE_PRICE_UGNOT is 10_000_000", /CONTINUE_PRICE_UGNOT\s*=\s*10_000_000/.test(gnoSrc));
check("realm: frontend points at meteor2", gnoSrc.includes("/meteor2") && !gnoSrc.includes("/meteor\""));

// ---------- Part B: browser ----------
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

// ---- menu: quests gone, no hackathon text, event banner ----
const bodyText = await page.locator("body").innerText();
check("menu: no .quests anywhere", (await page.locator(".quests").count()) === 0);
check("menu: no 'Gnome Tavern Hackathon' text anywhere", !bodyText.includes("Gnome Tavern") && !bodyText.includes("GNOME TAVERN"));
const banner = page.locator(".event-banner");
check("menu: EVENT 10k GNOT banner visible", await banner.isVisible());
check("menu: banner says EVENT 10k GNOT", (await banner.innerText()).includes("10k GNOT"));
await banner.click();
await sleep(400);
const modal = page.locator(".event-modal");
check("menu: clicking the banner opens the TBA modal", await modal.isVisible());
check("menu: modal says TBA", (await modal.innerText()).includes("TBA"));
await page.locator(".event-modal button", { hasText: "Got it" }).click();
await sleep(400);
check("menu: modal closes", (await modal.count()) === 0);

// ---- character select: prices, locked cards ----
const roster = page.locator(".char-grid, .char-select, .roster").first();
const rosterText = await roster.innerText();
check("roster: Astra shows FREE", rosterText.includes("FREE"));
check("roster: Raven shows 50 GNOT", rosterText.includes("50 GNOT"));
check("roster: Zero shows 100 GNOT", rosterText.includes("100 GNOT"));
const ravenCard = page.locator(".char-card", { hasText: "Raven" });
const zeroCard = page.locator(".char-card", { hasText: "Zero" });
check("roster: Raven card is locked (not owned, no login wallet funds)", await ravenCard.evaluate((el) => el.classList.contains("locked")));
check("roster: Raven slot has a Buy button", (await page.locator(".char-slot", { hasText: "Raven" }).locator("button.char-buy").count()) === 1);
check("roster: Zero slot has a Buy button", (await page.locator(".char-slot", { hasText: "Zero" }).locator("button.char-buy").count()) === 1);
const selectedBefore = await page.locator(".char-card.selected").innerText();
await ravenCard.click();
await sleep(300);
const selectedAfter = await page.locator(".char-card.selected").innerText();
check("roster: clicking locked Raven does NOT pick it", selectedAfter === selectedBefore, `still ${selectedAfter.split("\n")[0]}`);

// ---- unlock hook: Raven becomes pickable ----
const page2 = await ctx.newPage();
page2.setDefaultTimeout(20000);
page2.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
await page2.goto(BASE + "&unlock=1", { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page2, sleep);
const ravenCard2 = page2.locator(".char-card", { hasText: "Raven" });
check("unlock: Raven card is NOT locked with ?unlock=1", await ravenCard2.evaluate((el) => !el.classList.contains("locked")));
await ravenCard2.click();
await sleep(300);
check("unlock: clicking Raven with ?unlock=1 picks it", (await page2.locator(".char-card.selected").innerText()).includes("RAVEN"));

// ---- play: level-up save button, boss HP, energy speed ----
await page.locator(".menu .btn-primary").click();
await sleep(1200);
let s = await state(page);
check("run: playing", s?.state === "playing", JSON.stringify(s));
await page.evaluate(() => window.__MR__.setHp(9999));
await page.evaluate(() => window.__MR__.grantXp(300));
await sleep(800);
s = await state(page);
check("run: level-up modal shows", s?.state === "levelup", s?.state);
const levelupSave = page.locator(".levelup-save button", { hasText: "Save score on chain" });
check("levelup: 'Save score on chain' button present", (await levelupSave.count()) === 1 && (await levelupSave.first().isVisible()));
// Pick the first upgrade card to close the modal.
await page.locator(".levelup-card").first().click();
await sleep(800);

// Boss spawns live with 900 max HP.
async function clearLevelUps(page) {
  for (let i = 0; i < 10; i++) {
    const s = await state(page);
    if (s?.state !== "levelup") return;
    await page.locator(".levelup-card").first().click();
    await sleep(400);
  }
}
await clearLevelUps(page);
await page.evaluate(() => window.__MR__.setHp(9999));
await page.evaluate(() => window.__MR__.spawnBoss());
await sleep(600);
s = await state(page);
check("boss: live maxHp is 900", s?.boss?.maxHp === 900, `maxHp=${s?.boss?.maxHp}`);

// Energy (medium) meteor flies 200-300 at L1. The run leveled up
// from the earlier grantXp, so pin it back to L1 first (speed factor
// at higher levels would push vx past -300 legitimately).
await clearLevelUps(page);
await page.evaluate(() => window.__MR__.setLevel(1));
await page.evaluate(() => window.__MR__.spawn("energy", 360, 1100));
await sleep(300);
const energy = (await page.evaluate(() => window.__MR__.meteors())).find((m) => m.type === "energy");
check("energy: live vx is -200..-300 at L1", energy !== undefined && energy.vx >= -300 && energy.vx <= -200, energy ? `vx=${energy.vx}` : "no energy meteor found");

// ---- game over: Continue (10 GNOT) error path, then resume hook ----
// setHp(0) alone does not end the run (death lands on a hit), so do
// what the weapons suite does: 5 HP, wait out invulnerability, spawn a meteor
// onto the ship.
let isOver = false;
for (let i = 0; i < 5 && !isOver; i++) {
  await clearLevelUps(page);
  await page.evaluate(() => window.__MR__.setHp(5));
  await sleep(1200);
  s = await state(page);
  if (s?.state === "over") { isOver = true; break; }
  await page.evaluate(([x, y]) => window.__MR__.spawn("small", y, x + 40), [s.playerX, s.playerY]);
  for (let j = 0; j < 20; j++) {
    await sleep(200);
    s = await state(page);
    if (s?.state === "over") { isOver = true; break; }
  }
}
await sleep(1200); // the game-over overlay renders ~900ms after the run ends
s = await state(page);
check("gameover: state is over", s?.state === "over", s?.state);
const continueBtn = page.locator("button", { hasText: "Continue" });
check("gameover: 'Continue · 10 GNOT' button present", (await continueBtn.count()) === 1 && (await continueBtn.first().innerText()).includes("10 GNOT"));
const levelAtLoss = s?.level ?? 1;
await continueBtn.first().click();
// The balance probe can take seconds to fail in this sandbox
// (browser cannot reach the RPC), so poll for the error instead of
// a fixed sleep.
let overText = "";
for (let i = 0; i < 30; i++) {
  await sleep(500);
  overText = await page.locator(".gameover").innerText().catch(() => "");
  if (overText.includes("Not enough GNOT") || overText.includes("took too long to answer")) break;
}
s = await state(page);
// In this sandbox the browser cannot reach the Gno RPC, so the
// balance probe throws and the honest error is the timeout one;
// on a real device (RPC reachable) a 0-GNOT wallet gets the
// "Not enough GNOT" wording instead. Either way: an error shows,
// nothing is charged, the run does not resume.
check("gameover: 0-GNOT wallet gets an error (not-enough-GNOT or RPC timeout)", overText.includes("Not enough GNOT") || overText.includes("took too long to answer"), overText.slice(0, 120));
check("gameover: still on the game-over screen after the failed Continue", s?.state === "over", s?.state);
// The resume hook (what a successful Continue calls) works.
await page.evaluate(() => window.__MR__.resume());
await sleep(800);
s = await state(page);
check("resume: state is playing again", s?.state === "playing", s?.state);
check("resume: same level kept", s?.level === levelAtLoss, `level ${s?.level} vs ${levelAtLoss}`);
check("resume: HP full", s?.hp === s?.maxHp, `hp=${s?.hp}/${s?.maxHp}`);

await page.screenshot({ path: "tests/shot7-hard-mode.png" });

check("no page errors", pageErrors.length === 0, pageErrors.join(" | "));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
