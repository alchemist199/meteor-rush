// Adena wallet (the Gno.land browser extension) integration (Phase 5,
// Tap Dojo pattern). Official docs: https://docs.adena.app/integrations/
// Verified against the extension source itself
// (github.com/onbloc/adena-wallet, packages/adena-extension/src/inject.ts
// and src/inject/types/transactions.ts):
// - window.adena is injected when the extension is installed; if it is
//   missing, docs say to send the user to https://adena.app/.
// - adena.AddEstablish("name") whitelists the domain, then
//   adena.GetAccount() returns the connected account.
// - adena.DoContract takes FLAT {messages, memo?}: no "tx:" wrapper and
//   no gas params. The docs' "Code" block shows a tx: wrapper, but the
//   concrete /vm.m_call and /bank.MsgSend samples and the extension's
//   TransactionParams type are all flat, so flat is what we send.
//   Adena simulates the tx itself to set gas, so the fee is Adena's,
//   not the app's 0.05 GNOT flat fee: the user sees the fee in Adena's
//   approval popup before anything is signed.
// - adena.SwitchNetwork(chainId) moves Adena to another network.
// - adena.On("changedAccount", cb) fires when the user switches account.
import { CHAIN_ID, SUBMIT_REALM_PKGPATH } from "./gno";
import { humanizeTxError, isNoFundsError, type SendResult } from "./gno";

export const ADENA_APP_URL = "https://adena.app/";
export const ADENA_NOT_INSTALLED = "ADENA_NOT_INSTALLED";

declare global {
  interface Window {
    adena?: AdenaApi;
  }
}

export interface AdenaMessage {
  type: string;
  value: Record<string, unknown>;
}

export interface AdenaResponse {
  code: number;
  status: string;
  type: string;
  message: string;
  data: any;
}

export interface AdenaApi {
  version?: string;
  AddEstablish: (name: string, chainIds?: string | string[]) => Promise<AdenaResponse>;
  GetAccount: () => Promise<AdenaResponse>;
  DoContract: (
    params: { messages: AdenaMessage[]; memo?: string },
    options?: { withNotification?: boolean; isVisibleResult?: boolean } | boolean,
  ) => Promise<AdenaResponse>;
  SwitchNetwork: (chainId: string) => Promise<AdenaResponse>;
  On: (eventName: string, callback: (message: string) => void) => boolean;
}

export function isAdenaInstalled(): boolean {
  try {
    return typeof window !== "undefined" && !!(window as any).adena;
  } catch {
    return false;
  }
}

function getAdena(): AdenaApi {
  const a = (window as any).adena as AdenaApi | undefined;
  if (!a) throw new Error(ADENA_NOT_INSTALLED);
  return a;
}

function isOk(res: AdenaResponse | undefined): boolean {
  if (!res) return false;
  if (res.status === "failure") return false;
  if (typeof res.code === "number" && res.code !== 0) return false;
  return true;
}

function accountFromResponse(res: AdenaResponse): { address: string; chainId: string } {
  const data = (res && res.data) || {};
  const inner = data.data || {};
  const address = data.address || inner.address || "";
  const chainId = data.chainId || data.chain_id || inner.chainId || inner.chain_id || "";
  if (!address) throw new Error("Adena did not return an address.");
  return { address, chainId };
}

/** Plain-language version of an Adena failure. Raw text is never shown. */
export function humanizeAdenaError(err: any): string {
  const text = String((err && err.message) || err || "");
  if (text === ADENA_NOT_INSTALLED || /not installed/i.test(text)) {
    return "Adena wallet is not installed in this browser.";
  }
  if (/user rejected|rejected by user|user denied|denied by user|cancelled by user/i.test(text)) {
    return "You cancelled that in Adena. Nothing was sent.";
  }
  if (/1000|not established|establish/i.test(text)) {
    return "Adena is not connected. Connect it again from the login screen.";
  }
  if (/wrong network/i.test(text)) return text;
  return humanizeTxError(text);
}

/**
 * Full connect: establish (whitelists this domain in Adena) + read the
 * account. If Adena sits on another network, ask it to switch to the
 * Onyx testnet first, then re-read the account.
 */
export async function connectAdena(): Promise<{ address: string }> {
  const adena = getAdena();
  const est = await adena.AddEstablish("Meteor Rush");
  if (!isOk(est)) {
    throw new Error(humanizeAdenaError(est && est.message ? est.message : "Adena refused the connection."));
  }
  let acct = accountFromResponse(await adena.GetAccount());
  if (acct.chainId && acct.chainId !== CHAIN_ID) {
    const sw = await adena.SwitchNetwork(CHAIN_ID);
    if (!isOk(sw)) {
      throw new Error("Adena is on the wrong network. Switch it to the Onyx testnet in Adena, then try again.");
    }
    acct = accountFromResponse(await adena.GetAccount());
  }
  return { address: acct.address };
}

/**
 * Silent reconnect for boot: GetAccount first (works when this domain is
 * already whitelisted), full connect only if that fails. Never prompts a
 * first-time visitor: boot swallows any failure and stays logged out.
 */
export async function reconnectAdena(): Promise<{ address: string }> {
  const adena = getAdena();
  try {
    const acct = accountFromResponse(await adena.GetAccount());
    if (acct.chainId && acct.chainId !== CHAIN_ID) {
      const sw = await adena.SwitchNetwork(CHAIN_ID);
      if (!isOk(sw)) throw new Error("wrong network");
      return accountFromResponse(await adena.GetAccount());
    }
    return acct;
  } catch {
    return connectAdena();
  }
}

/** Listen for the user switching account inside Adena. False if unsupported. */
export function onAdenaAccountChanged(cb: (address: string) => void): boolean {
  try {
    const adena = getAdena();
    if (typeof adena.On !== "function") return false;
    return adena.On("changedAccount", cb) === true;
  } catch {
    return false;
  }
}

// ---- Writes through Adena (same SendResult shape as the local path) ----

function fundsToSend(funds: Map<string, number> | undefined): string {
  if (!funds) return "";
  const ugnot = funds.get("ugnot") ?? 0;
  return ugnot > 0 ? `${ugnot}ugnot` : "";
}

/** Pull a chain error out of a DoContract result, either casing. */
function txErrorFromData(data: any): string | null {
  const cands = [data?.checkTx, data?.check_tx, data?.deliverTx, data?.deliver_tx];
  for (const c of cands) {
    if (!c) continue;
    const base = c.ResponseBase ?? c;
    if (base && base.Error) return String(base.Log || base.Info || "unknown error");
    if (typeof base?.log === "string" && base.log) return base.log;
  }
  return null;
}

function adenaResultToSendResult(res: AdenaResponse): SendResult {
  const data = (res && res.data) || {};
  const hash = data.hash || "";
  if (!isOk(res)) {
    const raw = txErrorFromData(data) || res.message || "unknown error";
    return { ok: false, hash, error: humanizeTxError(raw), needsFaucet: isNoFundsError(raw) };
  }
  const raw = txErrorFromData(data);
  if (raw) {
    return { ok: false, hash, error: humanizeTxError(raw), needsFaucet: isNoFundsError(raw) };
  }
  return { ok: true, hash };
}

/** One realm call, signed and broadcast by Adena. Same contract as sendRealmTx.
 *  pkgPath defaults to the submit realm (v2). */
export async function adenaSendRealmTx(
  address: string,
  funcName: string,
  args: string[],
  funds: Map<string, number> | undefined,
  pkgPath: string = SUBMIT_REALM_PKGPATH,
): Promise<SendResult> {
  try {
    const adena = getAdena();
    const res = await adena.DoContract({
      messages: [
        {
          type: "/vm.m_call",
          value: {
            caller: address,
            send: fundsToSend(funds),
            pkg_path: pkgPath,
            func: funcName,
            args,
          },
        },
      ],
    });
    return adenaResultToSendResult(res);
  } catch (err: any) {
    const raw = (err && err.message) || String(err);
    return { ok: false, hash: "", error: humanizeAdenaError(raw), needsFaucet: isNoFundsError(raw) };
  }
}
