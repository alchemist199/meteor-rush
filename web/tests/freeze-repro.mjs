// FREEZE REPRO (temporary probe, Phase 6 fix round).
// Hypothesis: destroyMeteor() has no re-entrancy guard. When a meteor
// dies, its plasma-explosion splash can kill a nearby meteor, whose own
// splash re-kills the first meteor (still active: m.destroy() runs at
// the END of destroyMeteor). Mutual recursion -> stack overflow /
// frozen frame, and destroyed/score counted many times per meteor.
// This probe: (A) force level-ups until Chain boom (plasmaExplosion)
// is picked, recording every Legendary option seen; (B) spawn a tight
// cluster and let auto-fire kill one, then watch for page errors,
// a dead page, or a destroyed count that explodes past spawned.
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const BASE = "http://localhost:4176/?renderer=canvas";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
page.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 200)));
page.on("console", (m) => { if (m.type() === "error") pageErrors.push("console: " + m.text().slice(0, 160)); });
page.on("requestfailed", (r) => {
  if (!r.url().includes("rpc.latest.testnets.gno.land")) pageErrors.push("reqfail: " + r.url().slice(0, 100));
});

await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page, sleep);
await page.locator(".menu .btn-primary").click();
await sleep(800);

const state = () => page.evaluate(() => window.__MR__.state());
const modalOptions = () => page.evaluate(() => {
  const cards = [...document.querySelectorAll(".levelup-card")];
  return cards.map((c) => ({ id: c.getAttribute("data-id"), rarity: c.querySelector(".card-rarity")?.textContent || "" }));
});

// Drain queued level-up modals: click through until state is playing.
// Prefer Chain boom, then any Legendary, else the first card.
async function drainModals(tag) {
  let picked = [];
  for (let i = 0; i < 12; i += 1) {
    const s = await state();
    if (s.state !== "levelup") return picked;
    const opts = await modalOptions();
    console.log(`  [${tag}] modal ${i + 1}: level ${s.level}, options: ${opts.map((o) => `${o.id}(${o.rarity})`).join(", ")}`);
    const want = opts.find((o) => o.id === "plasmaExplosion")
      || opts.find((o) => o.rarity === "LEGENDARY")
      || opts[0];
    if (!want) { console.log("  EMPTY MODAL — no cards to pick!"); return picked; }
    picked.push(want.id);
    await page.locator(`.levelup-card[data-id="${want.id}"]`).click({ timeout: 5000 });
    await sleep(300);
  }
  return picked;
}

// --- Phase A: level up until Chain boom is owned (max 40 grants) ---
console.log("Phase A: forcing level-ups, hunting Chain boom...");
let chainBoom = 0;
let legendarySeen = [];
for (let g = 0; g < 40 && chainBoom === 0; g += 1) {
  await page.evaluate(() => window.__MR__.grantXp(600));
  await sleep(400);
  const picked = await drainModals(`grant${g}`);
  for (const id of picked) {
    if (id === "plasmaExplosion") chainBoom = 1;
    if (id === "homingProjectile" || id === "weapon-explosive") legendarySeen.push(id);
  }
  const s = await state();
  chainBoom = s.stats.plasmaExplosion;
  if (s.state !== "playing") { console.log(`  STUCK after grant ${g}: state=${s.state}`); break; }
}
console.log(`Phase A done: plasmaExplosion=${chainBoom}, legendary picked: ${legendarySeen.join(", ") || "none"}`);
console.log(`pageErrors so far: ${pageErrors.length} ${pageErrors.slice(0, 3).join(" | ")}`);

// --- Phase B: tight cluster, let auto-fire kill one ---
const before = await state();
console.log(`Phase B before: spawned=${before.spawned} destroyed=${before.destroyed} score=${before.score} level=${before.level} state=${before.state}`);
// 6 small meteors in a 60px-tall cluster at x=1000 (auto-fire range).
await page.evaluate(() => {
  for (let i = 0; i < 6; i += 1) window.__MR__.spawn("small", 300 + i * 12, 1000);
});
await sleep(3000);
let after = null;
let responsive = true;
try {
  after = await Promise.race([
    state(),
    sleep(10000).then(() => { throw new Error("EVALUATE_TIMEOUT_10s"); }),
  ]);
} catch (e) {
  responsive = false;
  console.log(`Phase B: PAGE UNRESPONSIVE — ${e.message}`);
}
if (responsive) {
  console.log(`Phase B after: spawned=${after.spawned} destroyed=${after.destroyed} score=${after.score} state=${after.state} meteors=${after.meteors} bullets=${after.bullets}`);
  console.log(`  destroyed delta=${after.destroyed - before.destroyed} (cluster was 6 meteors)`);
  // Is the game still ticking? timeSec must advance over 2s.
  const t1 = after.timeSec;
  await sleep(2000);
  const t2 = (await state()).timeSec;
  console.log(`  timeSec ${t1} -> ${t2} (advancing=${t2 > t1})`);
}
console.log(`pageErrors total: ${pageErrors.length}`);
for (const e of pageErrors.slice(0, 5)) console.log("  ERR:", e);
await page.screenshot({ path: "tests/shot6-freeze-repro.png" });
await browser.close();
console.log("REPRO DONE");
