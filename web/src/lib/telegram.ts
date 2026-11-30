// Telegram Mini App bootstrap (Phase 5, Tap Dojo pattern).
// Uses the window.Telegram.WebApp global (the proven pattern: Telegram
// injects it when the app opens inside Telegram). In a plain browser
// it is absent and the app still runs as a normal web app.
// NOTE: no @telegram-apps/sdk dependency on purpose. The global is
// what real Telegram clients inject; the SDK path in Tap Dojo is a
// fallback we do not need here.
import { CHAIN_ID } from "./gno";

declare global {
  interface Window {
    Telegram?: { WebApp?: any };
  }
}

export interface TgUser {
  id: number;
  firstName: string;
  username?: string;
}

export interface TgApi {
  ready: () => void;
  expand: () => void;
  haptic: (kind: "light" | "medium" | "heavy") => void;
  openLink: (url: string) => void;
  isTelegram: boolean;
  // The Telegram account that opened the Mini App, null in a browser.
  user: TgUser | null;
  // Telegram CloudStorage (tied to the Telegram account, so the key
  // follows the user across devices). Null when CloudStorage is
  // unavailable: callers fall back to localStorage. Never throws.
  cloudGet: (key: string) => Promise<string | null>;
  cloudSet: (key: string, value: string) => Promise<void>;
}

let cached: TgApi | null = null;

// CloudStorage over the window.Telegram.WebApp global (callback API).
// The callback gets (error, value) on newer clients and just (value)
// on older ones, so accept either shape. A 3s guard covers clients
// that never call back at all.
function cloudFromGlobal(cs: any): Pick<TgApi, "cloudGet" | "cloudSet"> {
  return {
    cloudGet: (key) =>
      new Promise<string | null>((resolve) => {
        let done = false;
        const finish = (v: string | null) => {
          if (done) return;
          done = true;
          resolve(v);
        };
        setTimeout(() => finish(null), 3000);
        try {
          cs.getItem(key, (a: any, b: any) => {
            const v = typeof b === "string" ? b : typeof a === "string" ? a : null;
            finish(v || null);
          });
        } catch {
          finish(null);
        }
      }),
    cloudSet: (key, value) =>
      new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        setTimeout(finish, 3000);
        try {
          cs.setItem(key, value, () => finish());
        } catch {
          finish();
        }
      }),
  };
}

const noCloud: Pick<TgApi, "cloudGet" | "cloudSet"> = {
  cloudGet: async () => null,
  cloudSet: async () => {},
};

function userFromGlobal(u: any): TgUser | null {
  if (!u || typeof u.id !== "number") return null;
  return { id: u.id, firstName: String(u.first_name || u.firstName || "Telegram user"), username: u.username ? String(u.username) : undefined };
}

export async function getTelegram(): Promise<TgApi> {
  if (cached) return cached;
  const globalTg = window.Telegram?.WebApp;
  if (globalTg) {
    const cs = globalTg.CloudStorage;
    const cloud = cs ? cloudFromGlobal(cs) : noCloud;
    cached = {
      ready: () => { try { globalTg.ready(); } catch { /* ignore */ } },
      expand: () => { try { globalTg.expand(); } catch { /* ignore */ } },
      haptic: (kind) => { try { globalTg.HapticFeedback?.impactOccurred(kind); } catch { /* ignore */ } },
      openLink: (url) => { try { globalTg.openTelegramLink ? globalTg.openTelegramLink(url) : window.open(url, "_blank"); } catch { window.open(url, "_blank"); } },
      isTelegram: true,
      user: userFromGlobal(globalTg.initDataUnsafe?.user),
      ...cloud,
    };
    cached.ready();
    cached.expand();
    return cached;
  }
  // Outside Telegram: no-op API, the app runs as a normal web app.
  cached = {
    ready: () => {},
    expand: () => {},
    haptic: () => {},
    openLink: (url) => window.open(url, "_blank"),
    isTelegram: false,
    user: null,
    ...noCloud,
  };
  return cached;
}

export function chainLabel(): string {
  return CHAIN_ID === "onyx-1" ? "Onyx testnet" : CHAIN_ID;
}
