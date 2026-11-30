// METEOR RUSH — tuning constants (Phase 1).
// All gameplay numbers live here so balancing never touches the engine.

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 720;

export const PLAYER = {
  x: 150,
  // Phase 6: the player can now move forward (right) a little and
  // back left again. The clamp [120, 280] keeps her on the left side
  // of the arena; meteors still come from the right. She starts at
  // x 150, so she can push 130px forward and 30px back.
  minX: 120,
  maxX: 280,
  // Phase 6: shrunk ~23% again (was 124). The user played the live
  // build and the characters were still too big. One displayHeight
  // serves all three characters, so this one number shrinks Astra,
  // Raven and Zero together (scale 96/124 = 0.774).
  displayHeight: 96,
  speed: 460, // px/s vertical
  // Keep the whole sprite inside the arena AND below the HUD overlay.
  // Half the display height is 48; the HUD bar ends ~54 game px down,
  // so minY 106 leaves the hair clear of the HP bar with margin.
  // Bottom: no HUD down there, so maxY 664 keeps the sprite fully
  // visible with an 8px margin and lets the bullets reach the lowest
  // meteors.
  minY: 106,
  maxY: 664,
  maxHp: 100,
  invulnMs: 1100,
  // Muzzle offset from the sprite center, in display px (rifle tip).
  // Scaled with the smaller sprite (was 47 / -22 at height 124).
  muzzleX: 36,
  muzzleY: -17,
  // Physics hitbox: circle in TEXTURE coords of astra.png (1280x1744).
  // Torso center ~ (800, 780), forgiving radius.
  bodyRadius: 360,
  bodyOffsetX: 440,
  bodyOffsetY: 420,
} as const;

export const METEORS = {
  // Phase 6: base HP raised ~x1.5 (small 12 -> 18, heavy 48 -> 72,
  // energy 26 -> 40). The user played the live build and the meteors
  // still died too fast. Rates and caps unchanged, so level 1 is
  // tougher too, not just the late game.
  // Phase 7: the MEDIUM (energy) meteor was too slow and too easy to
  // kill, so its speed jumps to 200-300 (was 140-210). Small and
  // heavy speeds are unchanged.
  small: { radius: 24, hp: 18, speedMin: 190, speedMax: 280, score: 50, damage: 10, weight: 0.62, hpPerLevel: 0.15, hpCapMult: 3 },
  heavy: { radius: 48, hp: 72, speedMin: 80, speedMax: 130, score: 150, damage: 22, weight: 0.16, hpPerLevel: 0.12, hpCapMult: 2.5 },
  energy: { radius: 33, hp: 40, speedMin: 200, speedMax: 300, score: 100, damage: 15, weight: 0.22, hpPerLevel: 0.15, hpCapMult: 3 },
} as const;

export type MeteorType = keyof typeof METEORS;

/**
 * Meteor HP at a level: base x (1 + rate x (level - 1)), capped at
 * base x capMult. Phase 6 numbers (base x1.5): small 18 -> L5 29 ->
 * L10 42 (cap 54). Heavy 72 -> L5 107 -> L10 150 (cap 180). Energy
 * 40 -> L5 64 -> L10 94 (cap 120). With Astra's base damage 12,
 * hits-to-kill go small 2 -> 3 -> 4, heavy 6 -> 9 -> 13, energy
 * 4 -> 6 -> 8 across L1/L5/L10.
 */
export function hpForLevel(type: MeteorType, level: number): number {
  const cfg = METEORS[type];
  const l = Math.max(1, Math.floor(level));
  const scaled = Math.round(cfg.hp * (1 + cfg.hpPerLevel * (l - 1)));
  return Math.min(Math.round(cfg.hp * cfg.hpCapMult), scaled);
}

/**
 * Phase 6: meteors also fly faster at higher levels: +4% per level,
 * capped at x1.5 (reached at level 14). L1 x1.00, L5 x1.16, L10
 * x1.36. A heavy at L10 crosses the arena ~26% faster than at L1,
 * so the player has less time to chew through its 150 HP.
 * Phase 7: steeper, +6% per level, cap x1.7 (reached at level 13).
 * L1 x1.00, L5 x1.24, L10 x1.54. From level 2 the pressure is
 * meant to be felt: more meteors AND faster ones, the game is hard
 * on purpose now.
 */
export function speedFactorForLevel(level: number): number {
  const l = Math.max(1, Math.floor(level));
  return Math.min(1.7, 1 + 0.06 * (l - 1));
}

export const SPAWN = {
  // Phase 5: spawn interval scales with LEVEL, not time. The old
  // time ramp (1150 -> 520ms over 120s) felt nearly constant, the
  // user called the game too easy. Level 1 is exactly as before.
  startIntervalMs: 1150,
  // Phase 7: each level multiplies the interval by 0.85 (was 0.9),
  // so from level 2 the rain is denser: L2 978, L5 600, L8 369,
  // floor binds at L9. Level 1 is untouched.
  perLevelFactor: 0.85,
  // Phase 7: floor 400 -> 320ms, and maxActive 14 -> 16, so the
  // late game can actually fill the screen.
  floorMs: 320,
  maxActive: 16,
  // After these times (s), heavy / energy weights grow.
  heavyUnlockAt: 25,
  energyUnlockAt: 12,
  // Phase 6: spawn band widened to what the smaller bullets can
  // actually reach. Bullet Y at the top clamp is minY + muzzleY:
  // Astra/Raven 106 - 17 = 89, Zero 106 - 12 = 94 (worst). At the
  // bottom clamp: Astra/Raven 664 - 17 = 647 (worst), Zero 664 - 12
  // = 652. A bullet only hits a meteor if its Y lands inside the
  // meteor hitbox, so with the smallest meteor (radius 24) the band
  // edges must sit within 24px of those bullet lines: top 94 - 24
  // = 70, bottom 647 + 24 = 671. Band [72, 668] keeps 2-3px of slack
  // for the worst character at each end. See tests/phase5-size-verify.mjs.
  minY: 72,
  maxY: 668,
} as const;

/**
 * Spawn interval at a level: 1150 x 0.85^(level-1), floored at 320ms.
 * L1 1150, L2 978, L5 600, L8 369, L9+ 320 (floor). In meteors per
 * second: L1 0.87, L5 1.67, L9+ 3.13. The boss breather (x1.8
 * interval while a boss is up) still applies on top of this.
 */
export function spawnIntervalForLevel(level: number): number {
  const l = Math.max(1, Math.floor(level));
  return Math.max(SPAWN.floorMs, Math.round(SPAWN.startIntervalMs * Math.pow(SPAWN.perLevelFactor, l - 1)));
}

export const SCORE = {
  survivalPerSecond: 10,
} as const;

// ---------- Phase 2: XP / levels ----------

// XP granted per meteor destroyed (energy meteors pay more, per spec).
// Phase 6: halved (small 10 -> 5, heavy 25 -> 12, energy 40 -> 20,
// boss 200 -> 100). The user reached level 11 in 77 seconds on the
// live build; levels came way too fast. Combined with the steeper
// curve below, the pace is roughly 2x slower.
export const XP = {
  small: 5,
  heavy: 12,
  energy: 20,
  boss: 100,
} as const;

/** XP needed to go from `level` to `level + 1`.
 * Phase 6: 50 + (level - 1) * 35, was 40 + (level - 1) * 30.
 * XP to reach level 11 is now 2075, was 1750. */
export function xpForLevel(level: number): number {
  return 50 + (level - 1) * 35;
}

// ---------- Phase 2: weapons ----------

export type WeaponId = "energy" | "plasma" | "missile" | "laser" | "explosive";

export interface WeaponDef {
  name: string;
  /** ms between shots (before fire-rate upgrades / rapid buff). */
  intervalMs: number;
  damage: number;
  bulletSpeed: number;
  /** Texture key for the projectile. */
  texture: string;
  /** Display size [w, h] of the projectile. */
  size: [number, number];
  /** Pierces through meteors (plasma). */
  pierce?: boolean;
  /** Explodes on hit, AoE damage + radius. */
  aoe?: { damage: number; radius: number };
  /** Steers toward the nearest meteor. */
  homing?: boolean;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  energy: {
    name: "Energy Bullet",
    intervalMs: 260,
    damage: 12,
    bulletSpeed: 780,
    texture: "bullet",
    size: [48, 16],
  },
  plasma: {
    name: "Plasma Beam",
    intervalMs: 900,
    damage: 30,
    bulletSpeed: 640,
    texture: "plasma-bolt",
    size: [64, 26],
    pierce: true,
  },
  missile: {
    name: "Homing Missile",
    intervalMs: 700,
    damage: 18,
    bulletSpeed: 520,
    texture: "missile",
    size: [30, 14],
    homing: true,
  },
  laser: {
    name: "Laser Cannon",
    intervalMs: 480,
    damage: 22,
    bulletSpeed: 1500,
    texture: "laser-bolt",
    size: [72, 8],
  },
  explosive: {
    name: "Explosive Shot",
    intervalMs: 1100,
    damage: 14,
    bulletSpeed: 480,
    texture: "shell",
    size: [26, 26],
    aoe: { damage: 60, radius: 120 },
  },
} as const;

// ---------- Phase 2: power-ups ----------

export type PowerUpType = "shield" | "hp" | "rapid";

export const POWERUPS: Record<PowerUpType, { name: string; texture: string; dropWeight: number }> = {
  shield: { name: "Shield Charge", texture: "power-shield", dropWeight: 1 },
  hp: { name: "Repair +25 HP", texture: "power-hp", dropWeight: 1 },
  rapid: { name: "Rapid Fire 8s", texture: "power-rapid", dropWeight: 0.7 },
} as const;

/** Chance a destroyed meteor drops a power-up (heavy/energy drop more).
 * Phase 6: cut to roughly a quarter of the old rates (small 0.08 ->
 * 0.02, heavy 0.20 -> 0.05, energy 0.15 -> 0.04). The user played
 * the live build and shields / repairs / rapid fire rained down;
 * they should be rare now. Boss drops are unchanged (earned, not
 * random: one shield + one repair per boss kill). */
export const POWERUP_DROP = { small: 0.02, heavy: 0.05, energy: 0.04 } as const;

export const RAPID_DURATION_MS = 8000;
export const MAX_SHIELD_CHARGES = 3;

// ---------- Phase 2: boss ----------

export const BOSS = {
  name: "Big Rock",
  radius: 92,
  /** HP of boss #n (n starts at 1). Phase 7: 900 + (n-1)*350 (was
   * 500 + (n-1)*150). The user wants the boss to feel hard from the
   * very first one at 60s: boss 1 is 900 HP, boss 2 is 1250, boss 3
   * is 1600. Astra's base DPS is ~46, so boss 1 still dies to a
   * level 5-6 loadout with focus fire, but it takes a while and it
   * hurts. Raven's Meteor Breaker (300) now takes a third off boss 1
   * instead of 60%. */
  hpFor: (n: number) => 900 + (n - 1) * 350,
  contactDamage: 25,
  scoreReward: 2000,
  /** First boss at 60s; next one 75s after the previous dies. */
  firstAtSec: 60,
  respawnAfterSec: 75,
  /** Phase 2 (enraged) below this HP fraction. */
  phase2Below: 0.5,
  /** Enemy orb fired in phase 2. Phase 7: 1500 -> 1200ms, the
   * enraged boss shoots faster too. */
  shotIntervalMs: 1200,
  shotSpeed: 300,
  shotDamage: 12,
} as const;
