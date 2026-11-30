// METEOR RUSH — Phaser game lifecycle (separate from React UI).
// The React app owns menu / HUD / game-over; Phaser owns the arena.

import Phaser from "phaser";
import { sfx } from "./audio";
import { CHARACTERS, type CharacterId } from "./characters";
import type { RunMode } from "./daily";
import { GAME_HEIGHT, GAME_WIDTH } from "./config";
import { GameScene } from "./GameScene";

let game: Phaser.Game | null = null;

export function createGame(parent: HTMLElement): Phaser.Game {
  if (game) return game;
  // Headless CI (SwiftShader software WebGL) balloons memory on this VM;
  // allow forcing the Canvas renderer with ?renderer=canvas for tests.
  // Real browsers keep AUTO (WebGL when available).
  const forceCanvas =
    typeof location !== "undefined" &&
    new URLSearchParams(location.search).get("renderer") === "canvas";
  // Phase 6: portrait phones (Telegram Mini App + mobile browsers) get
  // a portrait world, 720 wide, instead of the 1280x720 landscape
  // world. The old build ran the landscape world inside a 16:9 stage
  // on a tall portrait screen, so the game was a tiny letterboxed
  // strip with huge black bars. The height matches the parent's
  // aspect exactly (720 x parentH/parentW), so the game fills the
  // stage with zero letterboxing on any phone. The scene derives all
  // arena geometry from the live game size, so both orientations play
  // the same game. Desktop is unchanged: the stage is 16:9 there, so
  // this stays 1280x720. The choice is made once at boot (rotating
  // mid-run needs a reload; the stage CSS keeps the same aspect
  // either way).
  const portrait =
    parent.clientWidth > 0 && parent.clientHeight > 0 && parent.clientWidth < parent.clientHeight;
  const width = portrait ? 720 : GAME_WIDTH;
  const height = portrait ? Math.round((720 * parent.clientHeight) / parent.clientWidth) : GAME_HEIGHT;
  game = new Phaser.Game({
    type: forceCanvas ? Phaser.CANVAS : Phaser.AUTO,
    parent,
    width,
    height,
    backgroundColor: "#070a1a",
    physics: {
      default: "arcade",
      arcade: { debug: false },
    },
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
    },
    scene: [GameScene],
    render: { antialias: true },
  });
  return game;
}

export function getScene(): GameScene | null {
  if (!game) return null;
  return game.scene.getScene("GameScene") as GameScene;
}

export function startRun(charId: CharacterId = "astra", mode: RunMode = "classic"): void {
  sfx.unlock();
  getScene()?.startRun(charId, mode);
}

// Phase 7: resume the lost run after a paid Continue (10 GNOT).
// Returns true only if the run actually resumed.
export function resumeRun(): boolean {
  return getScene()?.resumeRun() ?? false;
}

export function chooseUpgrade(id: string): void {
  getScene()?.applyUpgrade(id);
}

export function fireUltimate(): boolean {
  return getScene()?.fireUltimate() ?? false;
}

// Phase 7.2: pause / resume / quit the run (Esc, the pause button,
// the pause overlay). Quit deliberately loses the score.
export function pauseGame(): boolean {
  return getScene()?.pauseGame() ?? false;
}

export function resumeGame(): boolean {
  return getScene()?.resumeGame() ?? false;
}

export function abandonRun(): void {
  getScene()?.abandonRun();
}

// Phase 6: on-screen up/down buttons (portrait phones). -1 = up,
// 1 = down, 0 = released. The scene reads it in updatePlayer.
export function setTouchMove(dir: -1 | 0 | 1): void {
  const s = getScene();
  if (s) s.touchMove = dir;
}

export function toggleMute(): boolean {
  const m = sfx.setMuted(!sfx.muted);
  getScene()?.pushHud();
  return m;
}

export function isMuted(): boolean {
  return sfx.muted;
}

export function characterName(id: CharacterId): string {
  return CHARACTERS[id].name;
}

export function destroyGame(): void {
  game?.destroy(true);
  game = null;
}
