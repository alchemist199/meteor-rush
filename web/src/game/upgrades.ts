// METEOR RUSH — Phase 2 upgrade system.
// The pool, rarity roll, and effect application. The scene owns the live
// PlayerStats object; this module only describes upgrades and mutates it.

import { CHARACTERS, type CharacterId } from "./characters";
import type { WeaponId } from "./config";

export type Rarity = "Common" | "Rare" | "Epic" | "Legendary";

export interface PlayerStats {
  /** ms between energy-bullet shots (base 260). */
  fireIntervalMs: number;
  /** Energy bullet damage (base 12). */
  damage: number;
  /** Energy bullet speed (base 780). */
  bulletSpeed: number;
  /** Energy bullet display size [w, h] (base [48, 16]). */
  energyBulletSize: [number, number];
  critChance: number; // 0.1
  critMultiplier: number; // 2
  /** Projectiles fired per energy volley (1 base; Double +1, Triple +1). */
  projectiles: number;
  shieldCharges: number;
  maxHp: number; // 100
  /** Radius in px inside which power-ups fly to the player (base 70). */
  magnetRadius: number;
  /** XP gain multiplier (base 1). */
  xpBonus: number;
  /** Plasma Explosion stacks: destroyed meteors splash damage nearby. */
  plasmaExplosion: number;
  /** Homing strength for energy bullets (0 = none, 1 = full steer). */
  homingStrength: number;
  /** Weapons owned; "energy" is always owned. */
  weapons: Set<WeaponId>;
}

/** Phase 3: base stats come from the picked character (Astra = old defaults). */
export function baseStats(charId: CharacterId = "astra"): PlayerStats {
  const c = CHARACTERS[charId];
  return {
    fireIntervalMs: c.fireIntervalMs,
    damage: c.damage,
    bulletSpeed: c.bulletSpeed,
    energyBulletSize: c.bulletSize,
    critChance: 0.1,
    critMultiplier: 2,
    projectiles: c.shotsPerVolley,
    shieldCharges: 0,
    maxHp: c.maxHp,
    magnetRadius: 70,
    xpBonus: 1,
    plasmaExplosion: 0,
    homingStrength: 0,
    weapons: new Set<WeaponId>(["energy"]),
  };
}

export interface UpgradeDef {
  id: string;
  name: string;
  desc: string;
  rarity: Rarity;
  /** Max stacks; 0 = one-time (weapon unlocks, double/triple shot). */
  maxStacks: number;
  /** True when this upgrade can still be picked given current stats. */
  available: (s: PlayerStats) => boolean;
  apply: (s: PlayerStats) => void;
}

export const UPGRADES: UpgradeDef[] = [
  {
    id: "fireRate",
    name: "Faster trigger",
    desc: "Shoots 18% faster.",
    rarity: "Common",
    maxStacks: 5,
    available: (s) => s.fireIntervalMs > 110,
    apply: (s) => {
      s.fireIntervalMs = Math.max(110, Math.round(s.fireIntervalMs * 0.82));
    },
  },
  {
    id: "damage",
    name: "Harder hits",
    desc: "Every bullet hits +4 harder.",
    rarity: "Common",
    maxStacks: 5,
    available: () => true,
    apply: (s) => {
      s.damage += 4;
    },
  },
  {
    id: "doubleShot",
    name: "Double shot",
    desc: "Two bullets per shot, spread out.",
    rarity: "Rare",
    maxStacks: 1,
    available: (s) => s.projectiles === 1,
    apply: (s) => {
      s.projectiles = 2;
    },
  },
  {
    id: "tripleShot",
    name: "Triple shot",
    desc: "Three bullets per shot.",
    rarity: "Epic",
    maxStacks: 1,
    available: (s) => s.projectiles === 2,
    apply: (s) => {
      s.projectiles = 3;
    },
  },
  {
    id: "projSpeed",
    name: "Faster bullets",
    desc: "Bullets fly 25% faster.",
    rarity: "Common",
    maxStacks: 4,
    available: (s) => s.bulletSpeed < 1500,
    apply: (s) => {
      s.bulletSpeed = Math.min(1500, Math.round(s.bulletSpeed * 1.25));
    },
  },
  {
    id: "critChance",
    name: "Lucky hits",
    desc: "+8% crit chance. Crits hit double.",
    rarity: "Rare",
    maxStacks: 4,
    available: (s) => s.critChance < 0.45,
    apply: (s) => {
      s.critChance = Math.min(0.45, s.critChance + 0.08);
    },
  },
  {
    id: "critDamage",
    name: "Bigger crits",
    desc: "Crits hit +0.5x harder.",
    rarity: "Epic",
    maxStacks: 3,
    available: (s) => s.critMultiplier < 3.5,
    apply: (s) => {
      s.critMultiplier = Math.min(3.5, s.critMultiplier + 0.5);
    },
  },
  {
    id: "shield",
    name: "Extra shield",
    desc: "+1 shield. Blocks one hit. (max 3)",
    rarity: "Rare",
    maxStacks: 99,
    available: (s) => s.shieldCharges < 3,
    apply: (s) => {
      s.shieldCharges = Math.min(3, s.shieldCharges + 1);
    },
  },
  {
    id: "hpRecovery",
    name: "Patch up",
    desc: "+30 HP right now, +10 max HP.",
    rarity: "Common",
    maxStacks: 99,
    available: () => true,
    apply: (s) => {
      s.maxHp += 10;
    },
  },
  {
    id: "xpMagnet",
    name: "Loot magnet",
    desc: "Power-ups fly to you. +10% XP.",
    rarity: "Common",
    maxStacks: 4,
    available: (s) => s.magnetRadius < 310,
    apply: (s) => {
      s.magnetRadius += 60;
      s.xpBonus += 0.1;
    },
  },
  {
    id: "plasmaExplosion",
    name: "Chain boom",
    desc: "Dead meteors blow up the ones next to them.",
    rarity: "Epic",
    maxStacks: 3,
    // Phase 6: availability used to ignore maxStacks, so Chain boom
    // could be offered (and stacked) forever.
    available: (s) => s.plasmaExplosion < 3,
    apply: (s) => {
      s.plasmaExplosion += 1;
    },
  },
  {
    id: "homingProjectile",
    name: "Homing bullets",
    desc: "Bullets curve toward meteors.",
    rarity: "Legendary",
    maxStacks: 2,
    available: (s) => s.homingStrength < 1,
    apply: (s) => {
      s.homingStrength = Math.min(1, s.homingStrength + 0.5);
    },
  },
  // Weapon unlocks (one-time each).
  {
    id: "weapon-plasma",
    name: "Plasma beam",
    desc: "New gun: slow, heavy, pierces through.",
    rarity: "Epic",
    maxStacks: 1,
    available: (s) => !s.weapons.has("plasma"),
    apply: (s) => {
      s.weapons.add("plasma");
    },
  },
  {
    id: "weapon-missile",
    name: "Homing missiles",
    desc: "New gun: missiles that chase meteors.",
    rarity: "Rare",
    maxStacks: 1,
    available: (s) => !s.weapons.has("missile"),
    apply: (s) => {
      s.weapons.add("missile");
    },
  },
  {
    id: "weapon-laser",
    name: "Laser cannon",
    desc: "New gun: stupid fast bolts.",
    rarity: "Epic",
    maxStacks: 1,
    available: (s) => !s.weapons.has("laser"),
    apply: (s) => {
      s.weapons.add("laser");
    },
  },
  {
    id: "weapon-explosive",
    name: "Boom shells",
    desc: "New gun: slow shells that explode.",
    rarity: "Legendary",
    maxStacks: 1,
    available: (s) => !s.weapons.has("explosive"),
    apply: (s) => {
      s.weapons.add("explosive");
    },
  },
];

const RARITY_ROLL: { rarity: Rarity; weight: number }[] = [
  { rarity: "Common", weight: 0.55 },
  { rarity: "Rare", weight: 0.28 },
  { rarity: "Epic", weight: 0.12 },
  { rarity: "Legendary", weight: 0.05 },
];

function rollRarity(): Rarity {
  let r = Math.random();
  for (const entry of RARITY_ROLL) {
    r -= entry.weight;
    if (r <= 0) return entry.rarity;
  }
  return "Common";
}

/** Roll 3 distinct upgrade cards, rarity-weighted, from available upgrades. */
export function rollUpgradeOptions(stats: PlayerStats, count = 3): UpgradeDef[] {
  const available = UPGRADES.filter((u) => u.available(stats));
  const picked: UpgradeDef[] = [];
  const pool = [...available];
  while (picked.length < count && pool.length > 0) {
    const rarity = rollRarity();
    let candidates = pool.filter((u) => u.rarity === rarity);
    if (candidates.length === 0) candidates = pool;
    const choice = candidates[Math.floor(Math.random() * candidates.length)];
    picked.push(choice);
    pool.splice(pool.indexOf(choice), 1);
  }
  return picked;
}
