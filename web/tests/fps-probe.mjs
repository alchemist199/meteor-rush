// Meteor Rush Phase 5 FPS probe (measure first, fix only real bottlenecks).
// Runs 30s of busy gameplay headless (Canvas renderer, SwiftShader on
// this VM): boss on screen + meteors kept near the 14-active cap +
// auto-fire + level-up modals cleared as they appear. Reports avg FPS,
// worst frame, p95 frame time, and sampled meteor/bullet counts.
// NOTE: these numbers come from headless software rendering on the
// build VM, not a real GPU. They catch pathological slowness and give
// a before/after baseline; they are not device FPS claims.
// Run: node tests/fps-probe.mjs   (vite preview on :4176 first)
import { chromium } from "playwright";
import { ensureLoggedIn } from "./helpers.mjs";

const BASE = "http://localhost:4176/?renderer=canvas";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (page) => page.evaluate(() => window.__MR__?.state());

const browser = await chromium.launch({ headless: true });
const pageErrors = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
page.on("console", (m) => {
  if (m.type() === "error") pageErrors.push(m.text().slice(0, 200));
});

await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 60000 });
await sleep(2500);
await ensureLoggedIn(page, sleep);
await page.locator(".menu .btn-primary").click();
await sleep(1000);

// Frame-time recorder: a rAF loop pushing deltas (plain numbers only).
await page.evaluate(() => {
  window.__FPS__ = { deltas: [], start: performance.now() };
  const tick = (t) => {
    const f = window.__FPS__;
    if (!f) return;
    f.deltas.push(t - (f.last ?? t));
    f.last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

// Busy scene: boss up + meteors topped to the cap.
await page.evaluate(() => window.__MR__.spawnBoss());
const samples = [];
const t0 = Date.now();
while (Date.now() - t0 < 30000) {
  const s = await state(page);
  if (!s) break;
  // Clear any level-up modal so the run keeps playing.
  if (s.state === "levelup") {
    await page.locator(".levelup-card").first().click().catch(() => {});
  } else if (s.state === "playing") {
    // Top meteors up toward the 14-active cap, mixed types.
    const need = 14 - (s.meteors ?? 0);
    for (let i = 0; i < Math.min(need, 3); i++) {
      const type = ["small", "heavy", "energy"][i % 3];
      await page.evaluate(
        ({ ty, yy }) => window.__MR__.spawn(ty, yy, 900 + Math.random() * 300),
        { ty: type, yy: 180 + Math.random() * 360 },
      );
    }
  }
  samples.push({ t: Math.round((Date.now() - t0) / 1000), meteors: s.meteors, bullets: s.bullets, boss: s.boss ? 1 : 0, score: s.score, state: s.state });
  await sleep(1000);
}

const deltas = await page.evaluate(() => window.__FPS__?.deltas ?? []);
const frames = deltas.filter((d) => d > 0 && d < 1000);
frames.sort((a, b) => a - b);
const avg = frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length);
const p95 = frames[Math.floor(frames.length * 0.95)] ?? 0;
const worst = frames[frames.length - 1] ?? 0;
const avgFps = 1000 / avg;
const maxMeteors = Math.max(...samples.map((s) => s.meteors ?? 0));
const maxBullets = Math.max(...samples.map((s) => s.bullets ?? 0));
const bossSeen = samples.some((s) => s.boss === 1);

console.log(`frames: ${frames.length} over ~30s`);
console.log(`avg frame: ${avg.toFixed(2)}ms -> avg FPS: ${avgFps.toFixed(1)}`);
console.log(`p95 frame: ${p95.toFixed(2)}ms`);
console.log(`worst frame: ${worst.toFixed(2)}ms`);
console.log(`max meteors on screen: ${maxMeteors} (cap 14)`);
console.log(`max bullets on screen: ${maxBullets}`);
console.log(`boss on screen during probe: ${bossSeen}`);
console.log(`final score: ${samples[samples.length - 1]?.score} state: ${samples[samples.length - 1]?.state}`);
console.log(`page errors: ${pageErrors.length}${pageErrors.length ? " — " + pageErrors.join(" | ").slice(0, 300) : ""}`);

await browser.close();
