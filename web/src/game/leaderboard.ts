// METEOR RUSH — local leaderboard (Phase 4).
// Top 10 runs per board, stored in localStorage. Two boards: classic
// (all-time) and one per daily challenge day. No fake players, no made
// up names: every entry is a real run on this device, signed "YOU".
//
// The entry shape is the same one the Gno realm takes later
// (see realm/meteor.gno SubmitScore): player, score, character, dayId.
// When the realm is live, the frontend swaps this storage for an
// on-chain submit and keeps this file as the offline fallback.

import type { CharacterId } from "./characters";

export interface BoardEntry {
  /** Local runs are always "YOU". On-chain runs carry the wallet address. */
  name: string;
  character: CharacterId;
  score: number;
  level: number;
  destroyed: number;
  timeSec: number;
  /** "METEOR-2026-11-30" for daily runs, null for classic runs. */
  dayId: string | null;
  /** ISO timestamp of the run, for tie-breaking (earlier wins). */
  date: string;
}

/** Same fields the Gno realm SubmitScore takes. */
export interface ScoreSubmission {
  player: string;
  score: number;
  character: CharacterId;
  dayId: string;
}

export type BoardKind = "classic" | "daily";

export const MAX_BOARD = 10;

// ---------- Anti-cheat: plausibility cap (Phase 5) ----------
//
// A run's score can only come from three sources (see GameScene +
// config.ts, the numbers below are the real game math, not guesses):
//   survival:  10 points per second, only while state is "playing"
//              (level-up pauses stop the clock, dt is clamped to 0.05s)
//   meteor:    50 (small) / 150 (heavy) / 100 (energy) per kill
//   boss:      2000 per Big Rock kill; first boss at 60s, next one
//              75s after the previous one dies, so at most
//              1 + floor(max(0, timeSec - 60) / 75) boss kills.
// `destroyed` counts every meteor AND every boss kill, so a boss kill
// is already worth 150 inside the destroyed term; the extra per boss
// kill is 2000 - 150 = 1850. The +100 is slack for float rounding
// (the final score is floored, so this is pure margin).
//
// This is an UPPER bound, not a tight estimate: a real run scores
// far below it (most meteors are small, 50 points). Anything above
// it cannot have happened in a real run, so it is dropped on load
// and refused on save. It does NOT prove a run below the cap is real,
// it only stops the obvious tampering of localStorage.

/** Max score a real run of `timeSec` seconds with `destroyed` kills can have. */
export function maxPlausibleScore(timeSec: number, destroyed: number): number {
  const t = Math.max(0, Math.floor(timeSec));
  const d = Math.max(0, Math.floor(destroyed));
  const bossKills = t >= 60 ? 1 + Math.floor((t - 60) / 75) : 0;
  return 10 * t + 150 * d + 1850 * bossKills + 100;
}

/** True when an entry could have come from a real run. */
export function isPlausibleEntry(e: BoardEntry): boolean {
  if (!Number.isInteger(e.score) || e.score <= 0) return false;
  if (!Number.isInteger(e.timeSec) || e.timeSec < 0) return false;
  if (!Number.isInteger(e.destroyed) || e.destroyed < 0) return false;
  if (!Number.isInteger(e.level) || e.level < 1) return false;
  if (e.character !== "astra" && e.character !== "raven" && e.character !== "zero") return false;
  if (e.score > maxPlausibleScore(e.timeSec, e.destroyed)) return false;
  return true;
}

const CLASSIC_KEY = "meteor-rush-board-classic";
const dailyKey = (dayId: string): string => `meteor-rush-board-daily-${dayId}`;

function keyFor(kind: BoardKind, dayId?: string): string {
  return kind === "daily" && dayId ? dailyKey(dayId) : CLASSIC_KEY;
}

function read(key: string): BoardEntry[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is BoardEntry =>
        typeof e === "object" && e !== null &&
        typeof (e as BoardEntry).score === "number" &&
        typeof (e as BoardEntry).name === "string" &&
        // Phase 5: drop tampered entries on load (score above the
        // max a real run of that length could have earned).
        isPlausibleEntry(e as BoardEntry),
    );
  } catch {
    return [];
  }
}

function write(key: string, board: BoardEntry[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(board));
  } catch {
    // storage full or unavailable, the board just doesn't persist
  }
}

export function loadBoard(kind: BoardKind, dayId?: string): BoardEntry[] {
  return read(keyFor(kind, dayId));
}

/**
 * Add a run to a board. Returns the new board and the rank (0-based)
 * if the run made the top 10, or -1 if it didn't. Phase 5: an
 * implausible run (score above the max a real run of that length
 * could have earned) is refused outright and never stored.
 */
export function addScore(
  kind: BoardKind,
  entry: BoardEntry,
  dayId?: string,
): { board: BoardEntry[]; rank: number } {
  const key = keyFor(kind, dayId);
  const board = read(key);
  if (!isPlausibleEntry(entry)) {
    return { board, rank: -1 };
  }
  board.push(entry);
  board.sort((a, b) => b.score - a.score || a.date.localeCompare(b.date));
  const trimmed = board.slice(0, MAX_BOARD);
  write(key, trimmed);
  const rank = trimmed.indexOf(entry);
  return { board: trimmed, rank };
}

/** Best daily score for a day, 0 when no daily run yet. */
export function bestDailyScore(dayId: string): number {
  const board = read(dailyKey(dayId));
  return board.length > 0 ? board[0].score : 0;
}

/** Entry for a finished run on this device. */
export function localEntry(
  score: number,
  character: CharacterId,
  level: number,
  destroyed: number,
  timeSec: number,
  dayId: string | null,
): BoardEntry {
  return {
    name: "YOU",
    character,
    score,
    level,
    destroyed,
    timeSec: Math.floor(timeSec),
    dayId,
    date: new Date().toISOString(),
  };
}
