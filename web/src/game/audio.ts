// Phase 3: procedural WebAudio sound effects. No audio files anywhere.
// Mute is saved in localStorage so it sticks between visits.
const MUTE_KEY = "meteor-rush-muted";

export type SfxName =
  | "shoot"
  | "hit"
  | "break"
  | "levelup"
  | "boss"
  | "ult"
  | "ready"
  | "gameover"
  | "pickup"
  | "shield";

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private lastPlay: Record<string, number> = {};
  muted = false;
  played = 0;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      this.muted = false;
    }
  }

  setMuted(m: boolean): boolean {
    this.muted = m;
    try {
      localStorage.setItem(MUTE_KEY, m ? "1" : "0");
    } catch {
      // storage unavailable, mute still applies for this session
    }
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
    return this.muted;
  }

  /** Create/resume the context. Call from a user gesture (PLAY click). */
  unlock(): void {
    this.ensureCtx();
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
  }

  private ensureCtx(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 0.5;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    return this.ctx;
  }

  private tone(freq0: number, freq1: number, dur: number, type: OscillatorType, vol: number, delay = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(freq1, 1), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, vol: number, freq: number, delay = 0): void {
    const ctx = this.ensureCtx();
    if (!ctx || !this.master || !this.noiseBuf) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(freq, t0);
    f.frequency.exponentialRampToValueAtTime(120, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  play(name: SfxName): void {
    this.played += 1;
    if (this.muted) return;
    const now = performance.now();
    const minGap: Record<SfxName, number> = {
      shoot: 60,
      hit: 80,
      break: 40,
      levelup: 0,
      boss: 0,
      ult: 0,
      ready: 0,
      gameover: 0,
      pickup: 0,
      shield: 100,
    };
    const gap = minGap[name];
    if (gap > 0 && now - (this.lastPlay[name] ?? 0) < gap) return;
    this.lastPlay[name] = now;
    switch (name) {
      case "shoot": {
        const p = 880 + Math.random() * 160;
        this.tone(p, p * 0.55, 0.07, "square", 0.05);
        break;
      }
      case "hit":
        this.tone(220, 160, 0.05, "triangle", 0.06);
        break;
      case "break":
        this.noise(0.18, 0.22, 1400);
        this.tone(300, 70, 0.16, "sine", 0.12);
        break;
      case "levelup":
        this.tone(523, 523, 0.1, "sine", 0.12);
        this.tone(659, 659, 0.1, "sine", 0.12, 0.09);
        this.tone(784, 784, 0.16, "sine", 0.12, 0.18);
        break;
      case "boss":
        this.tone(110, 55, 0.5, "sawtooth", 0.14);
        this.tone(165, 165, 0.18, "square", 0.08, 0.05);
        this.tone(165, 165, 0.18, "square", 0.08, 0.3);
        break;
      case "ult":
        this.tone(200, 1400, 0.4, "sawtooth", 0.12);
        this.noise(0.35, 0.16, 2400);
        break;
      case "ready":
        this.tone(880, 880, 0.09, "sine", 0.1);
        this.tone(1318, 1318, 0.14, "sine", 0.1, 0.08);
        break;
      case "gameover":
        this.tone(392, 392, 0.18, "triangle", 0.14);
        this.tone(311, 311, 0.18, "triangle", 0.14, 0.18);
        this.tone(262, 180, 0.4, "triangle", 0.14, 0.36);
        break;
      case "pickup":
        this.tone(660, 990, 0.12, "sine", 0.1);
        break;
      case "shield":
        this.tone(1200, 900, 0.08, "sine", 0.08);
        break;
    }
  }
}

export const sfx = new Sfx();
