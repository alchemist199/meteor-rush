// METEOR RUSH — Gno.land wiring (Phase 4 code, Phase 5 live, Phase 7
// realm v2 deployed).
//
// The realm is DEPLOYED on Onyx testnet:
//   gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor2
//   deploy tx z3/Xd6w6Slh6O0UEjVLUP8o1PwzRWtpUazBZn8afuC8=, height 1520133
//   true deploy cost ~2.21 GNOT (gas fee 0.05 + storage ~2.16).
//   v2 proof (2026-11-30, tests/live-submit-v2.mjs): SubmitScore tx
//   4pKfiABk7BhSMyTjgjw0nToQB/aYvR9+6tkAYEy6FiQ= (score 1234 on the
//   board), BuyCharacter raven tx joF/JYBAYkZfBFqj1+o1I8tb3PnB7WTDx/
//   qLw4h9zHc= (owns/raven = yes), PayContinue tx
//   l3IqttGyfKmGsm2tooy7LafS1Hg5HzBWtpoz2jDKRqg= (continues = 1).
//   Test wallet g1zy5xqplgzck3z0grrkf5xsnhz4y982g5wwvc0r, key deleted.
//
// Reads (Render) need no wallet: the menu board comes from the chain
// when the RPC answers, and falls back to the local board honestly
// (LOCAL tag) when it does not. Nothing here fakes an on-chain result.
//
// Writes (SubmitScore, BuyCharacter, PayContinue) go through a signed
// wallet tx only, via the same vendored gno-js-client +
// broadcast_tx_commit + 0.05 GNOT fee pattern proven on Tap Dojo. The
// vendored wallet is created with fromPrivateKey, which sets only the
// signer, so every write goes through ensureWalletConnected() first
// (the Tap Dojo "provider not connected" lesson). Paid calls send
// the exact price as MsgCall funds (callMethod's funds map); the
// realm checks them with unsafe.OriginSend().
//
// The old v1 realm (.../meteor) is still live but can NEVER accept a
// score (proven 2026-11-30: SubmitScore has no `realm` first
// parameter, the VM refuses every MsgCall as non-crossing). Nothing
// reads or writes v1 anymore.

import type { BoardEntry } from "../game/leaderboard";

export const REALM_PKGPATH =
  "gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor2";

/** Where scores are written: realm v2 (meteor2). DEPLOYED 2026-11-30. */
export const SUBMIT_REALM_PKGPATH =
  "gno.land/r/g16hucg22xp3nvd95sr7qawwfs5hujwpelcx033j/meteor2";
export const RPC_URL = "https://rpc.latest.testnets.gno.land:443";
export const CHAIN_ID = "onyx-1";
export const FAUCET_URL = "https://faucet.gno.land";
export const EXPLORER_TX = "https://testnet.gnoscan.com/txs/";

// Fee on EVERY in-app realm tx, same as Tap Dojo (measured live):
// gas_fee flat 50,000 ugnot + 100 ugnot per byte of realm storage
// written. A SubmitScore for a new player writes one small entry,
// so it costs about 0.05-0.1 GNOT. Endpoint must be
// "broadcast_tx_commit", never "commit".
export const TX_ENDPOINT = "broadcast_tx_commit";
export const TX_FEE = { gas_wanted: 50000000n, gas_fee: "50000ugnot" };
export const TX_FEE_UGNOT = 50_000;
// Wallet needs at least this much before a submit is attempted, so a
// 0.5 GNOT wallet never passes the check and then fails the tx.
export const MIN_SUBMIT_UGNOT = 600_000;
// Phase 7: a continue costs exactly 10 GNOT sent + the 0.05 GNOT tx
// fee, so the wallet needs 10.1 GNOT before the button even tries.
export const CONTINUE_PRICE_UGNOT = 10_000_000;
export const MIN_CONTINUE_UGNOT = 10_100_000;
// Phase 7: character prices, in ugnot. Astra is free.
export const CHARACTER_PRICES_UGNOT: Record<string, number> = {
  astra: 0,
  raven: 50_000_000,
  zero: 100_000_000,
};

export type BoardSource = "local" | "chain";

export function boardSource(): BoardSource {
  return REALM_PKGPATH ? "chain" : "local";
}

function toHex(s: string): string {
  return [...new TextEncoder().encode(s)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Short form of a g1 address for the board rows: g1ab12..x9z8. */
export function shortAddr(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}..${addr.slice(-4)}`;
}

/**
 * Parse the realm Render text ("1. g1... 2305 astra") into board
 * entries. Chain entries carry no level / time / destroyed data, so
 * those fields are 0 and the rows are display-only (never stored in
 * the local board).
 */
export function parseChainBoard(text: string): BoardEntry[] {
  const out: BoardEntry[] = [];
  for (const line of text.split("\n")) {
    const m = line.trim().match(/^(\d+)\.\s+(\S+)\s+(\d+)\s+(astra|raven|zero)$/);
    if (!m) continue;
    out.push({
      name: shortAddr(m[2]),
      character: m[4] as BoardEntry["character"],
      score: Number(m[3]),
      level: 0,
      destroyed: 0,
      timeSec: 0,
      dayId: null,
      date: "",
    });
  }
  return out;
}

/** Read the on-chain board via the realm Render function (no wallet). */
export async function fetchChainBoard(dayId?: string): Promise<{
  ok: boolean;
  entries: BoardEntry[];
  reason: string;
}> {
  try {
    const path = dayId ? `daily/${dayId}` : "";
    const data = `0x${toHex(`${REALM_PKGPATH}:${path}`)}`;
    const res = await fetch(
      `${RPC_URL}/abci_query?path=%22vm%2Fqrender%22&data=${data}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return { ok: false, entries: [], reason: `Chain read failed (HTTP ${res.status}).` };
    const json = (await res.json()) as {
      result?: { response?: { ResponseBase?: { Data?: string; Error?: string; Log?: string } } };
    };
    const base = json.result?.response?.ResponseBase;
    if (!base || base.Error) {
      return { ok: false, entries: [], reason: `Chain read failed: ${(base?.Log ?? "unknown").slice(0, 120)}` };
    }
    return { ok: true, entries: parseChainBoard(fromBase64(base.Data ?? "")), reason: "" };
  } catch (e) {
    return { ok: false, entries: [], reason: `Chain read failed: ${String(e).slice(0, 120)}` };
  }
}

// ---- signing (vendored gno-js-client, Tap Dojo pattern) ----

let gnojs: any = null;
let gnojsFailed = false;

export async function loadGnojs(): Promise<any> {
  if (gnojs) return gnojs;
  if (gnojsFailed) throw new Error("signing library failed to load");
  try {
    gnojs = await import(/* @vite-ignore */ "../vendor/gno-js-client.mjs");
    return gnojs;
  } catch {
    gnojsFailed = true;
    throw new Error("signing library failed to load. Check your connection, then reload.");
  }
}

let provider: any = null;
let providerPromise: Promise<any> | null = null;

export async function getProvider(): Promise<any> {
  if (provider) return provider;
  if (!providerPromise) {
    providerPromise = (async () => {
      const lib = await loadGnojs();
      provider = await lib.GnoJSONRPCProvider.create(RPC_URL);
      return provider;
    })().catch((err) => {
      providerPromise = null;
      throw err;
    });
  }
  return providerPromise;
}

/**
 * The vendored wallet is created with fromPrivateKey, which sets only
 * the signer. Nothing ever calls wallet.connect(provider), so every
 * write would throw "provider not connected" inside signTransaction.
 * Connect lazily here, at the one choke point every write goes
 * through, so no call site can forget it.
 */
async function ensureWalletConnected(wallet: any): Promise<void> {
  try {
    if (wallet.getProvider && wallet.getProvider()) return;
  } catch {
    /* getProvider itself threw: fall through and connect below */
  }
  wallet.connect(await getProvider());
}

/** Plain-language version of a chain error. Raw chain text is never shown. */
export function humanizeTxError(raw: string): string {
  const text = String(raw || "");
  if (/account is not initialized/i.test(text)) {
    return "Your wallet has no testnet GNOT yet. Get free GNOT from the faucet, then try again.";
  }
  if (/insufficient/i.test(text)) {
    return "Not enough testnet GNOT for this. Top up free from the faucet.";
  }
  if (/out of gas/i.test(text)) {
    return "The tx ran out of gas. Try again.";
  }
  if (/sequence mismatch|wrong sequence/i.test(text)) {
    return "That tx got out of order. Try again.";
  }
  if (/invalid (player|score|character|day id)/i.test(text)) {
    return "That score did not pass the realm checks. Try again with a fresh run.";
  }
  if (/timeout|timed out|network error|failed to fetch/i.test(text)) {
    return "The chain took too long to answer. Check your connection and try again.";
  }
  if (/provider not connected/i.test(text)) {
    return "Your wallet is not connected to the chain. Reload the app and try again.";
  }
  return "That did not go through. Try again.";
}

/** True when the error means the wallet is broke, so the app can point at the faucet. */
export function isNoFundsError(raw: string): boolean {
  return /account is not initialized|insufficient/i.test(String(raw || ""));
}

export interface SendResult {
  ok: boolean;
  hash: string;
  error?: string;
  needsFaucet?: boolean;
}

/** One realm tx. Endpoint and fee are passed explicitly at the call.
 *  pkgPath defaults to the submit realm (v2). `funds` is the exact
 *  amount sent with the MsgCall (Phase 7 paid calls: BuyCharacter /
 *  PayContinue); undefined sends nothing. */
export async function sendRealmTx(
  wallet: any,
  funcName: string,
  args: string[],
  pkgPath: string = SUBMIT_REALM_PKGPATH,
  funds?: Map<string, number>,
): Promise<SendResult> {
  try {
    await ensureWalletConnected(wallet);
    const out = await wallet.callMethod(
      pkgPath,
      funcName,
      args,
      TX_ENDPOINT,
      funds,
      undefined,
      TX_FEE,
    );
    const result = out || {};
    const hash = result.hash || "";
    let badBase: any = null;
    if (result.check_tx?.ResponseBase?.Error) badBase = result.check_tx.ResponseBase;
    if (result.deliver_tx?.ResponseBase?.Error) badBase = result.deliver_tx.ResponseBase;
    if (badBase) {
      const raw = badBase.Log || badBase.Info || "unknown error";
      return { ok: false, hash, error: humanizeTxError(raw), needsFaucet: isNoFundsError(raw) };
    }
    return { ok: true, hash };
  } catch (err: any) {
    const raw = err?.message || String(err);
    return { ok: false, hash: "", error: humanizeTxError(raw), needsFaucet: isNoFundsError(raw) };
  }
}

/** Raw abci_query read (the Onyx RPC pattern from streak-survivor). */
async function rpcQuery(path: string, expr: string): Promise<string> {
  const url =
    RPC_URL + "/abci_query?path=" +
    encodeURIComponent('"' + path + '"') + "&data=0x" + toHex(expr);
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("RPC answered " + res.status);
  const json = await res.json();
  const response = (json.result && json.result.response) || {};
  const base = response.ResponseBase || response;
  if (base.Error) throw new Error(base.Log || "realm call failed");
  const data = base.Data || base.data;
  if (!data) throw new Error("RPC gave no value");
  return fromBase64(data);
}

/** Wallet balance in ugnot. One retry, the Onyx RPC drops connections. */
export async function fetchBalance(address: string): Promise<number> {
  let lastErr: any = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const text = await rpcQuery("bank/balances/" + address, "");
      const raw = JSON.parse(text);
      const coins = String(raw || "").split(",");
      let ugnot = 0;
      for (const coin of coins) {
        const c = coin.trim();
        if (c.slice(-5) === "ugnot") ugnot = parseInt(c.slice(0, -5), 10);
      }
      return ugnot;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}

export function txUrl(hash: string): string {
  return EXPLORER_TX + hash;
}

/**
 * Submit a run's score on chain through a signed wallet tx. The
 * player is the tx caller: realm v2 reads it from
 * cur.Previous().Address(), so no player argument is sent at all.
 */
export async function submitScoreToChain(
  wallet: any,
  entry: BoardEntry,
): Promise<SendResult> {
  const dayId = entry.dayId ?? "";
  // v2 shape: NO player argument. The realm reads the player from
  // the tx caller (cur.Previous().Address()), so a signed tx can
  // only record a score for its own signer.
  return sendRealmTx(wallet, "SubmitScore", [
    String(entry.score),
    entry.character,
    dayId,
  ]);
}

/** Raw Render text for any realm path (owns/..., continues/...). */
export async function queryRealmRender(path: string): Promise<string | null> {
  try {
    const data = `0x${toHex(`${REALM_PKGPATH}:${path}`)}`;
    const res = await fetch(
      `${RPC_URL}/abci_query?path=%22vm%2Fqrender%22&data=${data}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      result?: { response?: { ResponseBase?: { Data?: string; Error?: string } } };
    };
    const base = json.result?.response?.ResponseBase;
    if (!base || base.Error) return null;
    return fromBase64(base.Data ?? "");
  } catch {
    return null;
  }
}

/** Phase 7: does this address own a character? Astra is always yes. */
export async function fetchOwns(addr: string, character: string): Promise<boolean | null> {
  const text = await queryRealmRender(`owns/${addr}/${character}`);
  if (text === null) return null;
  return text.trim() === "yes";
}

/** Phase 7: how many paid continue credits does this address hold? */
export async function fetchContinueCredits(addr: string): Promise<number | null> {
  const text = await queryRealmRender(`continues/${addr}`);
  if (text === null) return null;
  const n = Number(text.trim());
  return Number.isFinite(n) ? n : null;
}

/** Phase 7: buy Raven (50 GNOT) or Zero (100 GNOT). Sends the exact
 *  price with the call; the realm rejects any other amount. */
export async function buyCharacterToChain(
  wallet: any,
  character: string,
): Promise<SendResult> {
  const price = CHARACTER_PRICES_UGNOT[character];
  if (!price) return { ok: false, hash: "", error: "That character is free, no need to buy it." };
  return sendRealmTx(wallet, "BuyCharacter", [character], SUBMIT_REALM_PKGPATH, new Map([["ugnot", price]]));
}

/** Phase 7: buy one continue credit (exactly 10 GNOT sent). */
export async function payContinueToChain(wallet: any): Promise<SendResult> {
  return sendRealmTx(wallet, "PayContinue", [], SUBMIT_REALM_PKGPATH, new Map([["ugnot", CONTINUE_PRICE_UGNOT]]));
}

/** True when the submit realm (v2) answers a render, i.e. it is
 *  deployed and readable. False when it is not deployed yet (or the
 *  RPC cannot be reached). Never throws. */
export async function probeSubmitRealm(): Promise<boolean> {
  try {
    const data = `0x${toHex(`${SUBMIT_REALM_PKGPATH}:`)}`;
    const res = await fetch(
      `${RPC_URL}/abci_query?path=%22vm%2Fqrender%22&data=${data}`,
      { signal: AbortSignal.timeout(8000) },
    );
    if (!res.ok) return false;
    const json = (await res.json()) as {
      result?: { response?: { ResponseBase?: { Data?: string; Error?: string } } };
    };
    const base = json.result?.response?.ResponseBase;
    return !!base && !base.Error && !!(base.Data ?? "");
  } catch {
    return false;
  }
}
