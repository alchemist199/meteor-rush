// METEOR RUSH — bridge between the Phaser engine and the React UI.
// Tiny pub/sub; the scene pushes HUD snapshots, level-up options and the
// game-over payload. React pushes commands (start run, pick upgrade) through
// the exported game handle in boot.ts.

import type { CharacterId } from "./characters";
import type { RunMode } from "./daily";

export interface HudState {
  hp: number;
  maxHp: number;
  score: number;
  timeSec: number;
  destroyed: number;
  // Phase 2:
  level: number;
  xp: number;
  xpNext: number;
  shieldCharges: number;
  rapidActive: boolean;
  boss: { name: string; hp: number; maxHp: number } | null;
  // Phase 3:
  character: CharacterId;
  ult: { name: string; charge: number; ready: boolean; cooldownSec: number };
  muted: boolean;
  // Phase 4: today's goal, null on classic runs.
  daily: { goalLabel: string; target: number; progress: number; done: boolean } | null;
}

export interface GameOverStats {
  score: number;
  timeSec: number;
  destroyed: number;
  best: number;
  isNewBest: boolean;
  level: number;
  // Phase 4:
  mode: RunMode;
  dayId: string | null;
  character: CharacterId;
}

export interface LevelUpOption {
  id: string;
  name: string;
  desc: string;
  rarity: string;
}

type HudListener = (h: HudState) => void;
type GameOverListener = (s: GameOverStats) => void;
type LevelUpListener = (options: LevelUpOption[] | null) => void;

const hudListeners = new Set<HudListener>();
const gameOverListeners = new Set<GameOverListener>();
const levelUpListeners = new Set<LevelUpListener>();

export function onHud(cb: HudListener): () => void {
  hudListeners.add(cb);
  return () => hudListeners.delete(cb);
}

export function onGameOver(cb: GameOverListener): () => void {
  gameOverListeners.add(cb);
  return () => gameOverListeners.delete(cb);
}

export function onLevelUp(cb: LevelUpListener): () => void {
  levelUpListeners.add(cb);
  return () => levelUpListeners.delete(cb);
}

export function emitHud(h: HudState): void {
  hudListeners.forEach((cb) => cb(h));
}

export function emitGameOver(s: GameOverStats): void {
  gameOverListeners.forEach((cb) => cb(s));
}

export function emitLevelUp(options: LevelUpOption[] | null): void {
  levelUpListeners.forEach((cb) => cb(options));
}
