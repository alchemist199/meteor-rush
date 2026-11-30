// Phase 3: playable characters. One def per character: base stats, art,
// glow color, and ultimate. Copy is human voice on purpose, short and casual.
export type CharacterId = "astra" | "raven" | "zero";

export interface CharacterDef {
  id: CharacterId;
  name: string;
  role: string;
  desc: string;
  texture: string;
  img: string;
  maxHp: number;
  fireIntervalMs: number;
  damage: number;
  bulletSpeed: number;
  bulletSize: [number, number];
  shotsPerVolley: number;
  muzzleX: number;
  muzzleY: number;
  glowColor: number;
  glowCss: string;
  ultName: string;
  ultLine: string;
  // Phase 7: price in GNOT. Astra is free (starter). Raven 50,
  // Zero 100, bought once per wallet on chain (realm BuyCharacter).
  priceGnot: number;
}

export const CHARACTERS: Record<CharacterId, CharacterDef> = {
  astra: {
    id: "astra",
    name: "Astra",
    role: "FAST SHOTS",
    desc: "Shoots fast. Carries an energy rifle.",
    texture: "astra",
    img: "assets/astra.png",
    maxHp: 100,
    fireIntervalMs: 260,
    damage: 12,
    bulletSpeed: 780,
    bulletSize: [48, 16],
    shotsPerVolley: 1,
    muzzleX: 36,
    muzzleY: -17,
    glowColor: 0x45f3ff,
    glowCss: "rgba(69, 243, 255, 0.35)",
    ultName: "Plasma Barrage",
    ultLine: "Big plasma barrage up ahead.",
    priceGnot: 0,
  },
  raven: {
    id: "raven",
    name: "Raven",
    role: "BIG HITS",
    desc: "Two pistols. Hits like a truck.",
    texture: "raven",
    img: "assets/raven.png",
    maxHp: 90,
    fireIntervalMs: 520,
    damage: 20,
    bulletSpeed: 820,
    bulletSize: [44, 14],
    shotsPerVolley: 2,
    muzzleX: 36,
    muzzleY: -17,
    glowColor: 0xff4d6d,
    glowCss: "rgba(255, 77, 109, 0.35)",
    ultName: "Meteor Breaker",
    ultLine: "One big blast. Hits everything.",
    priceGnot: 50,
  },
  zero: {
    id: "zero",
    name: "Zero",
    role: "HARD TO KILL",
    desc: "Big cannon. Hard to kill.",
    texture: "zero",
    img: "assets/zero.png",
    maxHp: 150,
    fireIntervalMs: 850,
    damage: 42,
    bulletSpeed: 620,
    bulletSize: [64, 22],
    shotsPerVolley: 1,
    muzzleX: 36,
    muzzleY: -12,
    glowColor: 0x9fd8ff,
    glowCss: "rgba(159, 216, 255, 0.35)",
    ultName: "Aegis Shield",
    ultLine: "A shield that blocks everything.",
    priceGnot: 100,
  },
};

export const CHARACTER_ORDER: CharacterId[] = ["astra", "raven", "zero"];

export function isCharacterId(v: string | null): v is CharacterId {
  return v === "astra" || v === "raven" || v === "zero";
}
