// METEOR RUSH — in-browser BIP39 wallet (Phase 5).
// Same proven pattern as Tap Dojo / Arena Fantasy: 16 bytes entropy
// -> 12 words from the VENDORED canonical wordlist
// (/vendor/bip39-words.js sets window.BIP39_WORDS) -> PBKDF2 seed ->
// first 32 bytes as the secp256k1 private key. The key is written to
// localStorage ONLY after the user confirms they saved the words.
// No seed phrase or private key is ever sent anywhere.
//
// One wallet system: the same wallet signs the SubmitScore tx and is
// what login, export and import all use. In Telegram the key is
// mirrored to Telegram CloudStorage (saveKeyAndMnemonic /
// loadKeyAndMnemonic), so the wallet follows the Telegram account
// across devices and a reopen restores the same wallet.
// Import is new here (Tap Dojo and Arena Fantasy have no import):
// paste 12 words, the words are checked against the BIP39 wordlist
// plus the checksum, and the same derivation rebuilds the wallet.

import { loadGnojs } from "./gno";
import { getTelegram } from "./telegram";

export const KEY_STORAGE = "meteor-rush-key-v1";
export const MNEMONIC_STORAGE = "meteor-rush-mnemonic-v1";
export const WALLET_KIND_STORAGE = "meteor-rush-wallet-kind";

export type WalletKind = "local" | "adena";

export function loadWalletKind(): WalletKind {
  try {
    return localStorage.getItem(WALLET_KIND_STORAGE) === "adena" ? "adena" : "local";
  } catch {
    return "local";
  }
}

declare global {
  interface Window {
    BIP39_WORDS?: string[];
  }
}

export interface PendingWallet {
  mnemonic: string;
  privHex: string;
  address: string;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

export async function entropyToMnemonic(entropy: Uint8Array): Promise<string> {
  const words = window.BIP39_WORDS;
  if (!words || words.length !== 2048) {
    throw new Error("Word list missing. Reload and try again.");
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", entropy as BufferSource));
  let bits = "";
  for (let i = 0; i < entropy.length; i += 1) bits += entropy[i].toString(2).padStart(8, "0");
  for (let j = 0; j < 4; j += 1) bits += (hash[0] >> (7 - j)) & 1;
  const out: string[] = [];
  for (let k = 0; k < 12; k += 1) {
    out.push(words[parseInt(bits.slice(k * 11, k * 11 + 11), 2)]);
  }
  return out.join(" ");
}

export async function mnemonicToSeed(mnemonic: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(mnemonic), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode("mnemonic"), iterations: 2048, hash: "SHA-512" },
    key,
    512,
  );
  return new Uint8Array(bits);
}

/** The private key for a phrase: first 32 bytes of the PBKDF2 seed. */
export async function mnemonicToPrivHex(mnemonic: string): Promise<string> {
  const seed = await mnemonicToSeed(mnemonic);
  return bytesToHex(seed.slice(0, 32));
}

export async function makeFreshWallet(): Promise<PendingWallet> {
  const gnojs = await loadGnojs();
  const entropy = new Uint8Array(16);
  crypto.getRandomValues(entropy);
  const mnemonic = await entropyToMnemonic(entropy);
  const privHex = await mnemonicToPrivHex(mnemonic);
  const wallet = await gnojs.GnoWallet.fromPrivateKey(hexToBytes(privHex), { addressPrefix: "g" });
  const address = await wallet.getAddress();
  return { mnemonic, privHex, address };
}

export function saveKey(privHex: string): void {
  localStorage.setItem(KEY_STORAGE, privHex);
}

export function saveMnemonic(mnemonic: string): void {
  try { localStorage.setItem(MNEMONIC_STORAGE, mnemonic); } catch { /* ignore */ }
}

export function loadStoredMnemonic(): string | null {
  try {
    return localStorage.getItem(MNEMONIC_STORAGE);
  } catch {
    return null;
  }
}

export function loadStoredKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE);
  } catch {
    return null;
  }
}

export function clearKey(): void {
  try { localStorage.removeItem(KEY_STORAGE); } catch { /* ignore */ }
}

export function clearMnemonic(): void {
  try { localStorage.removeItem(MNEMONIC_STORAGE); } catch { /* ignore */ }
}

// Key + mnemonic through Telegram CloudStorage when inside Telegram
// (the key follows the Telegram account across devices), always
// mirrored to localStorage as a fallback. Outside Telegram this is
// just the localStorage path. Never throws.
export async function saveKeyAndMnemonic(privHex: string, mnemonic: string | null): Promise<void> {
  saveKey(privHex);
  if (mnemonic) saveMnemonic(mnemonic);
  try {
    const tg = await getTelegram();
    if (tg.isTelegram) {
      await tg.cloudSet(KEY_STORAGE, privHex);
      if (mnemonic) await tg.cloudSet(MNEMONIC_STORAGE, mnemonic);
    }
  } catch { /* CloudStorage unavailable: localStorage already saved */ }
}

export async function loadKeyAndMnemonic(): Promise<{ privHex: string | null; mnemonic: string | null }> {
  try {
    const tg = await getTelegram();
    if (tg.isTelegram) {
      const [cloudKey, cloudMnemonic] = await Promise.all([
        tg.cloudGet(KEY_STORAGE),
        tg.cloudGet(MNEMONIC_STORAGE),
      ]);
      if (cloudKey) {
        // Mirror back to localStorage so the app keeps working even if
        // CloudStorage is unreachable on a later open.
        saveKey(cloudKey);
        if (cloudMnemonic) saveMnemonic(cloudMnemonic);
        return { privHex: cloudKey, mnemonic: cloudMnemonic };
      }
    }
  } catch { /* fall through to localStorage */ }
  return { privHex: loadStoredKey(), mnemonic: loadStoredMnemonic() };
}

// ---------- Seed import (new in Meteor Rush) ----------

// The 4 checksum bits at the end of a 12-word phrase: first 4 bits
// of SHA-256 over the 16 entropy bytes. Same construction as
// entropyToMnemonic, so a phrase we generated always passes.
async function checksumOk(mnemonic: string, words: string[]): Promise<boolean> {
  let bits = "";
  for (const w of mnemonic.split(" ")) bits += words.indexOf(w).toString(2).padStart(11, "0");
  const entropyBits = bits.slice(0, 128);
  const checksumBits = bits.slice(128);
  const entropy = new Uint8Array(16);
  for (let i = 0; i < 16; i++) entropy[i] = parseInt(entropyBits.slice(i * 8, i * 8 + 8), 2);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", entropy as BufferSource));
  let expected = "";
  for (let j = 0; j < 4; j++) expected += (hash[0] >> (7 - j)) & 1;
  return expected === checksumBits;
}

/**
 * Check pasted words: 12 words, every word in the BIP39 wordlist,
 * checksum valid. Errors are plain language, never a crash and never
 * a stack trace.
 */
export async function validateMnemonic(input: string): Promise<{ mnemonic: string } | { error: string }> {
  const words = window.BIP39_WORDS;
  if (!words || words.length !== 2048) {
    return { error: "The word list did not load. Reload the page and try again." };
  }
  const cleaned = input.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
  const parts = cleaned ? cleaned.split(" ") : [];
  if (parts.length !== 12) {
    return { error: `A seed phrase has 12 words. You pasted ${parts.length}.` };
  }
  for (let i = 0; i < parts.length; i++) {
    if (!words.includes(parts[i])) {
      return { error: `Word ${i + 1} ("${parts[i]}") is not a seed word. Check the spelling.` };
    }
  }
  if (!(await checksumOk(cleaned, words))) {
    return { error: "These 12 words do not make a valid seed phrase. One of them may be mistyped." };
  }
  return { mnemonic: cleaned };
}

/**
 * Rebuild the wallet for a pasted phrase, same derivation as a fresh
 * wallet, so it restores the same address. Returns { error } (plain
 * language) instead of throwing.
 */
export async function importWallet(
  input: string,
): Promise<{ wallet: any; address: string; privHex: string; mnemonic: string } | { error: string }> {
  const v = await validateMnemonic(input);
  if ("error" in v) return v;
  const privHex = await mnemonicToPrivHex(v.mnemonic);
  const { wallet, address } = await walletFromPrivHex(privHex);
  return { wallet, address, privHex, mnemonic: v.mnemonic };
}

export async function walletFromPrivHex(privHex: string): Promise<{ wallet: any; address: string }> {
  const gnojs = await loadGnojs();
  const wallet = await gnojs.GnoWallet.fromPrivateKey(hexToBytes(privHex), { addressPrefix: "g" });
  const address = await wallet.getAddress();
  return { wallet, address };
}

export async function walletFromStoredKey(): Promise<{ wallet: any; address: string }> {
  const stored = loadStoredKey();
  if (!stored) throw new Error("No saved wallet. Make one first.");
  return walletFromPrivHex(stored);
}
