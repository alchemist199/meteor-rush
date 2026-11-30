// METEOR RUSH — asset manifest.
// ASSET-SWAP SYSTEM (spec section 10): every sprite the engine uses is declared
// here by key + source file. To replace the Phase 1 art with final art, swap
// the file at the listed path (or edit the `src` field) — no gameplay code
// changes. Procedural textures (meteors, bullets, particles, background) are
// generated at runtime in GameScene and are NOT listed here.

export interface AssetEntry {
  key: string;
  src: string;
  /** Human-readable note: what this asset is, who made it. */
  note: string;
}

export const CHARACTER_ASSETS: Record<string, AssetEntry> = {
  astra: {
    key: "astra",
    src: "assets/astra.png",
    note: "Astra, Energy Gunner. AI-generated original anime art (Phase 1), chroma-keyed to transparent PNG. Long blue hair, white/blue futuristic armor, energy rifle, facing right.",
  },
  raven: {
    key: "raven",
    src: "assets/raven.png",
    note: "Raven, Burst Specialist. AI-generated original anime art (Phase 3), chroma-keyed to transparent PNG. Long black hair with red streaks, black/red futuristic armor, dual energy pistols, facing right.",
  },
  zero: {
    key: "zero",
    src: "assets/zero.png",
    note: "Zero, Defense Specialist. AI-generated original anime art (Phase 3), chroma-keyed to transparent PNG. Short silver hair, white/silver heavy armor, big energy cannon, facing right.",
  },
};

export const ASSET_MANIFEST_VERSION = 1;
