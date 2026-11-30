// METEOR RUSH — daily challenge (Phase 4).
// One fixed challenge per calendar day, the SAME for every player.
// The day id seeds everything: same date = same goal + same meteor
// pattern, different date = different challenge. Pure functions, no
// engine dependency, so the test suite can check determinism directly.

export type RunMode = "classic" | "daily";

export type DailyGoalType = "survive" | "smash" | "score";

export interface DailyGoal {
  /** "METEOR-2026-11-30" */
  dayId: string;
  type: DailyGoalType;
  target: number;
  /** Human line shown on the menu card, e.g. "Smash 40 meteors". */
  label: string;
}

/** mulberry32: tiny deterministic PRNG, same seed = same stream. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash of a string, as a 32-bit seed. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Local calendar day as "METEOR-YYYY-MM-DD". */
export function dayIdFor(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `METEOR-${y}-${m}-${d}`;
}

/** "2026-11-30" -> true. Used for the ?day= test override. */
export function isDateStr(v: string | null | undefined): boolean {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  return y >= 2026 && m >= 1 && m <= 12 && d >= 1 && d <= 31;
}

/** "METEOR-2026-11-30" -> true, anything else -> false. */
export function isDayId(v: string | null | undefined): boolean {
  if (!v || v.length !== 17 || !v.startsWith("METEOR-")) return false;
  const parts = v.slice(7).split("-");
  if (parts.length !== 3) return false;
  const [y, m, d] = parts.map(Number);
  return (
    Number.isInteger(y) && y >= 2026 &&
    Number.isInteger(m) && m >= 1 && m <= 12 &&
    Number.isInteger(d) && d >= 1 && d <= 31
  );
}

export function seedForDay(dayId: string): number {
  return hashString(dayId);
}

/** One goal per day, picked from the seed. Same day, same goal. */
export function dailyGoalFor(dayId: string): DailyGoal {
  const rand = mulberry32(seedForDay(dayId));
  const kind = Math.floor(rand() * 3);
  if (kind === 0) {
    const target = [60, 90, 120][Math.floor(rand() * 3)];
    return { dayId, type: "survive", target, label: `Stay alive ${target} seconds` };
  }
  if (kind === 1) {
    const target = [25, 40, 60][Math.floor(rand() * 3)];
    return { dayId, type: "smash", target, label: `Smash ${target} meteors` };
  }
  const target = [1500, 2500, 4000][Math.floor(rand() * 3)];
  return { dayId, type: "score", target, label: `Score ${target.toLocaleString()} points` };
}

/** Today's challenge, from the local clock. */
export function todayGoal(): DailyGoal {
  return dailyGoalFor(dayIdFor(new Date()));
}
