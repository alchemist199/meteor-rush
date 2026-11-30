// METEOR RUSH — GameScene (Phase 1).
// Phaser 3 arcade scene: Astra (left), meteors from the right, auto-fire.
// Modules in one scene for Phase 1, split by concern in comments:
// PlayerController, WeaponSystem, ProjectileSystem, MeteorSpawner,
// CollisionManager, ScoreManager, GameStateManager.

import Phaser from "phaser";
import { CHARACTER_ASSETS } from "./assets";
import { sfx } from "./audio";
import { emitGameOver, emitHud, emitLevelUp, type LevelUpOption } from "./bridge";
import { CHARACTERS, type CharacterId } from "./characters";
import {
  dailyGoalFor,
  dayIdFor,
  isDateStr,
  mulberry32,
  seedForDay,
  type DailyGoal,
  type RunMode,
} from "./daily";
import {
  BOSS,
  GAME_HEIGHT,
  GAME_WIDTH,
  MAX_SHIELD_CHARGES,
  METEORS,
  PLAYER,
  POWERUP_DROP,
  POWERUPS,
  RAPID_DURATION_MS,
  SCORE,
  SPAWN,
  WEAPONS,
  XP,
  hpForLevel,
  spawnIntervalForLevel,
  speedFactorForLevel,
  xpForLevel,
  type MeteorType,
  type PowerUpType,
  type WeaponId,
} from "./config";
import {
  baseStats,
  rollUpgradeOptions,
  UPGRADES,
  type PlayerStats,
  type UpgradeDef,
} from "./upgrades";

type RunState = "idle" | "playing" | "levelup" | "paused" | "over";

interface MeteorData {
  id: number;
  type: MeteorType;
  hp: number;
  maxHp: number;
  score: number;
  damage: number;
  wobbleAmp: number;
  wobbleFreq: number;
  wobblePhase: number;
  baseVy: number;
  radius: number;
  // Phase 6 fix: set the moment a meteor starts dying. destroyMeteor
  // runs m.destroy() at the END (after the plasma-explosion loop), so
  // without this flag a meteor mid-destruction still looks alive and
  // its own splash (or a neighbour's) re-kills it: destroyMeteor
  // re-entered itself, counted score/destroyed/XP again, and two
  // meteors within splash range recursed into each other until the
  // stack overflowed ("Maximum call stack size exceeded") and the
  // frame loop wedged forever. See NOTES.md Phase 6.
  dying: boolean;
}

interface BossMeta {
  hp: number;
  maxHp: number;
  phase: 1 | 2;
  shotTimer: number;
  spawnTimer: number;
  t: number;
  index: number;
  enragedShown: boolean;
}

const BEST_KEY = "meteor-rush-best";

function rockPoints(
  rand: () => number,
  radius: number,
  points: number,
): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2;
    const r = radius * (0.72 + rand() * 0.45);
    out.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return out;
}

export class GameScene extends Phaser.Scene {
  private state: RunState = "idle";
  private player!: Phaser.Physics.Arcade.Image;
  private bullets!: Phaser.Physics.Arcade.Group;
  private meteors!: Phaser.Physics.Arcade.Group;
  private powerups!: Phaser.Physics.Arcade.Group;
  private enemyBullets!: Phaser.Physics.Arcade.Group;
  private hp: number = PLAYER.maxHp;
  private score: number = 0;
  private timeSec = 0;
  private destroyed = 0;
  private spawnTimer = 0;
  private invulnUntil = 0;
  private flashUntil = 0;
  private trailTimer = 0;
  private hudTimer = 0;
  private elapsed = 0;
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private keyW!: Phaser.Input.Keyboard.Key;
  private keyS!: Phaser.Input.Keyboard.Key;
  // Phase 6: Left/Right arrows + A/D move the player forward/back.
  private keyA!: Phaser.Input.Keyboard.Key;
  private keyD!: Phaser.Input.Keyboard.Key;
  private pointerTargetY: number | null = null;
  // Phase 6: horizontal drag target (null = no drag active).
  private pointerTargetX: number | null = null;
  private hpGraphics!: Phaser.GameObjects.Graphics;
  private explosion!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private trail!: Phaser.GameObjects.Particles.ParticleEmitter;
  private starFar!: Phaser.GameObjects.TileSprite;
  private starNear!: Phaser.GameObjects.TileSprite;
  private nebulas: Phaser.GameObjects.Image[] = [];
  private overEmitted = false;
  // Debug bisect flags (test-only, via URL query): ?fx=0 disables particles /
  // floating texts / flashes / shake; ?bg=0 disables parallax layers.
  private noFx = false;
  private noBg = false;
  // ---------- Phase 2 state ----------
  private stats: PlayerStats = baseStats();
  private xp = 0;
  private level = 1;
  private xpNext = xpForLevel(1);
  private levelUpQueue = 0;
  private currentOptions: UpgradeDef[] = [];
  private weaponTimers: Partial<Record<WeaponId, number>> = {};
  private rapidUntil = 0;
  private nextMeteorId = 1;
  // Phase 6: total power-ups dropped this run (random drops + boss
  // drops), exposed in __MR__.state() for the rare-drops test.
  private powerupDrops = 0;
  // Phase 6: live arena size + derived clamps (set in create()).
  // Desktop boots 1280x720, portrait phones 720x1280 (boot.ts).
  private arenaW: number = GAME_WIDTH;
  private arenaH: number = GAME_HEIGHT;
  private playMinY: number = PLAYER.minY;
  private playMaxY: number = PLAYER.maxY;
  private spawnMinY: number = SPAWN.minY;
  private spawnMaxY: number = SPAWN.maxY;
  // Phase 6: on-screen up/down buttons (portrait phones). -1 = up,
  // 1 = down, 0 = released. Set from boot.setTouchMove().
  touchMove: -1 | 0 | 1 = 0;
  private boss: Phaser.Physics.Arcade.Image | null = null;
  private bossTimer: number = BOSS.firstAtSec;
  private bossIndex = 0;
  private engineGlow!: Phaser.GameObjects.Image;
  private shieldRing!: Phaser.GameObjects.Arc;
  private baseScaleX = 1;
  private baseScaleY = 1;
  private swayTween: Phaser.Tweens.Tween | null = null;
  // ---------- Phase 3 state ----------
  private characterId: CharacterId = "astra";
  private muzzleX: number = PLAYER.muzzleX;
  private muzzleY: number = PLAYER.muzzleY;
  private ultCharge = 0;
  private ultCooldownUntil = 0;
  private ultBarrageUntil = 0;
  private ultBarrageAcc = 0;
  private ultReadyAnnounced = false;
  private aegisUntil = 0;
  private aegisRing!: Phaser.GameObjects.Arc;
  // ---------- Phase 4 state ----------
  private mode: RunMode = "classic";
  private dailyId: string | null = null;
  private dailyGoal: DailyGoal | null = null;
  private dailyDone = false;
  private dailyRand: () => number = Math.random;
  /** Test override (?day=YYYY-MM-DD): pins the daily challenge date. */
  private dayOverride: string | null = null;

  constructor() {
    super("GameScene");
  }

  preload(): void {
    for (const entry of Object.values(CHARACTER_ASSETS)) {
      this.load.image(entry.key, entry.src);
    }
  }

  create(): void {
    const q = new URLSearchParams(window.location.search);
    this.noFx = q.get("fx") === "0";
    this.noBg = q.get("bg") === "0";
    // Phase 6: live arena size. Desktop boots 1280x720, portrait
    // phones boot 720x1280 (see boot.ts). Every position below derives
    // from these two numbers, never from the GAME_WIDTH/GAME_HEIGHT
    // constants, so both orientations play the same game. Landscape
    // values come out identical to the old constants (playMaxY 664,
    // spawnMaxY 668 at height 720).
    this.arenaW = this.scale.width;
    this.arenaH = this.scale.height;
    this.playMinY = PLAYER.minY;
    this.playMaxY = this.arenaH - 56;
    this.spawnMinY = SPAWN.minY;
    this.spawnMaxY = this.arenaH - 52;
    // Phase 4: ?day= pins the daily challenge (tests use it to compare
    // two dates; real play always uses today). The param is a raw date.
    const dayParam = q.get("day");
    this.dayOverride = dayParam && isDateStr(dayParam) ? `METEOR-${dayParam}` : null;
    this.makeTextures();
    this.buildBackground();

    this.bullets = this.physics.add.group();
    this.meteors = this.physics.add.group();
    this.powerups = this.physics.add.group();
    this.enemyBullets = this.physics.add.group();
    this.hpGraphics = this.add.graphics().setDepth(6);

    this.player = this.physics.add
      .image(PLAYER.x, this.arenaH / 2, CHARACTER_ASSETS.astra.key)
      .setDepth(5);
    this.player.setDisplaySize(
      (PLAYER.displayHeight * 1280) / 1744,
      PLAYER.displayHeight,
    );
    this.player.setCircle(PLAYER.bodyRadius, PLAYER.bodyOffsetX, PLAYER.bodyOffsetY);
    this.player.setImmovable(true);
    this.player.setVisible(false);
    (this.player.body as Phaser.Physics.Arcade.Body).enable = false;
    this.baseScaleX = this.player.scaleX;
    this.baseScaleY = this.player.scaleY;

    // Phase 2: engine glow behind Astra (flying feel) + shield ring.
    // Phase 6: offsets and sizes scaled with the smaller sprite
    // (96/124 = 0.774): glow -33/+17 -> -26/+13, scale 0.53 -> 0.41.
    this.engineGlow = this.add
      .image(PLAYER.x - 26, this.arenaH / 2 + 13, "glow")
      .setDepth(4)
      .setTint(0x35e0ff)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setScale(0.41)
      .setAlpha(0.55)
      .setVisible(false);
    this.shieldRing = this.add
      .circle(PLAYER.x, this.arenaH / 2, 56)
      .setStrokeStyle(3, 0x45f3ff, 0.9)
      .setDepth(6)
      .setVisible(false);
    // Phase 3: Aegis Shield ring (Zero's ult) — same shape, bigger, gold.
    this.aegisRing = this.add
      .circle(PLAYER.x, this.arenaH / 2, 65)
      .setStrokeStyle(4, 0x9fd8ff, 0.95)
      .setDepth(6)
      .setVisible(false);
    // Breathing: subtle scale sway so Astra never reads as a static image.
    // One persistent tween (cheap); stopped on death, restarted on new run.
    this.swayTween = this.tweens.add({
      targets: this.player,
      scaleY: this.baseScaleY * 1.03,
      duration: 900,
      yoyo: true,
      repeat: -1,
      ease: "Sine.inOut",
    });

    // Particles.
    this.explosion = this.add.particles(0, 0, "dot", {
      speed: { min: 60, max: 380 },
      angle: { min: 0, max: 360 },
      scale: { start: 1.6, end: 0 },
      lifespan: { min: 300, max: 750 },
      tint: [0xffd166, 0xff7a3c, 0xff4d6d, 0x35e0ff, 0xffffff],
      blendMode: "ADD",
      emitting: false,
    }).setDepth(8);
    this.sparks = this.add.particles(0, 0, "dot", {
      speed: { min: 80, max: 320 },
      lifespan: 260,
      scale: { start: 1.1, end: 0 },
      tint: [0x45f3ff, 0xffffff, 0xffd166],
      blendMode: "ADD",
      emitting: false,
    }).setDepth(8);
    this.trail = this.add.particles(0, 0, "dot", {
      speed: { min: 10, max: 60 },
      lifespan: 420,
      scale: { start: 0.9, end: 0 },
      tint: [0x45f3ff, 0x9d62ff],
      blendMode: "ADD",
      emitting: false,
    }).setDepth(4);

    // Collisions.
    this.physics.add.overlap(
      this.bullets,
      this.meteors,
      (b, m) => this.onBulletHit(b as Phaser.Physics.Arcade.Image, m as Phaser.Physics.Arcade.Image),
    );
    this.physics.add.overlap(
      this.player,
      this.meteors,
      (p, m) => this.onPlayerHit(p as Phaser.Physics.Arcade.Image, m as Phaser.Physics.Arcade.Image),
    );
    // Phase 2: bullets vs boss, player vs boss / enemy shots / power-ups.
    this.physics.add.overlap(
      this.bullets,
      this.enemyBullets,
      (b, e) => this.onBulletVsEnemyShot(b as Phaser.Physics.Arcade.Image, e as Phaser.Physics.Arcade.Image),
    );
    this.physics.add.overlap(
      this.player,
      this.enemyBullets,
      (p, e) => this.onEnemyShotHit(e as Phaser.Physics.Arcade.Image),
    );
    this.physics.add.overlap(
      this.player,
      this.powerups,
      (p, u) => this.collectPowerup(u as Phaser.Physics.Arcade.Image),
    );

    // Input.
    this.cursors = this.input.keyboard!.createCursorKeys();
    this.keyW = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.W);
    this.keyS = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.S);
    // Phase 6: A/D + Left/Right arrows move forward/back (see updatePlayer).
    this.keyA = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.A);
    this.keyD = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.D);
    // Phase 3: Space fires the ultimate (guarded inside fireUltimate).
    this.input.keyboard!.on("keydown-SPACE", () => {
      this.fireUltimate();
    });
    this.input.on("pointerdown", (p: Phaser.Input.Pointer) => {
      if (this.state === "playing") {
        this.pointerTargetY = p.y;
        this.pointerTargetX = p.x;
      }
    });
    this.input.on("pointermove", (p: Phaser.Input.Pointer) => {
      if (this.state === "playing" && p.isDown) {
        this.pointerTargetY = p.y;
        this.pointerTargetX = p.x;
      }
    });
    this.input.on("pointerup", () => {
      this.pointerTargetY = null;
      this.pointerTargetX = null;
    });

    // Test / debug hook (used by the Playwright suite only).
    // IMPORTANT: every method must return only small plain data (or
    // undefined). Returning a Phaser GameObject would make Playwright/CDP
    // try to serialize the whole game graph (circular refs to scene,
    // textures, renderer) and wedge the renderer out of memory.
    (window as unknown as { __MR__: unknown }).__MR__ = {
      scene: this,
      state: () => ({
        state: this.state,
        hp: this.hp,
        score: Math.floor(this.score),
        timeSec: this.timeSec,
        destroyed: this.destroyed,
        meteors: this.meteors.getLength(),
        bullets: this.bullets.getLength(),
        // Phase 5: total meteors spawned this run (for the spawn-rate test).
        spawned: this.nextMeteorId - 1,
        // Phase 6: total power-ups dropped this run (for the rare-drops test).
        powerupsDropped: this.powerupDrops,
        playerY: this.player.y,
        playerX: this.player.x,
        // Phase 3:
        character: this.characterId,
        ult: {
          charge: Math.floor(this.ultCharge),
          ready: this.ultCharge >= 100 && this.time.now >= this.ultCooldownUntil,
          cooldownMs: Math.max(0, this.ultCooldownUntil - this.time.now),
          barrageMs: Math.max(0, this.ultBarrageUntil - this.time.now),
          aegisMs: Math.max(0, this.aegisUntil - this.time.now),
        },
        audio: { muted: sfx.muted, played: sfx.played },
        // Phase 4:
        mode: this.mode,
        daily: this.dailyGoal
          ? {
              dayId: this.dailyId,
              goalType: this.dailyGoal.type,
              goalLabel: this.dailyGoal.label,
              target: this.dailyGoal.target,
              progress: this.dailyProgress(),
              done: this.dailyDone,
            }
          : null,
        // Phase 2:
        level: this.level,
        xp: Math.floor(this.xp),
        xpNext: this.xpNext,
        maxHp: this.stats.maxHp,
        shieldCharges: this.stats.shieldCharges,
        stats: {
          fireIntervalMs: this.stats.fireIntervalMs,
          damage: this.stats.damage,
          bulletSpeed: this.stats.bulletSpeed,
          critChance: this.stats.critChance,
          critMultiplier: this.stats.critMultiplier,
          projectiles: this.stats.projectiles,
          magnetRadius: this.stats.magnetRadius,
          xpBonus: this.stats.xpBonus,
          plasmaExplosion: this.stats.plasmaExplosion,
          homingStrength: this.stats.homingStrength,
        },
        weapons: [...this.stats.weapons],
        projectiles: this.stats.projectiles,
        fireIntervalMs: this.stats.fireIntervalMs,
        damage: this.stats.damage,
        rapidActive: this.time.now < this.rapidUntil,
        invulnerable: this.time.now < this.invulnUntil,
        powerups: this.powerups.getLength(),
        enemyBullets: this.enemyBullets.getLength(),
        boss: this.boss
          ? {
              hp: Math.ceil((this.boss.getData("meta") as BossMeta).hp),
              maxHp: (this.boss.getData("meta") as BossMeta).maxHp,
              phase: (this.boss.getData("meta") as BossMeta).phase,
            }
          : null,
      }),
      spawn: (type: MeteorType, y?: number, x?: number) => {
        const m = this.spawnMeteor(type, x ?? this.arenaW - 80, y);
        return m ? { ok: true, type, x: Math.round(m.x), y: Math.round(m.y) } : null;
      },
      // Phase 5 debug hooks (plain data only, same as state()).
      // bullets: live bullet positions, for the bullet-reach test.
      // meteors: live meteors with id/hp, for the hits-to-kill test.
      bullets: () =>
        this.bullets.getChildren().map((b) => {
          const img = b as Phaser.GameObjects.Image;
          return { x: Math.round(img.x), y: Math.round(img.y) };
        }),
      meteors: () =>
        this.meteors
          .getChildren()
          .map((c) => {
            const img = c as Phaser.Physics.Arcade.Image;
            const meta = img.getData("meta") as MeteorData | undefined;
            if (!meta) return null;
            return { id: meta.id, type: meta.type, x: Math.round(img.x), y: Math.round(img.y), hp: meta.hp, maxHp: meta.maxHp, radius: meta.radius, vx: Math.round(img.body?.velocity.x ?? 0) };
          })
          .filter((m): m is NonNullable<typeof m> => m !== null),
      // Jump the run to a level (tests only): sets level + XP curve,
      // no level-up modal. Real play still levels up through XP.
      setLevel: (n: number) => {
        this.level = Math.max(1, Math.floor(n));
        this.xp = 0;
        this.xpNext = xpForLevel(this.level);
        this.pushHud();
        return { level: this.level };
      },
      setHp: (n: number) => {
        this.hp = n;
      },
      start: (charId?: CharacterId) => this.startRun(charId),
      // Phase 7 debug hook: resume the run after game over (same
      // code path as the paid Continue button, minus the tx).
      resume: () => this.resumeRun(),
      // Phase 7.2 debug hooks (same code paths as Esc / the pause
      // button / the pause overlay).
      pause: () => this.pauseGame(),
      unpause: () => this.resumeGame(),
      abandon: () => this.abandonRun(),
      // Phase 3 debug hooks (same code paths as real play):
      fireUlt: () => this.fireUltimate(),
      setUltCharge: (n: number) => {
        this.ultCharge = Math.max(0, Math.min(100, n));
        this.pushHud();
        return { ok: true, charge: this.ultCharge };
      },
      // Phase 2 debug hooks (same code paths as real play):
      grantXp: (n: number) => {
        this.addXp(n);
        return { level: this.level, xp: Math.floor(this.xp), queue: this.levelUpQueue };
      },
      options: () => this.currentOptions.map((o) => o.id),
      applyUpgrade: (id: string) => {
        this.applyUpgrade(id);
        return { level: this.level, weapons: [...this.stats.weapons] };
      },
      // Phase 6 debug hook: apply an upgrade straight to the stats,
      // without a modal. applyUpgrade() above is the modal-card path
      // and no-ops outside a level-up, so a test that needs a typical
      // level-10 loadout uses this one instead.
      giveUpgrade: (id: string) => {
        const def = UPGRADES.find((u) => u.id === id);
        if (!def) return { ok: false };
        def.apply(this.stats);
        this.pushHud();
        return { ok: true, damage: this.stats.damage, projectiles: this.stats.projectiles };
      },
      spawnPowerup: (type: PowerUpType, x?: number, y?: number) => {
        const p = this.spawnPowerup(type, x ?? this.player.x + 120, y ?? this.player.y);
        return p ? { ok: true, type, x: Math.round(p.x), y: Math.round(p.y) } : null;
      },
      spawnBoss: () => {
        const b = this.spawnBoss();
        return b ? { ok: true, hp: (b.getData("meta") as BossMeta).hp } : null;
      },
      setBossHp: (n: number) => {
        if (!this.boss) return false;
        const meta = this.boss.getData("meta") as BossMeta;
        meta.hp = n;
        this.boss.setData("meta", meta);
        this.pushHud();
        return true;
      },
      // Phase 4 debug hook: plain data only, same as state().
      daily: () => ({
        mode: this.mode,
        dayId: this.dailyId,
        goal: this.dailyGoal
          ? { type: this.dailyGoal.type, target: this.dailyGoal.target, label: this.dailyGoal.label }
          : null,
      }),
    };
  }

  // ---------- public API (called from React) ----------

  /** Apply a level-up card chosen in the React modal. */
  applyUpgrade(id: string): void {
    if (this.state !== "levelup") return;
    const def = this.currentOptions.find((o) => o.id === id);
    if (!def) return;
    def.apply(this.stats);
    if (id === "hpRecovery") {
      this.hp = Math.min(this.stats.maxHp, this.hp + 30);
    }
    this.levelUpQueue -= 1;
    this.pushHud();
    if (this.levelUpQueue > 0) {
      this.openLevelUp();
    } else {
      this.currentOptions = [];
      emitLevelUp(null);
      this.state = "playing";
      // Phase 6: resume the physics world the modal paused.
      this.physics.world.resume();
    }
  }

  startRun(charId: CharacterId = "astra", mode: RunMode = "classic"): void {
    // Phase 6: a fresh run always starts with live physics, even if
    // a previous run ended while the level-up modal had it paused.
    this.physics.world.resume();
    this.bullets.clear(true, true);
    this.meteors.clear(true, true);
    this.powerups.clear(true, true);
    this.enemyBullets.clear(true, true);
    if (this.boss) {
      this.boss.destroy();
      this.boss = null;
    }
    // Phase 3: swap in the picked character (art + base stats + muzzle).
    const def = CHARACTERS[charId];
    this.characterId = charId;
    this.player.setTexture(def.texture);
    this.engineGlow.setTint(def.glowColor);
    this.muzzleX = def.muzzleX;
    this.muzzleY = def.muzzleY;
    this.ultCharge = 0;
    this.ultCooldownUntil = 0;
    this.ultBarrageUntil = 0;
    this.ultBarrageAcc = 0;
    this.ultReadyAnnounced = false;
    this.aegisUntil = 0;
    this.aegisRing.setVisible(false);
    // Phase 4: daily mode pins the day + goal + meteor pattern.
    this.mode = mode;
    if (mode === "daily") {
      this.dailyId = this.dayOverride ?? dayIdFor(new Date());
      this.dailyGoal = dailyGoalFor(this.dailyId);
      this.dailyRand = mulberry32(seedForDay(this.dailyId));
      this.dailyDone = false;
    } else {
      this.dailyId = null;
      this.dailyGoal = null;
      this.dailyDone = false;
      this.dailyRand = Math.random;
    }
    this.hp = def.maxHp;
    this.score = 0;
    this.timeSec = 0;
    this.destroyed = 0;
    this.powerupDrops = 0;
    this.elapsed = 0;
    this.spawnTimer = 0.6;
    this.invulnUntil = 0;
    this.overEmitted = false;
    // Phase 2 reset.
    this.stats = baseStats(charId);
    this.xp = 0;
    this.level = 1;
    this.xpNext = xpForLevel(1);
    this.levelUpQueue = 0;
    this.currentOptions = [];
    this.weaponTimers = {};
    this.rapidUntil = 0;
    this.bossTimer = BOSS.firstAtSec;
    this.bossIndex = 0;
    emitLevelUp(null);
    this.player.setVisible(true);
    this.player.setPosition(PLAYER.x, this.arenaH / 2);
    this.player.clearTint();
    this.player.setAlpha(1);
    this.player.setAngle(0);
    this.player.setScale(this.baseScaleX, this.baseScaleY);
    this.swayTween?.restart();
    this.engineGlow.setVisible(true);
    (this.player.body as Phaser.Physics.Arcade.Body).enable = true;
    this.state = "playing";
    this.pushHud();
  }

  // ---------- Phase 7: continue after game over ----------
  /**
   * Resume the run that just ended, at the same level, with full HP.
   * Called from React only after a PayContinue tx (10 GNOT) lands on
   * chain. Score, level, XP, weapons and upgrades are kept; the
   * field is cleared and the player gets 2s of breathing room. The
   * boss, if one was alive, stays where it was.
   */
  resumeRun(): boolean {
    if (this.state !== "over") return false;
    this.physics.world.resume();
    this.bullets.clear(true, true);
    this.meteors.clear(true, true);
    this.enemyBullets.clear(true, true);
    this.powerups.clear(true, true);
    this.levelUpQueue = 0;
    this.currentOptions = [];
    emitLevelUp(null);
    this.hp = this.stats.maxHp;
    this.overEmitted = false;
    this.invulnUntil = this.time.now + 2000;
    this.player.setVisible(true);
    this.player.setPosition(PLAYER.x, this.arenaH / 2);
    this.player.clearTint();
    this.player.setAlpha(1);
    this.player.setAngle(0);
    this.player.setScale(this.baseScaleX, this.baseScaleY);
    this.swayTween?.restart();
    this.engineGlow.setVisible(true);
    (this.player.body as Phaser.Physics.Arcade.Body).enable = true;
    this.state = "playing";
    this.pushHud();
    return true;
  }

  // ---------- Phase 7.2: pause / quit ----------
  /**
   * Pause the run. Only from "playing": the level-up modal is already
   * a pause, and a dead run has nothing to freeze. Freezes the
   * physics world, the clock and the tweens, so nothing moves, no
   * timer fires and the score stops creeping while the overlay is up.
   * The state flag alone is not enough: update() early-returns, but
   * the physics world keeps stepping on its own, so a meteor could
   * still hit the player behind the overlay.
   */
  pauseGame(): boolean {
    if (this.state !== "playing") return false;
    this.state = "paused";
    this.physics.world.pause();
    this.time.paused = true;
    this.tweens.paused = true;
    this.pushHud();
    return true;
  }

  /** Resume a paused run. Only from "paused". */
  resumeGame(): boolean {
    if (this.state !== "paused") return false;
    this.state = "playing";
    this.physics.world.resume();
    this.time.paused = false;
    this.tweens.paused = false;
    this.pushHud();
    return true;
  }

  /**
   * Quit the run from the pause overlay. The score is lost on
   * purpose: this deliberately skips die(), so no game-over event
   * fires, nothing is written to the local board or the best score,
   * and nothing is offered to the chain. Safe from "paused" (the
   * normal path) and from "playing" (defense in depth).
   */
  abandonRun(): void {
    if (this.state !== "paused" && this.state !== "playing") return;
    this.physics.world.resume();
    this.time.paused = false;
    this.tweens.paused = false;
    this.bullets.clear(true, true);
    this.meteors.clear(true, true);
    this.powerups.clear(true, true);
    this.enemyBullets.clear(true, true);
    if (this.boss) {
      this.boss.destroy();
      this.boss = null;
    }
    this.levelUpQueue = 0;
    this.currentOptions = [];
    emitLevelUp(null);
    this.player.setVisible(false);
    this.engineGlow.setVisible(false);
    this.shieldRing.setVisible(false);
    this.aegisRing.setVisible(false);
    this.state = "idle";
    this.pushHud();
  }

  // ---------- textures (procedural) ----------

  private makeTextures(): void {
    // Sky gradient.
    const sky = this.textures.createCanvas("sky", this.arenaW, this.arenaH)!;
    const sctx = sky.getContext();
    const grad = sctx.createLinearGradient(0, 0, 0, this.arenaH);
    grad.addColorStop(0, "#05070f");
    grad.addColorStop(0.55, "#0a0e27");
    grad.addColorStop(1, "#141033");
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, this.arenaW, this.arenaH);
    sky.refresh();

    // Star tile (far + near share the texture, different scale/alpha).
    const star = this.textures.createCanvas("stars", 256, 256)!;
    const xctx = star.getContext();
    for (let i = 0; i < 46; i++) {
      const r = Math.random();
      xctx.fillStyle = r > 0.85 ? "#9fd8ff" : "#ffffff";
      xctx.globalAlpha = 0.35 + Math.random() * 0.65;
      const s = r > 0.9 ? 2.4 : 1.4;
      xctx.fillRect(Math.random() * 256, Math.random() * 256, s, s);
    }
    star.refresh();

    // Soft nebula blob.
    const neb = this.textures.createCanvas("nebula", 256, 256)!;
    const nctx = neb.getContext();
    for (let i = 10; i >= 1; i--) {
      nctx.fillStyle = `rgba(120, 90, 255, ${0.05 * (11 - i) * 0.16})`;
      nctx.beginPath();
      nctx.arc(128, 128, (i / 10) * 126, 0, Math.PI * 2);
      nctx.fill();
    }
    neb.refresh();

    // Particle dot.
    const dot = this.textures.createCanvas("dot", 16, 16)!;
    const dctx = dot.getContext();
    const rg = dctx.createRadialGradient(8, 8, 0, 8, 8, 8);
    rg.addColorStop(0, "rgba(255,255,255,1)");
    rg.addColorStop(1, "rgba(255,255,255,0)");
    dctx.fillStyle = rg;
    dctx.fillRect(0, 0, 16, 16);
    dot.refresh();

    // Glow (muzzle flash / energy aura).
    const glow = this.textures.createCanvas("glow", 64, 64)!;
    const gctx = glow.getContext();
    const gg = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gg.addColorStop(0, "rgba(255,255,255,0.95)");
    gg.addColorStop(0.4, "rgba(120,220,255,0.55)");
    gg.addColorStop(1, "rgba(120,220,255,0)");
    gctx.fillStyle = gg;
    gctx.fillRect(0, 0, 64, 64);
    glow.refresh();

    // Meteors: irregular rock polygons.
    this.makeRockTexture("meteor-small", METEORS.small.radius, "#8a6f5c", "#5d4a3e");
    this.makeRockTexture("meteor-heavy", METEORS.heavy.radius, "#7a5f52", "#4e3d33");
    this.makeRockTexture("meteor-energy", METEORS.energy.radius, "#6f5a72", "#453550");

    // Energy bullet: elongated capsule, cyan-white core with glow (48x16).
    const b = this.textures.createCanvas("bullet", 48, 16)!;
    const bctx = b.getContext();
    const bg = bctx.createLinearGradient(0, 0, 48, 0);
    bg.addColorStop(0, "rgba(69,243,255,0)");
    bg.addColorStop(0.45, "rgba(69,243,255,0.9)");
    bg.addColorStop(1, "rgba(255,255,255,1)");
    bctx.fillStyle = bg;
    bctx.beginPath();
    bctx.roundRect(0, 3, 48, 10, 5);
    bctx.fill();
    bctx.fillStyle = "rgba(255,255,255,0.95)";
    bctx.beginPath();
    bctx.roundRect(26, 5, 22, 6, 3);
    bctx.fill();
    b.refresh();

    // Phase 2 weapon projectiles.
    // Plasma beam: fat violet-cyan bolt (64x26).
    const pb = this.textures.createCanvas("plasma-bolt", 64, 26)!;
    const pctx = pb.getContext();
    const pg = pctx.createLinearGradient(0, 0, 64, 0);
    pg.addColorStop(0, "rgba(157,98,255,0)");
    pg.addColorStop(0.5, "rgba(157,98,255,0.95)");
    pg.addColorStop(1, "rgba(255,255,255,1)");
    pctx.fillStyle = pg;
    pctx.beginPath();
    pctx.roundRect(0, 4, 64, 18, 9);
    pctx.fill();
    pctx.fillStyle = "rgba(255,255,255,0.95)";
    pctx.beginPath();
    pctx.roundRect(30, 9, 32, 8, 4);
    pctx.fill();
    pb.refresh();

    // Homing missile: small rocket with fins (30x14).
    const mi = this.textures.createCanvas("missile", 30, 14)!;
    const mctx = mi.getContext();
    mctx.fillStyle = "#e8f6ff";
    mctx.beginPath();
    mctx.moveTo(30, 7);
    mctx.lineTo(16, 1);
    mctx.lineTo(4, 2);
    mctx.lineTo(4, 12);
    mctx.lineTo(16, 13);
    mctx.closePath();
    mctx.fill();
    mctx.fillStyle = "#ff7a3c";
    mctx.beginPath();
    mctx.moveTo(4, 4);
    mctx.lineTo(0, 7);
    mctx.lineTo(4, 10);
    mctx.closePath();
    mctx.fill();
    mctx.fillStyle = "#19c2b8";
    mctx.fillRect(14, 5, 8, 4);
    mi.refresh();

    // Laser bolt: thin bright beam (72x8).
    const lb = this.textures.createCanvas("laser-bolt", 72, 8)!;
    const lctx = lb.getContext();
    lctx.fillStyle = "rgba(69,243,255,0.9)";
    lctx.fillRect(0, 1, 72, 6);
    lctx.fillStyle = "rgba(255,255,255,1)";
    lctx.fillRect(8, 2, 64, 4);
    lb.refresh();

    // Explosive shell: orange orb with rim (26x26).
    const sh = this.textures.createCanvas("shell", 26, 26)!;
    const shctx = sh.getContext();
    const shg = shctx.createRadialGradient(13, 13, 1, 13, 13, 13);
    shg.addColorStop(0, "#fff3c4");
    shg.addColorStop(0.55, "#ff9a3c");
    shg.addColorStop(1, "#c2410c");
    shctx.fillStyle = shg;
    shctx.beginPath();
    shctx.arc(13, 13, 12, 0, Math.PI * 2);
    shctx.fill();
    sh.refresh();

    // Enemy orb (boss shots): magenta glow (20x20).
    const eo = this.textures.createCanvas("enemy-orb", 20, 20)!;
    const ectx = eo.getContext();
    const eg = ectx.createRadialGradient(10, 10, 1, 10, 10, 10);
    eg.addColorStop(0, "#ffffff");
    eg.addColorStop(0.4, "#ff4dd8");
    eg.addColorStop(1, "rgba(255,77,216,0)");
    ectx.fillStyle = eg;
    ectx.beginPath();
    ectx.arc(10, 10, 10, 0, Math.PI * 2);
    ectx.fill();
    eo.refresh();

    // Power-up icons (48x48 each).
    // Shield: cyan shield outline + inner glow.
    const ps = this.textures.createCanvas("power-shield", 48, 48)!;
    const sctx2 = ps.getContext();
    sctx2.fillStyle = "rgba(8,20,40,0.85)";
    sctx2.beginPath();
    sctx2.arc(24, 24, 22, 0, Math.PI * 2);
    sctx2.fill();
    sctx2.strokeStyle = "#45f3ff";
    sctx2.lineWidth = 3;
    sctx2.beginPath();
    sctx2.moveTo(24, 8);
    sctx2.lineTo(36, 13);
    sctx2.lineTo(36, 25);
    sctx2.quadraticCurveTo(36, 35, 24, 40);
    sctx2.quadraticCurveTo(12, 35, 12, 25);
    sctx2.lineTo(12, 13);
    sctx2.closePath();
    sctx2.stroke();
    sctx2.fillStyle = "#bfefff";
    sctx2.font = "bold 20px sans-serif";
    sctx2.textAlign = "center";
    sctx2.textBaseline = "middle";
    sctx2.fillText("S", 24, 25);
    ps.refresh();

    // HP: green cross.
    const ph = this.textures.createCanvas("power-hp", 48, 48)!;
    const hctx = ph.getContext();
    hctx.fillStyle = "rgba(8,20,40,0.85)";
    hctx.beginPath();
    hctx.arc(24, 24, 22, 0, Math.PI * 2);
    hctx.fill();
    hctx.strokeStyle = "#4ade80";
    hctx.lineWidth = 3;
    hctx.beginPath();
    hctx.arc(24, 24, 22, 0, Math.PI * 2);
    hctx.stroke();
    hctx.fillStyle = "#4ade80";
    hctx.fillRect(20, 12, 8, 24);
    hctx.fillRect(12, 20, 24, 8);
    ph.refresh();

    // Rapid: yellow lightning bolt.
    const pr = this.textures.createCanvas("power-rapid", 48, 48)!;
    const rctx = pr.getContext();
    rctx.fillStyle = "rgba(8,20,40,0.85)";
    rctx.beginPath();
    rctx.arc(24, 24, 22, 0, Math.PI * 2);
    rctx.fill();
    rctx.strokeStyle = "#ffd166";
    rctx.lineWidth = 3;
    rctx.beginPath();
    rctx.arc(24, 24, 22, 0, Math.PI * 2);
    rctx.stroke();
    rctx.fillStyle = "#ffd166";
    rctx.beginPath();
    rctx.moveTo(28, 8);
    rctx.lineTo(15, 27);
    rctx.lineTo(22, 27);
    rctx.lineTo(19, 40);
    rctx.lineTo(33, 21);
    rctx.lineTo(25, 21);
    rctx.closePath();
    rctx.fill();
    pr.refresh();

    // Boss rock: big jagged meteor.
    this.makeRockTexture("meteor-boss", BOSS.radius, "#8a4a3c", "#4a2620");
  }

  private makeRockTexture(key: string, radius: number, fill: string, dark: string): void {
    const size = Math.ceil(radius * 2 + 24);
    const g = this.add.graphics();
    const pts = rockPoints(Math.random, radius, 11);
    g.fillStyle(Phaser.Display.Color.HexStringToColor(fill).color, 1);
    g.beginPath();
    g.moveTo(pts[0].x + size / 2, pts[0].y + size / 2);
    for (const p of pts.slice(1)) g.lineTo(p.x + size / 2, p.y + size / 2);
    g.closePath();
    g.fillPath();
    // Craters.
    g.fillStyle(Phaser.Display.Color.HexStringToColor(dark).color, 0.85);
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * radius * 0.45;
      g.fillCircle(size / 2 + Math.cos(a) * d, size / 2 + Math.sin(a) * d, radius * (0.12 + Math.random() * 0.14));
    }
    // Rim highlight.
    g.lineStyle(2, 0xc9b8a6, 0.5);
    g.beginPath();
    g.moveTo(pts[0].x + size / 2, pts[0].y + size / 2);
    for (const p of pts.slice(1)) g.lineTo(p.x + size / 2, p.y + size / 2);
    g.closePath();
    g.strokePath();
    g.generateTexture(key, size, size);
    g.destroy();
  }

  private buildBackground(): void {
    this.add.image(0, 0, "sky").setOrigin(0, 0).setDepth(0);
    if (this.noBg) return;
    this.starFar = this.add.tileSprite(0, 0, this.arenaW, this.arenaH, "stars").setOrigin(0, 0).setDepth(1).setAlpha(0.55);
    this.starNear = this.add.tileSprite(0, 0, this.arenaW, this.arenaH, "stars").setOrigin(0, 0).setDepth(2).setAlpha(0.9).setTileScale(1.8, 1.8);
    const nebTints = [0x7a4dff, 0x2b6cff, 0x19c2b8];
    const nebPos = [
      { x: 300, y: 140, s: 2.4 },
      { x: 900, y: 520, s: 3.1 },
      { x: 1150, y: 180, s: 2.0 },
    ];
    for (let i = 0; i < 3; i++) {
      const n = this.add
        .image(nebPos[i].x, nebPos[i].y, "nebula")
        .setDepth(1)
        .setTint(nebTints[i])
        .setScale(nebPos[i].s)
        .setAlpha(0.5);
      this.nebulas.push(n);
    }
  }

  // ---------- update ----------

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs / 1000, 0.05);

    // Parallax always scrolls (menu backdrop too).
    if (!this.noBg) {
      this.starFar.tilePositionX += 14 * dt;
      this.starNear.tilePositionX += 46 * dt;
      for (const n of this.nebulas) {
        n.x -= 9 * dt;
        if (n.x < -320) n.x = this.arenaW + 320;
      }
    }

    if (this.state !== "playing") return;

    this.elapsed += dt;
    this.timeSec = this.elapsed;
    this.score += SCORE.survivalPerSecond * dt;

    this.updatePlayer(dt);
    this.updateWeapon(dt);
    this.updateSpawner(dt);
    this.updateMeteors(dt);
    this.updateBullets(dt);
    this.updatePowerups(dt);
    this.updateBoss(dt);
    this.updateTrail(dt);
    // Phase 4: daily goal check (cheap, runs once per frame).
    this.checkDailyGoal();

    // Phase 2: engine glow + shield ring follow Astra.
    if (this.engineGlow.visible) {
      this.engineGlow.setPosition(this.player.x - 26, this.player.y + 13);
      const pulse = (0.6 + Math.sin(this.elapsed * 9) * 0.18) * 0.58;
      this.engineGlow.setScale(pulse).setAlpha(0.45 + Math.sin(this.elapsed * 9) * 0.15);
    }
    if (this.stats.shieldCharges > 0 && this.player.visible) {
      this.shieldRing.setVisible(true);
      this.shieldRing.setPosition(this.player.x, this.player.y);
      this.shieldRing.setAlpha(0.55 + Math.sin(this.elapsed * 4) * 0.25);
    } else {
      this.shieldRing.setVisible(false);
    }

    // Phase 3: Aegis Shield ring follows the player while it lasts.
    if (this.time.now < this.aegisUntil && this.player.visible) {
      this.aegisRing.setVisible(true);
      this.aegisRing.setPosition(this.player.x, this.player.y);
      this.aegisRing.setAlpha(0.6 + Math.sin(this.elapsed * 6) * 0.3);
    } else {
      this.aegisRing.setVisible(false);
    }

    // Invulnerability blink + hit flash expiry.
    const now = this.time.now;
    if (now < this.invulnUntil) {
      this.player.setAlpha(Math.floor(now / 90) % 2 === 0 ? 0.35 : 1);
    } else if (this.player.alpha !== 1) {
      this.player.setAlpha(1);
    }
    if (this.flashUntil > 0 && now >= this.flashUntil) {
      this.player.clearTint();
      this.flashUntil = 0;
    }

    this.drawHpBars();

    this.hudTimer += dt;
    if (this.hudTimer >= 0.1) {
      this.hudTimer = 0;
      this.pushHud();
    }
  }

  private updatePlayer(dt: number): void {
    let vy = 0;
    if (this.cursors.up.isDown || this.keyW.isDown) vy = -PLAYER.speed;
    else if (this.cursors.down.isDown || this.keyS.isDown) vy = PLAYER.speed;
    // Phase 6: on-screen up/down buttons (portrait phones). They sit
    // between keys and drag: a held button beats a stale drag target.
    else if (this.touchMove !== 0) vy = this.touchMove * PLAYER.speed;
    else if (this.pointerTargetY !== null) {
      const diff = this.pointerTargetY - this.player.y;
      if (Math.abs(diff) > 6) vy = Phaser.Math.Clamp(diff * 8, -PLAYER.speed * 1.3, PLAYER.speed * 1.3);
    }
    this.player.y = Phaser.Math.Clamp(this.player.y + vy * dt, this.playMinY, this.playMaxY);

    // Phase 6: forward/back movement. Left/Right arrows or A/D, plus
    // horizontal drag. Same speed as vertical. The clamp [120, 280]
    // keeps the player on the left side; bullets still fire right
    // from wherever she stands.
    let vx = 0;
    if (this.cursors.left.isDown || this.keyA.isDown) vx = -PLAYER.speed;
    else if (this.cursors.right.isDown || this.keyD.isDown) vx = PLAYER.speed;
    else if (this.pointerTargetX !== null) {
      const diff = this.pointerTargetX - this.player.x;
      if (Math.abs(diff) > 6) vx = Phaser.Math.Clamp(diff * 8, -PLAYER.speed * 1.3, PLAYER.speed * 1.3);
    }
    this.player.x = Phaser.Math.Clamp(this.player.x + vx * dt, PLAYER.minX, PLAYER.maxX);

    // Procedural animation: hover bob folded into tilt (physics y stays
    // authoritative), tilt by vertical velocity, recoil handled on shoot.
    // Scale breathing runs on a persistent tween (see create()).
    const bob = Math.sin(this.elapsed * 2.2) * 3;
    this.player.setAngle(Phaser.Math.Clamp(vy * 0.03 + bob * 0.5, -18, 18));
  }

  // ---------- Phase 2: weapons ----------

  private updateWeapon(dt: number): void {
    const rapid = this.time.now < this.rapidUntil ? 0.5 : 1;
    for (const id of this.stats.weapons) {
      const timer = (this.weaponTimers[id] ?? 0) - dt;
      if (timer > 0) {
        this.weaponTimers[id] = timer;
        continue;
      }
      const interval =
        (id === "energy" ? this.stats.fireIntervalMs : WEAPONS[id].intervalMs) * rapid;
      this.weaponTimers[id] = interval / 1000;
      this.fireWeapon(id);
    }
    // Phase 3: Astra's Plasma Barrage — a stream of heavy bolts for 1.4s.
    // Phase 6: one bolt every 0.09s (was 0.11), so ~15 bolts per ult.
    if (this.time.now < this.ultBarrageUntil) {
      this.ultBarrageAcc += dt;
      if (this.ultBarrageAcc >= 0.09) {
        this.ultBarrageAcc = 0;
        this.spawnBarrageBolt();
      }
    }
  }

  private fireWeapon(id: WeaponId): void {
    const def = WEAPONS[id];
    const mx = this.player.x + this.muzzleX;
    const my = this.player.y + this.muzzleY;
    // Phase 3: the energy bullet uses the character's own size/speed.
    const size = id === "energy" ? this.stats.energyBulletSize : def.size;
    const mk = (dy: number): Phaser.Physics.Arcade.Image => {
      const bullet = this.bullets.create(mx, my + dy, def.texture) as Phaser.Physics.Arcade.Image;
      bullet.setDisplaySize(size[0], size[1]);
      bullet.setDepth(4);
      bullet.setData("kind", id);
      bullet.setData("damage", id === "energy" ? this.stats.damage : def.damage);
      if (def.pierce) bullet.setData("hits", new Set<string | number>());
      const speed = id === "energy" ? this.stats.bulletSpeed : def.bulletSpeed;
      bullet.setVelocityX(speed);
      (bullet.body as Phaser.Physics.Arcade.Body).setCircle(
        Math.min(size[0], size[1]) / 2,
        size[0] / 2 - Math.min(size[0], size[1]) / 2,
        size[1] / 2 - Math.min(size[0], size[1]) / 2,
      );
      return bullet;
    };
    if (id === "energy") {
      // Volley spread grows with Double/Triple Shot.
      const n = this.stats.projectiles;
      const offsets = n === 1 ? [0] : n === 2 ? [-14, 14] : [-26, 0, 26];
      for (const dy of offsets) mk(dy);
    } else {
      mk(0);
    }
    sfx.play("shoot");

    // Muzzle flash, sized per weapon.
    if (!this.noFx) {
      const flashScale = id === "plasma" ? 1.6 : id === "explosive" ? 1.3 : 0.9;
      const flash = this.add
        .image(mx + 10, my, "glow")
        .setDepth(6)
        .setScale(flashScale)
        .setTint(id === "plasma" ? 0xd9b8ff : id === "explosive" ? 0xffd166 : 0xbfefff)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.tweens.add({ targets: flash, alpha: 0, scale: 0.2, duration: 70, onComplete: () => flash.destroy() });
    }

    // Phase 6: the old recoil tween (x: PLAYER.x - 7, yoyo) is gone.
    // It fought the new X movement: every shot tweened the player
    // back toward x 143 no matter where she stood. Muzzle flash +
    // tilt already sell the shot; no position kick anymore.
  }

  /** Homing steering (missiles + seeker energy bullets) and boss hits. */
  private updateBullets(dt: number): void {
    for (const child of this.bullets.getChildren()) {
      const b = child as Phaser.Physics.Arcade.Image;
      const kind = b.getData("kind") as WeaponId;
      const homing =
        kind === "missile" || (kind === "energy" && this.stats.homingStrength > 0);
      if (homing) {
        const target = this.nearestTarget(b.x, b.y, 750);
        if (target) {
          const body = b.body as Phaser.Physics.Arcade.Body;
          const cur = Math.atan2(body.velocity.y, body.velocity.x);
          const want = Math.atan2(target.y - b.y, target.x - b.x);
          let diff = want - cur;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const turn = (kind === "missile" ? 4.2 : 2.5 * this.stats.homingStrength) * dt;
          const next = cur + Phaser.Math.Clamp(diff, -turn, turn);
          const speed = Math.hypot(body.velocity.x, body.velocity.y) || WEAPONS[kind].bulletSpeed;
          body.setVelocity(Math.cos(next) * speed, Math.sin(next) * speed);
          b.setAngle(Phaser.Math.RadToDeg(next));
        }
      }
      // Boss hit check (manual: boss is not in a group, so no collider).
      if (this.boss && this.boss.active) {
        const d = Phaser.Math.Distance.Between(b.x, b.y, this.boss.x, this.boss.y);
        if (d < BOSS.radius + 14) this.onBulletHitBoss(b);
      }
      if (b.x > this.arenaW + 60 || b.x < -80 || b.y < -60 || b.y > this.arenaH + 60) {
        b.destroy();
      }
    }
    // Enemy orb cleanup.
    for (const child of this.enemyBullets.getChildren()) {
      const e = child as Phaser.Physics.Arcade.Image;
      if (e.x < -40 || e.y < -40 || e.y > this.arenaH + 40) e.destroy();
    }
    // Boss contact with the player (manual distance check).
    if (this.boss && this.boss.active && this.state === "playing") {
      const d = Phaser.Math.Distance.Between(this.player.x, this.player.y, this.boss.x, this.boss.y);
      if (d < BOSS.radius + 34) this.onBossTouch();
    }
  }

  private nearestTarget(x: number, y: number, maxDist: number): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestD = maxDist;
    for (const child of this.meteors.getChildren()) {
      const m = child as Phaser.Physics.Arcade.Image;
      const d = Phaser.Math.Distance.Between(x, y, m.x, m.y);
      if (d < bestD) {
        bestD = d;
        best = { x: m.x, y: m.y };
      }
    }
    if (this.boss && this.boss.active) {
      const d = Phaser.Math.Distance.Between(x, y, this.boss.x, this.boss.y);
      if (d < bestD) best = { x: this.boss.x, y: this.boss.y };
    }
    return best;
  }

  // ---------- Phase 2: power-ups ----------

  private updatePowerups(dt: number): void {
    for (const child of this.powerups.getChildren()) {
      const p = child as Phaser.Physics.Arcade.Image;
      const dx = this.player.x - p.x;
      const dy = this.player.y - p.y;
      // Phase 6: dist 0 (power-up exactly on the player) made dx/dist
      // NaN and the body velocity NaN. Practically unreachable (the
      // overlap fires first), but a NaN body is a stuck object, so
      // guard it.
      const dist = Math.hypot(dx, dy) || 1;
      const body = p.body as Phaser.Physics.Arcade.Body;
      if (dist < this.stats.magnetRadius) {
        body.setVelocity((dx / dist) * 340, (dy / dist) * 340);
      } else {
        body.setVelocity(-60, 0);
      }
      if (p.x < -50) p.destroy();
    }
  }

  private spawnPowerup(type: PowerUpType, x?: number, y?: number): Phaser.Physics.Arcade.Image | null {
    if (this.state !== "playing") return null;
    this.powerupDrops += 1;
    const p = this.powerups.create(x ?? this.arenaW - 100, y ?? Phaser.Math.Between(80, this.arenaH - 80), POWERUPS[type].texture) as Phaser.Physics.Arcade.Image;
    p.setDisplaySize(44, 44);
    p.setDepth(4);
    p.setData("type", type);
    p.setVelocityX(-60);
    (p.body as Phaser.Physics.Arcade.Body).setCircle(20, 2, 2);
    this.tweens.add({ targets: p, scale: 1.15, duration: 450, yoyo: true, repeat: -1, ease: "Sine.inOut" });
    return p;
  }

  private collectPowerup(p: Phaser.Physics.Arcade.Image): void {
    if (!p.active) return;
    const type = p.getData("type") as PowerUpType;
    if (type === "shield") {
      this.stats.shieldCharges = Math.min(MAX_SHIELD_CHARGES, this.stats.shieldCharges + 1);
      if (!this.noFx) this.floatText(this.player.x + 40, this.player.y - 60, "SHIELD +1", "#45f3ff", 18);
    } else if (type === "hp") {
      this.hp = Math.min(this.stats.maxHp, this.hp + 25);
      if (!this.noFx) this.floatText(this.player.x + 40, this.player.y - 60, "+25 HP", "#4ade80", 18);
    } else {
      this.rapidUntil = this.time.now + RAPID_DURATION_MS;
      if (!this.noFx) this.floatText(this.player.x + 40, this.player.y - 60, "Rapid fire!", "#ffd166", 18);
    }
    if (!this.noFx) this.sparks.explode(10, p.x, p.y);
    p.destroy();
    sfx.play("pickup");
    this.pushHud();
  }

  // ---------- Phase 2: XP / level-ups ----------

  private addXp(n: number): void {
    if (this.state !== "playing") return;
    this.xp += n * this.stats.xpBonus;
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level += 1;
      this.xpNext = xpForLevel(this.level);
      this.levelUpQueue += 1;
    }
    if (this.levelUpQueue > 0) this.openLevelUp();
    this.pushHud();
  }

  private openLevelUp(): void {
    this.state = "levelup";
    // Phase 6 freeze hardening: pause the physics world while the
    // modal is open. Before this, bullets/meteors kept flying and
    // killing behind the modal (score/destroyed crept up, boss orbs
    // could kill the player while he was picking a card, and the
    // game-over screen then landed under a still-open modal). A modal
    // is a pause: nothing moves until a card is picked.
    this.physics.world.pause();
    sfx.play("levelup");
    this.currentOptions = rollUpgradeOptions(this.stats, 3);
    const opts: LevelUpOption[] = this.currentOptions.map((o) => ({
      id: o.id,
      name: o.name,
      desc: o.desc,
      rarity: o.rarity,
    }));
    emitLevelUp(opts);
    this.pushHud();
  }

  // ---------- Phase 2: boss ----------

  private spawnBoss(): Phaser.Physics.Arcade.Image | null {
    if (this.state !== "playing" || this.boss) return null;
    this.bossIndex += 1;
    const maxHp = BOSS.hpFor(this.bossIndex);
    const b = this.physics.add.image(this.arenaW + 140, this.arenaH / 2, "meteor-boss").setDepth(3);
    b.setDisplaySize(BOSS.radius * 2 + 16, BOSS.radius * 2 + 16);
    b.setAngularVelocity(18);
    b.setVelocityX(-45);
    b.setData("meta", {
      hp: maxHp,
      maxHp,
      phase: 1,
      shotTimer: 2,
      spawnTimer: 3,
      t: 0,
      index: this.bossIndex,
      enragedShown: false,
    } as BossMeta);
    (b.body as Phaser.Physics.Arcade.Body).setCircle(BOSS.radius, 12, 12);
    this.boss = b;
    if (!this.noFx) {
      this.floatText(this.arenaW - 260, 120, `${BOSS.name} APPROACHES`, "#ff4d6d", 26);
      this.cameras.main.shake(300, 0.012);
    }
    sfx.play("boss");
    this.pushHud();
    return b;
  }

  private updateBoss(dt: number): void {
    // Spawn timer only ticks while no boss is alive.
    if (!this.boss) {
      this.bossTimer -= dt;
      if (this.bossTimer <= 0) this.spawnBoss();
      return;
    }
    const b = this.boss;
    if (!b.active) {
      this.boss = null;
      return;
    }
    const meta = b.getData("meta") as BossMeta;
    meta.t += dt;
    // Phase 2 below half HP.
    if (meta.phase === 1 && meta.hp <= meta.maxHp * BOSS.phase2Below) {
      meta.phase = 2;
      if (!meta.enragedShown) {
        meta.enragedShown = true;
        if (!this.noFx) {
          this.floatText(b.x - 60, b.y - BOSS.radius - 30, "He's mad!", "#ff4d6d", 24);
          this.cameras.main.shake(250, 0.015);
        }
      }
    }
    // Hover: drift in, then sine patrol. Phase 2 is faster + wider.
    if (b.x > this.arenaW - 280) {
      b.setVelocityX(-45);
    } else {
      b.setVelocityX(0);
      const amp = meta.phase === 1 ? 130 : 185;
      const freq = meta.phase === 1 ? 0.8 : 1.6;
      b.y = this.arenaH / 2 + Math.sin(meta.t * freq) * amp;
    }
    // Phase 1: spawn small meteors from the boss.
    if (meta.phase === 1) {
      meta.spawnTimer -= dt;
      if (meta.spawnTimer <= 0) {
        meta.spawnTimer = 4;
        if (this.meteors.getLength() < SPAWN.maxActive) {
          const dy = Math.floor(this.rand() * 101) - 50;
          this.spawnMeteor("small", b.x - 70, Phaser.Math.Clamp(b.y + dy, 60, this.arenaH - 60));
        }
      }
    } else {
      // Phase 2: shoot enemy orbs at the player.
      meta.shotTimer -= dt;
      if (meta.shotTimer <= 0) {
        meta.shotTimer = BOSS.shotIntervalMs / 1000;
        this.fireEnemyOrb(b);
      }
    }
    b.setData("meta", meta);
  }

  private fireEnemyOrb(b: Phaser.Physics.Arcade.Image): void {
    const orb = this.enemyBullets.create(b.x - 80, b.y, "enemy-orb") as Phaser.Physics.Arcade.Image;
    orb.setDisplaySize(20, 20);
    orb.setDepth(4);
    const dx = this.player.x - orb.x;
    const dy = this.player.y - orb.y;
    const len = Math.hypot(dx, dy) || 1;
    orb.setVelocity((dx / len) * BOSS.shotSpeed, (dy / len) * BOSS.shotSpeed);
    (orb.body as Phaser.Physics.Arcade.Body).setCircle(9, 1, 1);
  }

  private damageBoss(dmg: number): void {
    if (!this.boss || !this.boss.active) return;
    const meta = this.boss.getData("meta") as BossMeta;
    meta.hp -= dmg;
    this.boss.setData("meta", meta);
    if (meta.hp <= 0) {
      this.killBoss();
    } else {
      // Phase 3 polish: the rock flashes white when it takes a hit.
      this.boss.setTintFill(0xffffff);
      this.time.delayedCall(60, () => {
        if (this.boss?.active) this.boss.clearTint();
      });
      this.pushHud();
    }
  }

  private killBoss(): void {
    const b = this.boss;
    if (!b) return;
    const meta = b.getData("meta") as BossMeta;
    const bx = b.x;
    const by = b.y;
    if (!this.noFx) {
      this.explosion.explode(60, bx, by);
      const ring = this.add.circle(bx, by, 12).setStrokeStyle(4, 0xff4d6d).setDepth(7);
      this.tweens.add({ targets: ring, scale: 9, alpha: 0, duration: 500, onComplete: () => ring.destroy() });
      this.cameras.main.shake(500, 0.022);
      this.cameras.main.flash(200, 255, 220, 180);
      this.floatText(bx - 40, by - BOSS.radius - 20, `BOSS DOWN! +${BOSS.scoreReward}`, "#ffd166", 26);
    }
    b.destroy();
    this.boss = null;
    this.score += BOSS.scoreReward;
    this.destroyed += 1;
    // Phase 6: drop the boss rewards BEFORE addXp. addXp can open a
    // level-up modal, and spawnPowerup refuses to spawn while a modal
    // is open, so the old order silently ate the shield + repair
    // whenever the boss kill leveled the player up.
    this.spawnPowerup("shield", Phaser.Math.Clamp(bx - 40, 200, this.arenaW - 100), Phaser.Math.Clamp(by - 60, 80, this.arenaH - 80));
    this.spawnPowerup("hp", Phaser.Math.Clamp(bx + 40, 200, this.arenaW - 100), Phaser.Math.Clamp(by + 60, 80, this.arenaH - 80));
    // Phase 3: killing the big rock charges the ult a lot. Before
    // addXp, same reason as the drops: addXp can open the modal and
    // addUltCharge refuses to run while a modal is open.
    this.addUltCharge(20);
    sfx.play("break");
    this.addXp(XP.boss);
    this.bossTimer = BOSS.respawnAfterSec;
    this.pushHud();
  }

  private onBossTouch(): void {
    // Phase 6: no boss damage while a modal is open (physics is
    // paused then anyway; this is defense in depth).
    if (this.state !== "playing") return;
    if (this.time.now < this.invulnUntil) return;
    this.hurtPlayer(BOSS.contactDamage);
  }

  private onEnemyShotHit(orb: Phaser.Physics.Arcade.Image): void {
    // Phase 6: no orb damage while a modal is open (see onBossTouch).
    if (this.state !== "playing") return;
    if (!orb.active || this.time.now < this.invulnUntil) return;
    orb.destroy();
    this.hurtPlayer(BOSS.shotDamage);
  }

  /** Shared damage path: shield absorbs first, else HP + invulnerability. */
  private hurtPlayer(dmg: number): void {
    // Phase 3: Aegis Shield blocks everything while it lasts.
    // Phase 6: say so out loud. Before this the hit was swallowed
    // silently, so Zero's ult felt like nothing even while it worked.
    if (this.time.now < this.aegisUntil) {
      if (!this.noFx) {
        this.floatText(this.player.x + 40, this.player.y - 60, "Blocked", "#9fd8ff", 18);
        this.sparks.explode(12, this.player.x + 30, this.player.y);
      }
      sfx.play("shield");
      return;
    }
    if (this.stats.shieldCharges > 0) {
      this.stats.shieldCharges -= 1;
      this.invulnUntil = this.time.now + PLAYER.invulnMs;
      if (!this.noFx) {
        this.floatText(this.player.x + 40, this.player.y - 60, "Blocked", "#45f3ff", 18);
        this.sparks.explode(12, this.player.x + 30, this.player.y);
      }
      sfx.play("shield");
      this.pushHud();
      return;
    }
    this.hp -= dmg;
    this.invulnUntil = this.time.now + PLAYER.invulnMs;
    this.flashUntil = this.time.now + 140;
    this.player.setTintFill(0xff5566);
    if (!this.noFx) this.cameras.main.shake(200, 0.014);
    this.pushHud();
    if (this.hp <= 0) {
      this.hp = 0;
      this.die();
    }
  }

  private updateSpawner(dt: number): void {
    this.spawnTimer -= dt;
    if (this.spawnTimer > 0) return;
    if (this.meteors.getLength() >= SPAWN.maxActive) {
      this.spawnTimer = 0.25;
      return;
    }
    // Phase 5: spawn interval scales with LEVEL, not time. Level 1 is
    // exactly as before; each level multiplies the interval by 0.9.
    // While a boss is up, the regular meteor rain thins out.
    const bossFactor = this.boss ? 1.8 : 1;
    this.spawnTimer = (spawnIntervalForLevel(this.level) * bossFactor) / 1000;

    // Type weights shift with time: energy after 12s, heavy after 25s.
    const wSmall = METEORS.small.weight;
    const wEnergy = this.elapsed >= SPAWN.energyUnlockAt ? METEORS.energy.weight : 0;
    const wHeavy = this.elapsed >= SPAWN.heavyUnlockAt ? METEORS.heavy.weight : 0;
    const total = wSmall + wEnergy + wHeavy;
    const roll = this.rand() * total;
    const type: MeteorType = roll < wSmall ? "small" : roll < wSmall + wEnergy ? "energy" : "heavy";
    this.spawnMeteor(type);
  }

  private spawnMeteor(type: MeteorType, x?: number, y?: number): Phaser.Physics.Arcade.Image | null {
    if (this.state !== "playing") return null;
    const cfg = METEORS[type];
    const mx = x ?? this.arenaW + 70;
    const my = y ?? Math.floor(this.rand() * (this.spawnMaxY - this.spawnMinY + 1)) + this.spawnMinY;
    const m = this.meteors.create(mx, my, `meteor-${type}`) as Phaser.Physics.Arcade.Image;
    // Phase 6: meteors fly faster at higher levels (x1.16 at L5,
    // x1.36 at L10, capped x1.5). Level 1 is exactly as before.
    const speedFactor = speedFactorForLevel(this.level);
    const speed = Math.round((Math.floor(this.rand() * (cfg.speedMax - cfg.speedMin + 1)) + cfg.speedMin) * speedFactor);
    m.setVelocityX(-speed);
    m.setAngularVelocity(Math.floor(this.rand() * 181) - 90);
    m.setDepth(3);
    // Phase 3 polish: rocks are not all the same size.
    m.setScale(0.94 + this.rand() * 0.12);
    // Phase 5: meteor HP scales with the run's level (level 1 unchanged).
    const hp = hpForLevel(type, this.level);
    m.setData("meta", {
      id: this.nextMeteorId++,
      type,
      hp,
      maxHp: hp,
      score: cfg.score,
      damage: cfg.damage,
      wobbleAmp: 12 + Math.floor(this.rand() * 31),
      wobbleFreq: 0.6 + this.rand() * 1.0,
      wobblePhase: this.rand() * Math.PI * 2,
      baseVy: 0,
      radius: cfg.radius,
      dying: false,
    } as MeteorData);
    (m.body as Phaser.Physics.Arcade.Body).setCircle(cfg.radius, m.width / 2 - cfg.radius, m.height / 2 - cfg.radius);
    if (type === "energy") {
      const aura = this.add.image(0, 0, "glow").setTint(0x35e0ff).setBlendMode(Phaser.BlendModes.ADD).setScale(2.6).setAlpha(0.55).setDepth(2);
      m.setData("aura", aura);
    }
    return m;
  }

  private updateMeteors(dt: number): void {
    const t = this.elapsed;
    for (const child of this.meteors.getChildren()) {
      const m = child as Phaser.Physics.Arcade.Image;
      const meta = m.getData("meta") as MeteorData | undefined;
      if (!meta) continue;
      const body = m.body as Phaser.Physics.Arcade.Body;
      body.velocity.y = Math.sin(t * meta.wobbleFreq + meta.wobblePhase) * meta.wobbleAmp;
      const aura = m.getData("aura") as Phaser.GameObjects.Image | undefined;
      if (aura) aura.setPosition(m.x, m.y);
      if (m.x < -90) {
        if (aura) aura.destroy();
        m.destroy();
      }
    }
  }

  private updateTrail(dt: number): void {
    if (this.noFx) return;
    this.trailTimer -= dt;
    if (this.trailTimer > 0) return;
    this.trailTimer = 0.06;
    this.trail.explode(1, this.player.x - 26, this.player.y + 14);
  }

  private drawHpBars(): void {
    this.hpGraphics.clear();
    for (const child of this.meteors.getChildren()) {
      const m = child as Phaser.Physics.Arcade.Image;
      const meta = m.getData("meta") as MeteorData | undefined;
      if (!meta || meta.hp >= meta.maxHp || meta.type === "small") continue;
      const w = meta.radius * 1.5;
      const x = m.x - w / 2;
      const y = m.y - meta.radius - 12;
      this.hpGraphics.fillStyle(0x10131f, 0.8);
      this.hpGraphics.fillRect(x, y, w, 5);
      this.hpGraphics.fillStyle(0xff4d6d, 1);
      this.hpGraphics.fillRect(x, y, w * (meta.hp / meta.maxHp), 5);
    }
  }

  // ---------- collisions ----------

  private onBulletHit(
    bullet: Phaser.Physics.Arcade.Image,
    meteor: Phaser.Physics.Arcade.Image,
  ): void {
    if (!bullet.active || !meteor.active) return;
    const meta = meteor.getData("meta") as MeteorData | undefined;
    if (!meta) return;
    sfx.play("hit");
    const kind = bullet.getData("kind") as WeaponId;
    const def = WEAPONS[kind];
    const bx = bullet.x;
    const by = bullet.y;
    // Read damage BEFORE destroying the bullet: destroy() wipes its data,
    // so getData("damage") after destroy() returns undefined (NaN damage).
    const isCrit = Math.random() < this.stats.critChance;
    const dmg = (bullet.getData("damage") as number) * (isCrit ? this.stats.critMultiplier : 1);
    // Piercing plasma: one hit per meteor per bolt.
    if (def.pierce) {
      const hits = bullet.getData("hits") as Set<string | number>;
      if (hits.has(meta.id)) return;
      hits.add(meta.id);
    } else {
      bullet.destroy();
    }
    if (!this.noFx) {
      this.sparks.explode(6, bx, by);
      this.floatText(
        bx,
        by - 14,
        isCrit ? `CRIT ${dmg}` : `${dmg}`,
        isCrit ? "#ffd166" : "#e8f6ff",
        isCrit ? 20 : 15,
      );
    }
    // Explosive shells splash everything nearby.
    if (def.aoe) {
      for (const child of this.meteors.getChildren()) {
        const other = child as Phaser.Physics.Arcade.Image;
        if (other === meteor || !other.active) continue;
        const d = Phaser.Math.Distance.Between(bx, by, other.x, other.y);
        if (d < def.aoe.radius) this.applyDamageToMeteor(other, def.aoe.damage, false);
      }
      if (this.boss && this.boss.active) {
        const d = Phaser.Math.Distance.Between(bx, by, this.boss.x, this.boss.y);
        if (d < def.aoe.radius + BOSS.radius) this.damageBoss(def.aoe.damage);
      }
      if (!this.noFx) {
        const ring = this.add.circle(bx, by, 10).setStrokeStyle(3, 0xff9a3c).setDepth(7);
        this.tweens.add({ targets: ring, scale: 6, alpha: 0, duration: 300, onComplete: () => ring.destroy() });
      }
    }
    this.applyDamageToMeteor(meteor, dmg, isCrit);
  }

  /** Damage a meteor (shared by direct hits, AoE, plasma explosions). */
  private applyDamageToMeteor(
    meteor: Phaser.Physics.Arcade.Image,
    dmg: number,
    _isCrit: boolean,
  ): void {
    if (!meteor.active) return;
    const meta = meteor.getData("meta") as MeteorData | undefined;
    // Phase 6 fix: a meteor already dying (destroyMeteor in progress
    // up the stack) takes no more damage and never dies twice.
    if (!meta || meta.dying) return;
    meta.hp -= dmg;
    meteor.setData("meta", meta);
    meteor.setTintFill(0xffffff);
    this.time.delayedCall(70, () => {
      if (meteor.active) meteor.clearTint();
    });
    if (meta.hp <= 0) this.destroyMeteor(meteor, true);
  }

  private onBulletHitBoss(bullet: Phaser.Physics.Arcade.Image): void {
    if (!bullet.active || !this.boss || !this.boss.active) return;
    const kind = bullet.getData("kind") as WeaponId;
    const def = WEAPONS[kind];
    const bx = bullet.x;
    const by = bullet.y;
    // Read damage BEFORE destroying the bullet (see onBulletHit).
    const isCrit = Math.random() < this.stats.critChance;
    const dmg = (bullet.getData("damage") as number) * (isCrit ? this.stats.critMultiplier : 1);
    if (def.pierce) {
      const hits = bullet.getData("hits") as Set<string | number>;
      if (hits.has("boss")) return;
      hits.add("boss");
    } else {
      bullet.destroy();
    }
    if (!this.noFx) {
      this.sparks.explode(8, bx, by);
      this.floatText(bx, by - 20, isCrit ? `CRIT ${dmg}` : `${dmg}`, isCrit ? "#ffd166" : "#e8f6ff", isCrit ? 22 : 16);
    }
    this.damageBoss(dmg);
  }

  /** Player bullets can shoot down boss orbs. */
  private onBulletVsEnemyShot(
    bullet: Phaser.Physics.Arcade.Image,
    orb: Phaser.Physics.Arcade.Image,
  ): void {
    if (!bullet.active || !orb.active) return;
    if (!this.noFx) this.sparks.explode(5, orb.x, orb.y);
    orb.destroy();
    const kind = bullet.getData("kind") as WeaponId;
    if (!WEAPONS[kind].pierce) bullet.destroy();
  }

  private onPlayerHit(
    _player: Phaser.Physics.Arcade.Image,
    meteor: Phaser.Physics.Arcade.Image,
  ): void {
    if (this.state !== "playing") return;
    if (this.time.now < this.invulnUntil) return;
    const meta = meteor.getData("meta") as MeteorData | undefined;
    if (!meta) return;
    this.destroyMeteor(meteor, false);
    this.hurtPlayer(meta.damage);
  }

  private destroyMeteor(m: Phaser.Physics.Arcade.Image, byPlayer: boolean): void {
    // Phase 6 fix: each meteor dies exactly once. A meteor already
    // being destroyed (its plasma loop is still running up the stack)
    // is skipped here, so a splash can never re-kill it and the
    // destroy -> splash -> destroy mutual recursion is gone.
    if (!m.active) return;
    const meta = m.getData("meta") as MeteorData | undefined;
    if (meta?.dying) return;
    if (meta) meta.dying = true;
    const aura = m.getData("aura") as Phaser.GameObjects.Image | undefined;
    if (aura) aura.destroy();
    const tint = meta?.type === "energy" ? 0x35e0ff : 0xffd166;
    if (!this.noFx) {
      this.explosion.explode(meta?.type === "heavy" ? 26 : 14, m.x, m.y);
      const ring = this.add.circle(m.x, m.y, 8).setStrokeStyle(3, tint).setDepth(7);
      this.tweens.add({
        targets: ring,
        scale: 5,
        alpha: 0,
        duration: 320,
        onComplete: () => ring.destroy(),
      });
    }
    if (byPlayer && meta) {
      this.score += meta.score;
      this.destroyed += 1;
      if (!this.noFx) this.floatText(m.x, m.y - meta.radius - 8, `+${meta.score}`, "#ffd166", 18);
      // Phase 2: XP, plasma-explosion splash, power-up drops.
      this.addXp(XP[meta.type]);
      // Phase 3: smashing meteors charges the ult.
      this.addUltCharge(meta.type === "small" ? 4 : meta.type === "heavy" ? 8 : 10);
      sfx.play("break");
      if (this.stats.plasmaExplosion > 0) {
        const splash = 12 * this.stats.plasmaExplosion;
        for (const child of this.meteors.getChildren()) {
          const other = child as Phaser.Physics.Arcade.Image;
          if (other === m || !other.active) continue;
          const d = Phaser.Math.Distance.Between(m.x, m.y, other.x, other.y);
          if (d < 100) this.applyDamageToMeteor(other, splash, false);
        }
      }
      const dropChance = POWERUP_DROP[meta.type];
      if (Math.random() < dropChance) {
        const roll = Math.random();
        const entries = Object.entries(POWERUPS) as [PowerUpType, { dropWeight: number }][];
        const total = entries.reduce((s, [, p]) => s + p.dropWeight, 0);
        let acc = 0;
        let pick: PowerUpType = "hp";
        for (const [k, v] of entries) {
          acc += v.dropWeight / total;
          if (roll <= acc) {
            pick = k;
            break;
          }
        }
        this.spawnPowerup(pick, m.x, m.y);
      }
    }
    m.destroy();
    this.pushHud();
  }

  private die(): void {
    this.state = "over";
    // Phase 6: if the player died while a level-up modal was open,
    // dismiss it at once. Before this the modal stayed up for the
    // 900ms game-over delay, its cards were dead clicks (state was
    // already "over"), and the run looked frozen.
    emitLevelUp(null);
    (this.player.body as Phaser.Physics.Arcade.Body).enable = false;
    this.swayTween?.stop();
    this.engineGlow.setVisible(false);
    this.shieldRing.setVisible(false);
    this.aegisRing.setVisible(false);
    sfx.play("gameover");
    if (!this.noFx) {
      this.explosion.explode(46, this.player.x, this.player.y);
      this.cameras.main.shake(450, 0.02);
      this.cameras.main.flash(180, 255, 80, 80);
      // Death animation: Astra spins and falls away, fading out.
      this.tweens.add({
        targets: this.player,
        angle: "+=540",
        y: "+=140",
        alpha: 0,
        duration: 700,
        ease: "Cubic.easeIn",
        onComplete: () => this.player.setVisible(false),
      });
    } else {
      this.player.setVisible(false);
    }
    this.time.delayedCall(900, () => {
      if (this.overEmitted) return;
      this.overEmitted = true;
      const prevBest = Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
      const finalScore = Math.floor(this.score);
      const isNewBest = finalScore > prevBest;
      const best = Math.max(prevBest, finalScore);
      localStorage.setItem(BEST_KEY, String(best));
      this.pushHud();
      emitGameOver({
        score: finalScore,
        timeSec: this.timeSec,
        destroyed: this.destroyed,
        best,
        isNewBest,
        level: this.level,
        mode: this.mode,
        dayId: this.dailyId,
        character: this.characterId,
      });
    });
  }

  // ---------- Phase 3: ultimates ----------

  /** Charge the ult as meteors go down. Full at 100. */
  private addUltCharge(n: number): void {
    if (this.state !== "playing") return;
    this.ultCharge = Math.min(100, this.ultCharge + n);
    if (this.ultCharge >= 100 && !this.ultReadyAnnounced) {
      this.ultReadyAnnounced = true;
      if (!this.noFx) this.floatText(this.player.x + 60, this.player.y - 70, "Ult ready!", "#ffd166", 22);
      sfx.play("ready");
      this.pushHud();
    }
  }

  /** Fire the character's ult. Returns true only if it actually fired. */
  fireUltimate(): boolean {
    if (this.state !== "playing") return false;
    const now = this.time.now;
    if (this.ultCharge < 100 || now < this.ultCooldownUntil) return false;
    const def = CHARACTERS[this.characterId];
    this.ultCharge = 0;
    this.ultReadyAnnounced = false;
    this.ultCooldownUntil = now + 10000;
    sfx.play("ult");
    if (this.characterId === "astra") {
      this.ultBarrageUntil = now + 1400;
      this.ultBarrageAcc = 0;
      if (!this.noFx) {
        // Phase 4 fix: white text, was cyan on a dark sky and hard to read.
        this.floatText(this.player.x + 60, this.player.y - 70, "Plasma Barrage!", "#ffffff", 26);
        this.cameras.main.flash(120, 69, 243, 255);
        // Phase 6: a kick so the ult reads the moment it fires.
        this.cameras.main.shake(200, 0.008);
      }
    } else if (this.characterId === "raven") {
      this.meteorBreaker();
    } else {
      this.aegisUntil = now + 5000;
      if (!this.noFx) {
        this.floatText(this.player.x + 60, this.player.y - 70, "Aegis up!", "#ffffff", 26);
        this.cameras.main.flash(120, 200, 230, 255);
      }
    }
    this.pushHud();
    return true;
  }

  /** Raven's ult: one big blast that hits everything on screen.
   * Phase 6: 150 -> 250 damage to all meteors, 200 -> 300 to the
   * boss. The old 150 exactly tied a level 10 heavy (150 HP) and
   * left level 11+ heavies (158 HP) alive with a sliver, which is
   * why the ult felt like nothing at high level. 250 one-shots
   * every meteor up to the HP cap (180), and 300 takes 60% off the
   * first boss (500 HP). */
  private meteorBreaker(): void {
    const cx = this.arenaW / 2;
    const cy = this.arenaH / 2;
    if (!this.noFx) {
      const ring = this.add.circle(cx, cy, 12).setStrokeStyle(4, 0xff4d6d).setDepth(30);
      this.tweens.add({ targets: ring, scale: 60, alpha: 0, duration: 650, onComplete: () => ring.destroy() });
      this.cameras.main.flash(180, 255, 120, 120);
      this.cameras.main.shake(220, 0.012);
      // Phase 4 fix: white text, was red on a dark sky and hard to read.
      this.floatText(cx, 200, "Meteor Breaker!", "#ffffff", 30);
    }
    for (const child of [...this.meteors.getChildren()]) {
      this.applyDamageToMeteor(child as Phaser.Physics.Arcade.Image, 250, false);
    }
    if (this.boss && this.boss.active) this.damageBoss(300);
  }

  /** One heavy piercing bolt of Astra's Plasma Barrage. */
  private spawnBarrageBolt(): void {
    const b = this.bullets.create(
      this.player.x + this.muzzleX,
      this.player.y + this.muzzleY + Phaser.Math.Between(-26, 26),
      "bullet",
    ) as Phaser.Physics.Arcade.Image;
    b.setDisplaySize(56, 18);
    b.setDepth(4);
    // Phase 6: bolts are kind "plasma" so they PIERCE (WEAPONS.plasma
    // has pierce: true, one hit per meteor per bolt via the hits set).
    // Before this they were kind "energy": each bolt died on the first
    // meteor it touched, so the whole 1.4s barrage only ever landed
    // ~12 single hits in a narrow band and felt like nothing against
    // the tougher Phase 6 meteor HP. Damage 30 -> 40 as well.
    b.setData("kind", "plasma");
    b.setData("damage", 40);
    b.setData("hits", new Set<string | number>());
    b.setTint(0xbfefff);
    b.setVelocityX(950);
    (b.body as Phaser.Physics.Arcade.Body).setCircle(9, 23, 0);
  }

  // ---------- Phase 4: daily challenge ----------

  /**
   * One random source for spawn decisions. Classic runs use Math.random
   * (unchanged behavior). Daily runs use the seeded stream, so every
   * player on the same day faces the same meteor pattern.
   */
  private rand(): number {
    return this.mode === "daily" ? this.dailyRand() : Math.random();
  }

  /** Current progress toward today's goal (0 when not a daily run). */
  private dailyProgress(): number {
    if (!this.dailyGoal) return 0;
    if (this.dailyGoal.type === "survive") return Math.floor(this.timeSec);
    if (this.dailyGoal.type === "smash") return this.destroyed;
    return Math.floor(this.score);
  }

  /** Check the daily goal once per frame; fires once per run. */
  private checkDailyGoal(): void {
    if (!this.dailyGoal || this.dailyDone) return;
    if (this.dailyProgress() >= this.dailyGoal.target) {
      this.dailyDone = true;
      if (!this.noFx) this.floatText(this.player.x + 60, this.player.y - 70, "Daily done!", "#ffd166", 24);
      sfx.play("ready");
      this.pushHud();
    }
  }

  // ---------- helpers ----------

  private floatText(x: number, y: number, text: string, color: string, size: number): void {
    const t = this.add
      .text(x, y, text, {
        fontSize: `${size}px`,
        fontFamily: '"Trebuchet MS", "Segoe UI", sans-serif',
        fontStyle: "bold",
        color,
        stroke: "#0a0e27",
        strokeThickness: 6,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(9);
    this.tweens.add({
      targets: t,
      y: y - 34,
      alpha: 0,
      duration: 650,
      onComplete: () => t.destroy(),
    });
  }

  /** Public so the React mute toggle can refresh the HUD snapshot. */
  pushHud(): void {
    const bossMeta = this.boss ? (this.boss.getData("meta") as BossMeta) : null;
    const def = CHARACTERS[this.characterId];
    emitHud({
      hp: Math.max(0, this.hp),
      maxHp: this.stats.maxHp,
      score: Math.floor(this.score),
      timeSec: this.timeSec,
      destroyed: this.destroyed,
      level: this.level,
      xp: Math.floor(this.xp),
      xpNext: this.xpNext,
      shieldCharges: this.stats.shieldCharges,
      rapidActive: this.time.now < this.rapidUntil,
      boss: bossMeta
        ? { name: BOSS.name, hp: Math.max(0, Math.ceil(bossMeta.hp)), maxHp: bossMeta.maxHp }
        : null,
      character: this.characterId,
      ult: {
        name: def.ultName,
        charge: Math.floor(this.ultCharge),
        ready: this.ultCharge >= 100 && this.time.now >= this.ultCooldownUntil,
        cooldownSec: Math.max(0, Math.ceil((this.ultCooldownUntil - this.time.now) / 1000)),
      },
      muted: sfx.muted,
      daily: this.dailyGoal
        ? {
            goalLabel: this.dailyGoal.label,
            target: this.dailyGoal.target,
            progress: this.dailyProgress(),
            done: this.dailyDone,
          }
        : null,
    });
  }
}
