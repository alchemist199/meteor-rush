import { useEffect, useRef, useState } from "react";
import {
  onGameOver,
  onHud,
  onLevelUp,
  type GameOverStats,
  type HudState,
  type LevelUpOption,
} from "./game/bridge";
import { CHARACTERS, CHARACTER_ORDER, isCharacterId, type CharacterId } from "./game/characters";
import { todayGoal, type RunMode } from "./game/daily";
import {
  addScore,
  bestDailyScore,
  loadBoard,
  localEntry,
  type BoardEntry,
} from "./game/leaderboard";
import {
  CHARACTER_PRICES_UGNOT,
  CONTINUE_PRICE_UGNOT,
  FAUCET_URL,
  MIN_CONTINUE_UGNOT,
  MIN_SUBMIT_UGNOT,
  buyCharacterToChain,
  fetchContinueCredits,
  fetchOwns,
  fetchBalance,
  fetchChainBoard,
  payContinueToChain,
  probeSubmitRealm,
  shortAddr,
  submitScoreToChain,
  txUrl,
} from "./lib/gno";
import {
  ADENA_APP_URL,
  ADENA_NOT_INSTALLED,
  adenaSendRealmTx,
  connectAdena,
  humanizeAdenaError,
  isAdenaInstalled,
  onAdenaAccountChanged,
  reconnectAdena,
} from "./lib/adena";
import { getTelegram, type TgUser } from "./lib/telegram";
import {
  WALLET_KIND_STORAGE,
  importWallet,
  loadKeyAndMnemonic,
  loadWalletKind,
  makeFreshWallet,
  saveKeyAndMnemonic,
  walletFromPrivHex,
  type PendingWallet,
  type WalletKind,
} from "./lib/wallet";
import { abandonRun, chooseUpgrade, createGame, destroyGame, fireUltimate, isMuted, pauseGame, resumeGame, resumeRun, startRun, toggleMute } from "./game/boot";

type Screen = "menu" | "playing" | "over";

const BEST_KEY = "meteor-rush-best";

// Test-only hook (?unlock=1): all three characters count as owned,
// no chain query. Same class as the ?day= / ?renderer= / ?fx= hooks:
// the suites that play Raven / Zero need them selectable without
// paying 50 / 100 real testnet GNOT per run. Real play never has it.
const UNLOCK_ALL =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("unlock") === "1";

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function BoardList({ entries, highlight }: { entries: BoardEntry[]; highlight?: number }) {
  if (entries.length === 0) {
    return <p className="board-empty">No runs yet. Be the first.</p>;
  }
  return (
    <ol className="board-list">
      {entries.map((e, i) => (
        <li key={`${e.date}-${i}`} className={i === highlight ? "board-row you" : "board-row"}>
          <span className="board-rank">#{i + 1}</span>
          <span className="board-name">{e.name} · {CHARACTERS[e.character].name}</span>
          <span className="board-score">{e.score.toLocaleString()}</span>
        </li>
      ))}
    </ol>
  );
}

function ImportForm({
  importText,
  setImportText,
  importError,
  importBusy,
  onImport,
}: {
  importText: string;
  setImportText: (v: string) => void;
  importError: string;
  importBusy: boolean;
  onImport: () => void;
}) {
  return (
    <div className="import-form">
      <textarea
        value={importText}
        onChange={(e) => setImportText(e.target.value)}
        placeholder="Paste your 12 words, separated by spaces"
        rows={3}
        className="import-input"
      />
      {importError && <p className="auth-error">{importError}</p>}
      <button className="btn-primary import-btn" disabled={importBusy || !importText.trim()} onClick={onImport}>
        {importBusy ? "Restoring…" : "Restore wallet"}
      </button>
    </div>
  );
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<Screen>("menu");
  // Phase 7.2: pause overlay (Esc on desktop, the ⏸ button in the
  // HUD on every platform, including the Telegram Mini App).
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState<HudState>({
    hp: 100, maxHp: 100, score: 0, timeSec: 0, destroyed: 0,
    level: 1, xp: 0, xpNext: 40, shieldCharges: 0, rapidActive: false, boss: null,
    character: "astra",
    ult: { name: "Plasma Barrage", charge: 0, ready: false, cooldownSec: 0 },
    muted: false,
    daily: null,
  });
  const [over, setOver] = useState<GameOverStats | null>(null);
  const [levelUp, setLevelUp] = useState<LevelUpOption[] | null>(null);
  const [best, setBest] = useState<number>(() => Number(localStorage.getItem(BEST_KEY) ?? 0) || 0);
  // Phase 3: picked character, saved between visits.
  const [charId, setCharId] = useState<CharacterId>(() => {
    const saved = localStorage.getItem("meteor-rush-char");
    return isCharacterId(saved) ? saved : "astra";
  });
  const [muted, setMuted] = useState<boolean>(() => isMuted());
  // Phase 4: daily challenge + local leaderboard.
  const [dailyGoal] = useState(() => todayGoal());
  const [dailyBest, setDailyBest] = useState<number>(() => bestDailyScore(todayGoal().dayId));
  const [classicBoard, setClassicBoard] = useState<BoardEntry[]>(() => loadBoard("classic"));
  const [overBoard, setOverBoard] = useState<BoardEntry[]>([]);
  const [overRank, setOverRank] = useState<number>(-1);
  // Phase 5: on-chain board (live realm) + wallet + signed submit.
  const [chainBoard, setChainBoard] = useState<BoardEntry[] | null>(null);
  const [chainError, setChainError] = useState<string>("");
  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [pendingWallet, setPendingWallet] = useState<PendingWallet | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [saveHash, setSaveHash] = useState<string>("");
  // null = not probed yet (button shows, honest error covers a
  // failure); false = the submit realm is not deployed yet.
  const [submitLive, setSubmitLive] = useState<boolean | null>(null);
  const [saveError, setSaveError] = useState<string>("");
  const [saveNeedsFaucet, setSaveNeedsFaucet] = useState(false);
  const [overEntry, setOverEntry] = useState<BoardEntry | null>(null);
  // Phase 5 login: one wallet system (in-app 12 words, Adena, or
  // Telegram auto-login). walletObj is the in-app signer, null for Adena.
  const [walletKind, setWalletKind] = useState<WalletKind>(() => loadWalletKind());
  const [walletObj, setWalletObj] = useState<any>(null);
  const [tgUser, setTgUser] = useState<TgUser | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [adenaMissing, setAdenaMissing] = useState(false);
  const [walletSecrets, setWalletSecrets] = useState<{ mnemonic: string | null; privHex: string | null }>({ mnemonic: null, privHex: null });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportRevealed, setExportRevealed] = useState(false);
  const [exportCopied, setExportCopied] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);
  // Phase 6: portrait layout (Telegram Mini App + phones). Tracks
  // orientation so the hint text and touch controls match the screen.
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(orientation: portrait)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(orientation: portrait)");
    const onChange = () => setIsPortrait(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  // Phase 7.1: the ▲▼ buttons are gone everywhere (drag is the only
  // move control on touch screens), the EVENT banner, paid
  // characters, Continue, and the mid-run save button.
  const [eventOpen, setEventOpen] = useState(false);
  const [ownedChars, setOwnedChars] = useState<CharacterId[]>(() =>
    UNLOCK_ALL ? ["astra", "raven", "zero"] : ["astra"],
  );
  const [buyBusy, setBuyBusy] = useState<CharacterId | null>(null);
  const [buyError, setBuyError] = useState("");
  const [continueState, setContinueState] = useState<"idle" | "busy" | "error">("idle");
  const [continueError, setContinueError] = useState("");
  const [midSaveState, setMidSaveState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [midSaveHash, setMidSaveHash] = useState("");
  const [midSaveError, setMidSaveError] = useState("");
  const bootedRef = useRef(false);
  const adenaListenerOn = useRef(false);

  // Phase 7: ownership comes from the realm (owns/<addr>/<char>).
  // Astra is free and always owned. A failed read leaves the paid
  // characters locked; buying one you already own just errors
  // "already owned" from the realm, so nothing is ever double-paid.
  const refreshOwned = async (addr: string) => {
    if (UNLOCK_ALL) {
      setOwnedChars(["astra", "raven", "zero"]);
      return;
    }
    const next: CharacterId[] = ["astra"];
    for (const id of ["raven", "zero"] as CharacterId[]) {
      try {
        if (await fetchOwns(addr, id)) next.push(id);
      } catch { /* read failed: stays locked */ }
    }
    setOwnedChars(next);
    // A saved pick from another wallet must not survive here: if the
    // picked character is not owned by this wallet, fall back to Astra.
    setCharId((prev) => (next.includes(prev) ? prev : "astra"));
  };
  useEffect(() => {
    if (walletAddr) void refreshOwned(walletAddr);
    else setOwnedChars(UNLOCK_ALL ? ["astra", "raven", "zero"] : ["astra"]);
  }, [walletAddr]);

  const refreshChainBoard = async () => {
    const r = await fetchChainBoard();
    if (r.ok) {
      setChainBoard(r.entries);
      setChainError("");
    } else {
      setChainBoard(null);
      setChainError(r.reason);
    }
  };

  const refreshBalance = async (addr: string) => {
    try {
      setWalletBalance(await fetchBalance(addr));
    } catch {
      setWalletBalance(null);
    }
  };

  // Follow the account the user picks inside Adena. Registered once,
  // on the first Adena connect; the guard keeps a reload from adding
  // a second listener. An empty address (disconnected in Adena) drops
  // the session back to the login screen.
  const subscribeAdena = () => {
    if (adenaListenerOn.current) return;
    const ok = onAdenaAccountChanged((address) => {
      if (!address) {
        try { localStorage.removeItem(WALLET_KIND_STORAGE); } catch { /* ignore */ }
        setWalletObj(null);
        setWalletKind("local");
        setWalletAddr(null);
        setWalletSecrets({ mnemonic: null, privHex: null });
        return;
      }
      setWalletAddr(address);
    });
    if (ok) adenaListenerOn.current = true;
  };

  // Login boot, once. Telegram first (auto-login, no button), then a
  // returning Adena user (silent reconnect, never prompts), then a
  // saved in-app wallet. Any failure just leaves the login screen up.
  const bootWallet = async () => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    const tg = await getTelegram();
    setTgUser(tg.user);
    if (tg.isTelegram && tg.user) {
      // Telegram Mini App: log in with the Telegram account. A returning
      // user reloads their wallet from CloudStorage; a first-timer gets a
      // fresh RANDOM wallet generated on the spot, no button to press.
      // The key is never derived from the Telegram user id: that id is
      // public, anyone who knows it could rebuild the wallet.
      setAuthBusy(true);
      try {
        const stored = await loadKeyAndMnemonic();
        if (stored.privHex) {
          const { wallet, address } = await walletFromPrivHex(stored.privHex);
          setWalletObj(wallet);
          setWalletAddr(address);
          setWalletKind("local");
          setWalletSecrets({ mnemonic: stored.mnemonic, privHex: stored.privHex });
          try { localStorage.setItem(WALLET_KIND_STORAGE, "local"); } catch { /* ignore */ }
          setAuthBusy(false);
          void refreshBalance(address);
          return;
        }
        const fresh = await makeFreshWallet();
        await saveKeyAndMnemonic(fresh.privHex, fresh.mnemonic);
        const { wallet, address } = await walletFromPrivHex(fresh.privHex);
        setWalletObj(wallet);
        setWalletAddr(address);
        setWalletKind("local");
        setWalletSecrets({ mnemonic: fresh.mnemonic, privHex: fresh.privHex });
        try { localStorage.setItem(WALLET_KIND_STORAGE, "local"); } catch { /* ignore */ }
        setAuthBusy(false);
        void refreshBalance(address);
      } catch {
        // Auto-setup failed: fall through to the login screen, where the
        // usual Create wallet / Adena buttons still work.
        setAuthBusy(false);
        setAuthError("Could not set up your Telegram wallet. Try the buttons below.");
      }
      return;
    }
    if (loadWalletKind() === "adena") {
      if (!isAdenaInstalled()) return;
      try {
        const { address } = await reconnectAdena();
        setWalletObj(null);
        setWalletKind("adena");
        setWalletAddr(address);
        setWalletSecrets({ mnemonic: null, privHex: null });
        subscribeAdena();
        void refreshBalance(address);
      } catch { /* not connected yet: stay on the login screen */ }
      return;
    }
    const stored = await loadKeyAndMnemonic();
    if (!stored.privHex) return;
    try {
      const { wallet, address } = await walletFromPrivHex(stored.privHex);
      setWalletObj(wallet);
      setWalletAddr(address);
      setWalletKind("local");
      setWalletSecrets({ mnemonic: stored.mnemonic, privHex: stored.privHex });
      void refreshBalance(address);
    } catch {
      setWalletAddr(null);
    }
  };

  useEffect(() => {
    if (!hostRef.current) return;
    createGame(hostRef.current);
    void bootWallet();
    void refreshChainBoard();
    const offHud = onHud(setHud);
    const offOver = onGameOver((s) => {
      setOver(s);
      setBest(s.best);
      // Phase 4: save the run to the right local board.
      const entry = localEntry(s.score, s.character, s.level, s.destroyed, s.timeSec, s.dayId);
      setOverEntry(entry);
      setSaveState("idle");
      setSaveHash("");
      setSaveError("");
      setSaveNeedsFaucet(false);
      setMidSaveState("idle");
      setMidSaveHash("");
      setMidSaveError("");
      setContinueState("idle");
      setContinueError("");
      // Is the submit realm (v2) live yet? If the probe says no, the
      // game-over screen says so plainly instead of offering a button
      // that can only fail. A probe that cannot reach the RPC leaves
      // submitLive null, and the button stays, with the honest
      // error path covering a failure.
      void probeSubmitRealm().then(setSubmitLive);
      if (s.mode === "daily" && s.dayId) {
        const { board, rank } = addScore("daily", entry, s.dayId);
        setOverBoard(board);
        setOverRank(rank);
        setDailyBest(bestDailyScore(s.dayId));
      } else {
        const { board, rank } = addScore("classic", entry);
        setOverBoard(board);
        setOverRank(rank);
        setClassicBoard(board);
      }
      setScreen("over");
    });
    const offLevelUp = onLevelUp((opts) => {
      setLevelUp(opts);
      // Phase 7.2: a fresh level-up modal is a fresh chance to save.
      // Before this the mid-run save state stuck at "done" after the
      // first save in a run, so the button never came back at later
      // levels and a low early score could not be replaced by the
      // higher one. The realm keeps only each player's best score,
      // so re-saving is safe: a higher score replaces the old entry,
      // a lower one never does.
      if (opts) {
        setMidSaveState("idle");
        setMidSaveHash("");
        setMidSaveError("");
      }
    });
    return () => {
      offHud();
      offOver();
      offLevelUp();
      destroyGame();
    };
  }, []);

  const play = (mode: RunMode = "classic") => (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    setOver(null);
    setLevelUp(null);
    setPaused(false);
    setMidSaveState("idle");
    setMidSaveHash("");
    setMidSaveError("");
    setContinueState("idle");
    setContinueError("");
    setScreen("playing");
    startRun(charId, mode);
  };

  const selectChar = (id: CharacterId) => {
    // Phase 7: a paid character that is not owned cannot be picked.
    // The Buy button on its card is the way in.
    if (!ownedChars.includes(id)) return;
    setCharId(id);
    try {
      localStorage.setItem("meteor-rush-char", id);
    } catch {
      // storage unavailable, pick still applies for this visit
    }
  };

  const onToggleMute = () => setMuted(toggleMute());

  const onFireUlt = (e: React.MouseEvent<HTMLButtonElement>) => {
    fireUltimate();
    e.currentTarget.blur();
  };

  const pickUpgrade = (id: string) => {
    chooseUpgrade(id);
  };

  // Phase 5 login: make a fresh wallet (12 words to save, stored only
  // after the user confirms they saved them).
  const onMakeWallet = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError("");
    setAdenaMissing(false);
    try {
      setPendingWallet(await makeFreshWallet());
    } catch {
      setAuthError("Could not make a wallet. Try again.");
    }
    setAuthBusy(false);
  };

  const onConfirmSavedWords = async () => {
    if (!pendingWallet) return;
    setAuthBusy(true);
    try {
      await saveKeyAndMnemonic(pendingWallet.privHex, pendingWallet.mnemonic);
      try { localStorage.setItem(WALLET_KIND_STORAGE, "local"); } catch { /* ignore */ }
      const { wallet, address } = await walletFromPrivHex(pendingWallet.privHex);
      setWalletObj(wallet);
      setWalletAddr(address);
      setWalletKind("local");
      setWalletSecrets({ mnemonic: pendingWallet.mnemonic, privHex: pendingWallet.privHex });
      setPendingWallet(null);
      void refreshBalance(address);
    } catch {
      setAuthError("Could not open the wallet. Try again.");
    }
    setAuthBusy(false);
  };

  const onConnectAdena = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    setAuthError("");
    setAdenaMissing(false);
    try {
      if (!isAdenaInstalled()) {
        setAuthBusy(false);
        setAdenaMissing(true);
        setAuthError("Adena wallet is not installed in this browser.");
        return;
      }
      const { address } = await connectAdena();
      try { localStorage.setItem(WALLET_KIND_STORAGE, "adena"); } catch { /* ignore */ }
      setWalletObj(null);
      setWalletKind("adena");
      setWalletAddr(address);
      setWalletSecrets({ mnemonic: null, privHex: null });
      setAuthBusy(false);
      subscribeAdena();
      void refreshBalance(address);
    } catch (err: any) {
      const msg = (err && err.message) || "Could not connect Adena. Try again.";
      setAuthBusy(false);
      setAuthError(humanizeAdenaError(msg));
      setAdenaMissing(msg === ADENA_NOT_INSTALLED || /not installed/i.test(msg));
    }
  };

  // Adena only. The in-app wallet has no disconnect on purpose: there
  // IS a seed import screen now, so this is safe, but dropping the
  // in-app key from here would still strand a user who never saved
  // their words. Adena disconnect just ends the session; the keys
  // stay in the extension.
  const onDisconnectAdena = () => {
    if (walletKind !== "adena") return;
    try { localStorage.removeItem(WALLET_KIND_STORAGE); } catch { /* ignore */ }
    setWalletObj(null);
    setWalletKind("local");
    setWalletAddr(null);
    setWalletSecrets({ mnemonic: null, privHex: null });
    setSettingsOpen(false);
  };

  // Seed import (new in Meteor Rush). Replaces the wallet on this
  // device with the one the words rebuild, so the warning next to the
  // form matters: save the current words first.
  const onImportWallet = async () => {
    if (importBusy) return;
    setImportBusy(true);
    setImportError("");
    const r = await importWallet(importText);
    if ("error" in r) {
      setImportError(r.error);
      setImportBusy(false);
      return;
    }
    await saveKeyAndMnemonic(r.privHex, r.mnemonic);
    try { localStorage.setItem(WALLET_KIND_STORAGE, "local"); } catch { /* ignore */ }
    setWalletObj(r.wallet);
    setWalletAddr(r.address);
    setWalletKind("local");
    setWalletSecrets({ mnemonic: r.mnemonic, privHex: r.privHex });
    setImportText("");
    setImportBusy(false);
    setShowImport(false);
    setSettingsOpen(false);
    void refreshBalance(r.address);
  };

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      if (label === "addr") {
        setCopiedAddr(true);
        setTimeout(() => setCopiedAddr(false), 2000);
      } else {
        setExportCopied(label);
        setTimeout(() => setExportCopied(""), 2000);
      }
    } catch { /* clipboard unavailable */ }
  };

  // Phase 5: sign the run's score onto the Gno leaderboard. One wallet
  // system: Adena mode signs through the extension (Adena sets the fee
  // itself, shown in its approval popup), the in-app wallet signs
  // locally with the flat 0.05 GNOT fee. Shared by the game-over
  // button and the Phase 7 mid-run save button in the level-up modal.
  const doSave = async (entry: BoardEntry): Promise<{ ok: boolean; hash: string; error: string; needsFaucet: boolean }> => {
    if (!walletAddr) return { ok: false, hash: "", error: "Log in first.", needsFaucet: false };
    try {
      const balance = await fetchBalance(walletAddr);
      setWalletBalance(balance);
      if (balance < MIN_SUBMIT_UGNOT) {
        return { ok: false, hash: "", error: "Not enough testnet GNOT for this. Top up free from the faucet.", needsFaucet: true };
      }
      const r = walletKind === "adena"
        ? await adenaSendRealmTx(walletAddr, "SubmitScore", [
            String(entry.score),
            entry.character,
            entry.dayId ?? "",
          ], undefined)
        : walletObj
          ? await submitScoreToChain(walletObj, entry)
          : { ok: false, hash: "", error: "No wallet loaded. Log in again.", needsFaucet: false };
      if (r.ok) {
        void refreshChainBoard();
        void refreshBalance(walletAddr);
        return { ok: true, hash: r.hash, error: "", needsFaucet: false };
      }
      return { ok: false, hash: "", error: r.error ?? "That did not go through. Try again.", needsFaucet: Boolean(r.needsFaucet) };
    } catch {
      return { ok: false, hash: "", error: "The chain took too long to answer. Check your connection and try again.", needsFaucet: false };
    }
  };

  const onSaveScore = async () => {
    if (!overEntry || !walletAddr || saveState === "busy") return;
    setSaveState("busy");
    setSaveError("");
    setSaveNeedsFaucet(false);
    const r = await doSave(overEntry);
    if (r.ok) {
      setSaveHash(r.hash);
      setSaveState("done");
    } else {
      setSaveState("error");
      setSaveError(r.error);
      setSaveNeedsFaucet(r.needsFaucet);
    }
  };

  // Phase 7: save the run's score mid-run, from the level-up modal.
  // Same tx as the game-over save, just the score so far (classic
  // board: a mid-run daily save would be overwritten by the final
  // one anyway).
  const onSaveMidRun = async () => {
    if (!walletAddr || midSaveState === "busy") return;
    setMidSaveState("busy");
    setMidSaveError("");
    const entry: BoardEntry = {
      name: shortAddr(walletAddr),
      character: hud.character,
      score: Math.floor(hud.score),
      level: hud.level,
      destroyed: hud.destroyed,
      timeSec: Math.floor(hud.timeSec),
      dayId: null,
      date: new Date().toISOString(),
    };
    const r = await doSave(entry);
    if (r.ok) {
      setMidSaveHash(r.hash);
      setMidSaveState("done");
    } else {
      setMidSaveState("error");
      setMidSaveError(r.error);
    }
  };

  // Phase 7: buy Raven (50 GNOT) or Zero (100 GNOT). The exact price
  // goes with the call; the realm rejects any other amount, so a
  // wrong price can never land. Astra is free and never reaches here.
  const onBuyCharacter = async (id: CharacterId) => {
    if (!walletAddr || buyBusy) return;
    const price = CHARACTER_PRICES_UGNOT[id] ?? 0;
    if (price <= 0) return;
    setBuyBusy(id);
    setBuyError("");
    try {
      const balance = await fetchBalance(walletAddr);
      setWalletBalance(balance);
      if (balance < price + 100_000) {
        setBuyError(`Not enough GNOT. ${CHARACTERS[id].name} costs ${price / 1_000_000} GNOT, you have ${(balance / 1_000_000).toLocaleString()}. Top up free from the faucet.`);
        setBuyBusy(null);
        return;
      }
      const r = walletKind === "adena"
        ? await adenaSendRealmTx(walletAddr, "BuyCharacter", [id], new Map([["ugnot", price]]))
        : walletObj
          ? await buyCharacterToChain(walletObj, id)
          : { ok: false, hash: "", error: "No wallet loaded. Log in again.", needsFaucet: false };
      if (r.ok) {
        setOwnedChars((prev) => (prev.includes(id) ? prev : [...prev, id]));
        selectChar(id);
        void refreshBalance(walletAddr);
      } else {
        setBuyError(r.error ?? "That did not go through. Try again.");
      }
    } catch {
      setBuyError("The chain took too long to answer. Check your connection and try again.");
    }
    setBuyBusy(null);
  };

  // Phase 7: Continue for 10 GNOT. The tx buys one continue credit
  // on chain; only when it lands does the run resume at the same
  // level with full HP. A rejected or failed tx leaves the game-over
  // screen exactly as it was, nothing is charged.
  const onContinue = async () => {
    if (!over || !walletAddr || continueState === "busy") return;
    setContinueState("busy");
    setContinueError("");
    try {
      const balance = await fetchBalance(walletAddr);
      setWalletBalance(balance);
      if (balance < MIN_CONTINUE_UGNOT) {
        setContinueState("error");
        setContinueError(`Not enough GNOT. Continue costs ${CONTINUE_PRICE_UGNOT / 1_000_000} GNOT, you have ${(balance / 1_000_000).toLocaleString()}. Top up free from the faucet.`);
        return;
      }
      const r = walletKind === "adena"
        ? await adenaSendRealmTx(walletAddr, "PayContinue", [], new Map([["ugnot", CONTINUE_PRICE_UGNOT]]))
        : walletObj
          ? await payContinueToChain(walletObj)
          : { ok: false, hash: "", error: "No wallet loaded. Log in again.", needsFaucet: false };
      if (r.ok) {
        void refreshBalance(walletAddr);
        // The credit is on chain now; resume the same run. If the
        // resume itself ever fails, the credit stays recorded and the
        // game-over screen stays up.
        if (resumeRun()) {
          setOver(null);
          setLevelUp(null);
          setSaveState("idle");
          setSaveHash("");
          setSaveError("");
          setSaveNeedsFaucet(false);
          setContinueState("idle");
          setScreen("playing");
        } else {
          setContinueState("error");
          setContinueError("Paid, but the run could not resume. Your 10 GNOT credit is on chain, try Play again.");
        }
      } else {
        setContinueState("error");
        setContinueError(r.error ?? "That did not go through. Try again.");
      }
    } catch {
      setContinueState("error");
      setContinueError("The chain took too long to answer. Check your connection and try again.");
    }
  };

  const goMenu = () => {
    setScreen("menu");
    void refreshChainBoard();
  };

  // Phase 7.2: pause / resume / quit. Quit ends the run and the
  // score is lost (abandonRun skips the game-over flow on purpose,
  // so nothing is saved anywhere).
  const onPause = () => {
    if (screen !== "playing" || levelUp) return;
    if (pauseGame()) setPaused(true);
  };
  const onResume = () => {
    if (resumeGame()) setPaused(false);
  };
  const onQuitRun = () => {
    abandonRun();
    setPaused(false);
    setLevelUp(null);
    goMenu();
  };

  // Phase 7.2: Esc toggles pause on desktop. Ignored while the
  // level-up modal is open (that modal is already a pause).
  useEffect(() => {
    if (screen !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (levelUp) return;
      if (paused) onResume();
      else onPause();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen, paused, levelUp]);

  const hpPct = Math.max(0, Math.round((hud.hp / hud.maxHp) * 100));
  const hpClass = hpPct > 50 ? "hp-high" : hpPct > 25 ? "hp-mid" : "hp-low";
  const xpPct = Math.max(0, Math.min(100, Math.round((hud.xp / hud.xpNext) * 100)));
  const bossPct = hud.boss ? Math.max(0, Math.round((hud.boss.hp / hud.boss.maxHp) * 100)) : 0;
  const picked = CHARACTERS[charId];
  // Menu board: the chain board when the RPC answered, the local
  // board when it did not. The tag says which one you are looking at.
  const menuBoard = chainBoard ?? classicBoard;
  const menuTag = chainBoard ? "ON-CHAIN" : "LOCAL";
  const menuNote = chainBoard
    ? "Live from the Gno realm."
    : "Chain read failed, showing this device.";
  const walletGnot = walletBalance === null ? null : walletBalance / 1_000_000;

  return (
    <div className="app">
      <div className="stage">
        <div className="phaser-host" ref={hostRef} />

        {screen === "playing" && (
          <div className="hud">
            <div className="hud-left">
              <div className="hud-label">{CHARACTERS[hud.character].name.toUpperCase()} · HP {hud.shieldCharges > 0 && <span className="shield-pips">{"◆".repeat(hud.shieldCharges)}</span>} {hud.rapidActive && <span className="rapid-badge">RAPID</span>}</div>
              <div className="hp-bar">
                <div className={`hp-fill ${hpClass}`} style={{ width: `${hpPct}%` }} />
                <span className="hp-text">{hud.hp} / {hud.maxHp}</span>
              </div>
              <div className="xp-row">
                <span className="hud-label">LV {hud.level}</span>
                <div className="xp-bar">
                  <div className="xp-fill" style={{ width: `${xpPct}%` }} />
                </div>
                <span className="xp-text">{hud.xp} / {hud.xpNext} XP</span>
              </div>
              <div className="ult-row">
                <span className="ult-label">{hud.ult.name}</span>
                <div className="ult-bar">
                  <div className="ult-fill" style={{ width: `${hud.ult.charge}%` }} />
                </div>
                <button
                  className={`ult-btn${hud.ult.ready ? " ready" : ""}`}
                  disabled={!hud.ult.ready}
                  onClick={onFireUlt}
                >
                  {hud.ult.ready ? "Use ult" : hud.ult.cooldownSec > 0 ? `Ult in ${hud.ult.cooldownSec}s` : `Ult ${hud.ult.charge}%`}
                </button>
              </div>
            </div>
            <div className="hud-center">
              <div className="hud-label">SCORE</div>
              <div className="hud-score">{hud.score.toLocaleString()}</div>
              {hud.daily && (
                <div className="daily-chip">
                  {hud.daily.done ? "Daily done!" : `${hud.daily.goalLabel}: ${hud.daily.progress}/${hud.daily.target}`}
                </div>
              )}
            </div>
            <div className="hud-right">
              <div className="hud-stat"><span>TIME</span><b>{fmtTime(hud.timeSec)}</b></div>
              <div className="hud-stat"><span>SMASHED</span><b>{hud.destroyed}</b></div>
              <button className="mute-btn" onClick={onPause} aria-label="Pause game" title="Pause (Esc)">⏸</button>
              <button className="mute-btn" onClick={onToggleMute}>{muted ? "Muted" : "Sound on"}</button>
            </div>
          </div>
        )}

        {screen === "playing" && hud.boss && (
          <div className="boss-bar">
            <div className="boss-label">{hud.boss.name}</div>
            <div className="boss-track">
              <div className="boss-fill" style={{ width: `${bossPct}%` }} />
              <span className="boss-text">{hud.boss.hp.toLocaleString()} / {hud.boss.maxHp.toLocaleString()}</span>
            </div>
          </div>
        )}

        {screen === "playing" && levelUp && (
          <div className="overlay levelup">
            <div className="levelup-panel">
              <div className="eyebrow">Level {hud.level}!</div>
              <h2>Pick one</h2>
              <div className="levelup-cards">
                {levelUp.map((opt) => (
                  <button
                    key={opt.id}
                    data-id={opt.id}
                    className={`levelup-card rarity-${opt.rarity.toLowerCase()}`}
                    onClick={() => pickUpgrade(opt.id)}
                  >
                    <div className="card-rarity">{opt.rarity.toUpperCase()}</div>
                    <div className="card-name">{opt.name}</div>
                    <div className="card-desc">{opt.desc}</div>
                  </button>
                ))}
              </div>
              {submitLive !== false && (
                <div className="levelup-save">
                  {midSaveState === "done" ? (
                    <div className="save-done">
                      Score saved on chain.{" "}
                      <a href={txUrl(midSaveHash)} target="_blank" rel="noopener noreferrer">See the tx ↗</a>
                    </div>
                  ) : (
                    <>
                      <button className="btn-ghost" onClick={onSaveMidRun} disabled={midSaveState === "busy"}>
                        {midSaveState === "busy" ? "Saving…" : "Save score on chain"}
                      </button>
                      {midSaveState === "error" && <div className="save-error">{midSaveError}</div>}
                    </>
                  )}
                  <p className="save-note">Saving costs a little testnet GNOT. Your run is already saved on this device either way.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {screen === "playing" && paused && (
          <div className="overlay pause">
            <div className="pause-panel">
              <div className="eyebrow">Paused</div>
              <h2>Take a breather</h2>
              <p className="pause-score">
                Score {hud.score.toLocaleString()} · {fmtTime(hud.timeSec)} · Level {hud.level}
              </p>
              <div className="pause-actions">
                <button className="btn-primary" onClick={onResume}>Resume</button>
                <button className="btn-ghost" onClick={onQuitRun}>Quit run</button>
              </div>
              <p className="pause-note">Quitting ends the run and the score is lost. Nothing is saved.</p>
            </div>
          </div>
        )}

        {screen === "playing" && (
          <div className="hint">
            {isPortrait
              ? "Drag to move. Shooting is automatic. Tap ⏸ to pause."
              : "Move with Up / Down, Left / Right, W S A D, or drag. Shooting is automatic. Space fires the ult. Esc pauses."}
          </div>
        )}


        {screen === "menu" && !walletAddr && !pendingWallet && (
          <div className="overlay login">
            <div className="panel login-panel">
              <h1>METEOR<br /><span>RUSH</span></h1>
              <p className="tagline">Meteors everywhere. Just don't get hit.</p>
              {tgUser && (
                <p className="tg-hello">Hi, {tgUser.firstName}{tgUser.username ? ` (@${tgUser.username})` : ""}{authBusy ? " — setting up your wallet…" : ""}</p>
              )}
              <button className="btn-primary login-btn" disabled={authBusy} onClick={onMakeWallet}>
                {authBusy ? "Making your wallet…" : "Create my wallet"}
              </button>
              <div className="login-or"><span />OR<span /></div>
              <button className="btn-ghost login-btn" disabled={authBusy} onClick={onConnectAdena}>
                {authBusy ? "Connecting…" : "Connect Adena wallet"}
              </button>
              {adenaMissing ? (
                <div className="adena-install">
                  <p><b>Adena wallet is not installed in this browser.</b></p>
                  <p>Install the Adena extension, then tap Connect again. Your keys stay in Adena, the app never sees them.</p>
                  <a href={ADENA_APP_URL} target="_blank" rel="noopener noreferrer">Get Adena ↗</a>
                </div>
              ) : authError ? (
                <p className="auth-error">{authError}</p>
              ) : null}
              <button className="btn-ghost login-restore" onClick={() => setShowImport((v) => !v)}>
                {showImport ? "Hide restore" : "Restore a wallet with your seed phrase"}
              </button>
              {showImport && (
                <ImportForm
                  importText={importText}
                  setImportText={setImportText}
                  importError={importError}
                  importBusy={importBusy}
                  onImport={onImportWallet}
                />
              )}
              <p className="login-foot">Testnet only. No sign-up. Fresh 12 words, made in your browser. Save them, they are the only copy.</p>
            </div>
          </div>
        )}

        {screen === "menu" && walletAddr && (
          <div className="overlay menu">
            <div className="menu-inner">
              <div className="menu-showcase">
                <img
                  src={picked.img}
                  alt={`${picked.name}, ${picked.role.toLowerCase()}`}
                  className="astra-img"
                  style={{ filter: `drop-shadow(0 0 26px ${picked.glowCss})` }}
                />
                <div className="menu-titles">
                  <h1>METEOR<br /><span>RUSH</span></h1>
                  <p className="tagline">Meteors everywhere. Just don't get hit.</p>
                  {tgUser && <p className="tg-hello">Hi, {tgUser.firstName}.</p>}
                  <button className="event-banner" onClick={() => setEventOpen(true)}>
                    ★ EVENT · 10k GNOT ★
                  </button>
                  <button className="btn-primary" onClick={play("classic")}>▶ &nbsp;PLAY</button>
                  <button className="btn-ghost" onClick={onToggleMute} style={{ marginLeft: 10 }}>{muted ? "Muted" : "Sound on"}</button>
                  {best > 0 && <div className="best-line">Best · <b>{best.toLocaleString()}</b></div>}
                </div>
              </div>

              <div className="daily-card">
                <div className="daily-eyebrow">DAILY · {dailyGoal.dayId}</div>
                <div className="daily-goal">{dailyGoal.label}</div>
                <div className="daily-sub">
                  {dailyBest > 0
                    ? `Your best today: ${dailyBest.toLocaleString()}`
                    : "Same challenge for everyone today."}
                </div>
                <button className="btn-ghost daily-play" onClick={play("daily")}>Play daily</button>
              </div>

              <div className="roster">
                {CHARACTER_ORDER.map((id) => {
                  const c = CHARACTERS[id];
                  const isPicked = id === charId;
                  const owned = ownedChars.includes(id);
                  return (
                    <div key={id} className="char-slot">
                      <button
                        className={`char-card${isPicked ? " selected" : ""}${owned ? "" : " locked"}`}
                        onClick={() => selectChar(id)}
                        aria-pressed={isPicked}
                      >
                        <img src={c.img} alt="" className="char-art" />
                        <div className="char-name">{c.name.toUpperCase()}</div>
                        <div className="char-role">{c.role}</div>
                        <div className="char-desc">{c.desc}</div>
                        <div className="char-ult">Ult: {c.ultLine}</div>
                        <div className="char-price">{c.priceGnot === 0 ? "FREE" : `${c.priceGnot} GNOT`}</div>
                        <div className="char-tag">{isPicked ? "PICKED" : owned ? "PICK" : "LOCKED"}</div>
                      </button>
                      {!owned && (
                        <button
                          className="btn-ghost char-buy"
                          disabled={buyBusy === id}
                          onClick={() => void onBuyCharacter(id)}
                        >
                          {buyBusy === id ? "Buying…" : `Buy · ${c.priceGnot} GNOT`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {buyError && <p className="auth-error">{buyError}</p>}

              <div className="wallet-row">
                <span className="wallet-addr">{shortAddr(walletAddr)}</span>
                <span className="wallet-kind">{walletKind === "adena" ? "ADENA" : tgUser ? "TELEGRAM" : "IN-APP"}</span>
                {walletGnot !== null && (
                  <span className="wallet-bal">{walletGnot.toLocaleString()} GNOT</span>
                )}
                {walletGnot !== null && walletGnot < MIN_SUBMIT_UGNOT / 1_000_000 && (
                  <a href={FAUCET_URL} target="_blank" rel="noopener noreferrer">Get free GNOT ↗</a>
                )}
                <button className="btn-ghost" onClick={() => { setExportRevealed(false); setSettingsOpen(true); }}>
                  Wallet settings
                </button>
              </div>

              <div className="board-panel">
                <div className="board-title">Leaderboard <span className="board-tag">{menuTag}</span></div>
                <BoardList entries={menuBoard.slice(0, 5)} />
                <p className="board-note">{menuNote}</p>
              </div>

              <p className="howto">
                Meteors come from the right. Shooting is automatic, you just dodge.
                Smash meteors, stay alive.
              </p>
            </div>
          </div>
        )}

        {screen === "over" && over && (
          <div className="overlay gameover">
            <div className="panel">
              <div className="eyebrow">Run over{over.mode === "daily" ? ` · ${over.dayId}` : ""}</div>
              <h2>Game over</h2>
              {over.isNewBest && <div className="new-best">★ New best! ★</div>}
              <div className="final-score">{over.score.toLocaleString()}</div>
              <div className="stats">
                <div><span>Survived</span><b>{fmtTime(over.timeSec)}</b></div>
                <div><span>Meteors destroyed</span><b>{over.destroyed}</b></div>
                <div><span>Level reached</span><b>{over.level}</b></div>
                <div><span>Best score</span><b>{over.best.toLocaleString()}</b></div>
              </div>
              {overRank >= 0 && <div className="board-rank-line">#{overRank + 1} on the board!</div>}
              <div className="board-panel over-board">
                <div className="board-title">
                  {over.mode === "daily" ? "Today's board" : "Leaderboard"} <span className="board-tag">LOCAL</span>
                </div>
                <BoardList entries={overBoard.slice(0, 5)} highlight={overRank} />
              </div>
              <div className="save-chain">
                {saveState === "done" ? (
                  <div className="save-done">
                    Saved on chain.{" "}
                    <a href={txUrl(saveHash)} target="_blank" rel="noopener noreferrer">See the tx ↗</a>
                  </div>
                ) : submitLive === false ? (
                  <p className="save-note">On-chain saves open when the new leaderboard lands. Your run is already saved on this device.</p>
                ) : (
                  <>
                    <button className="btn-ghost" onClick={onSaveScore} disabled={saveState === "busy"}>
                      {saveState === "busy" ? "Saving…" : "Save score on chain"}
                    </button>
                    {saveState === "error" && (
                      <div className="save-error">
                        {saveError}{" "}
                        {saveNeedsFaucet && (
                          <a href={FAUCET_URL} target="_blank" rel="noopener noreferrer">Get free GNOT ↗</a>
                        )}
                      </div>
                    )}
                  </>
                )}
                <p className="save-note">Saving costs a little testnet GNOT. Your run is already saved on this device either way.</p>
              </div>
              <div className="over-buttons">
                <button className="btn-primary" onClick={play(over.mode)}>↻ &nbsp;Play again</button>
                <button className="btn-ghost" onClick={onContinue} disabled={continueState === "busy"}>
                  {continueState === "busy" ? "Paying…" : "Continue · 10 GNOT"}
                </button>
                <button className="btn-ghost" onClick={goMenu}>MENU</button>
              </div>
              {continueState === "error" && (
                <div className="save-error">{continueError}</div>
              )}
              <p className="save-note">Continue resumes this run at level {over.level} with full HP. Costs 10 testnet GNOT, paid on chain.</p>
            </div>
          </div>
        )}

        {eventOpen && (
          <div className="overlay event-modal">
            <div className="panel">
              <div className="eyebrow">EVENT</div>
              <h2>10k GNOT</h2>
              <p className="event-tba">TBA</p>
              <p className="save-note">Details coming soon. Keep an eye on this space.</p>
              <div className="over-buttons">
                <button className="btn-primary" onClick={() => setEventOpen(false)}>Got it</button>
              </div>
            </div>
          </div>
        )}

        {settingsOpen && walletAddr && (
          <div className="overlay settings">
            <div className="panel settings-panel">
              <div className="eyebrow">Wallet settings</div>
              <h2>Your wallet</h2>
              <p className="settings-kind">YOUR WALLET · {walletKind === "adena" ? "ADENA" : tgUser ? "TELEGRAM" : "IN-APP"}</p>
              {tgUser && <p className="tg-hello">Hi, {tgUser.firstName}{tgUser.username ? ` (@${tgUser.username})` : ""}</p>}
              <p className="wallet-addr-line">{walletAddr}</p>
              {walletGnot !== null && <p className="settings-bal">Balance: {walletGnot.toLocaleString()} GNOT</p>}
              <div className="over-buttons">
                <button className="btn-ghost" onClick={() => void copyText("addr", walletAddr)}>
                  {copiedAddr ? "Copied ✓" : "Copy address"}
                </button>
                <a className="btn-ghost settings-faucet" href={FAUCET_URL} target="_blank" rel="noopener noreferrer">Get free GNOT ↗</a>
              </div>
              {walletKind === "adena" ? (
                <>
                  <p className="settings-note">Connected with Adena. Your keys stay in the Adena extension and cannot be exported from here. Back them up in Adena itself.</p>
                  <button className="btn-ghost settings-disconnect" onClick={onDisconnectAdena}>
                    Disconnect Adena wallet
                  </button>
                </>
              ) : (
                <>
                  <h3>Export wallet</h3>
                  <p className="settings-note">Anyone with these words or this key owns your wallet. Never send them to anyone, never paste them into any site. They are shown on this screen only, nothing is sent anywhere.</p>
                  {!exportRevealed ? (
                    <button className="btn-ghost settings-reveal" onClick={() => setExportRevealed(true)}>
                      Show seed phrase &amp; private key
                    </button>
                  ) : (
                    <>
                      {walletSecrets.mnemonic ? (
                        <>
                          <div className="export-row">
                            <span>Seed phrase (12 words)</span>
                            <button className="btn-ghost btn-small" onClick={() => void copyText("words", walletSecrets.mnemonic || "")}>
                              {exportCopied === "words" ? "Copied ✓" : "Copy"}
                            </button>
                          </div>
                          <div className="words-grid">
                            {walletSecrets.mnemonic.split(" ").map((w, i) => (
                              <span key={i} className="word"><b>{i + 1}</b> {w}</span>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="settings-note">This wallet was made before the export feature existed, so its seed phrase was never saved. The private key below restores the same address.</p>
                      )}
                      {walletSecrets.privHex ? (
                        <>
                          <div className="export-row">
                            <span>Private key</span>
                            <button className="btn-ghost btn-small" onClick={() => void copyText("key", walletSecrets.privHex || "")}>
                              {exportCopied === "key" ? "Copied ✓" : "Copy"}
                            </button>
                          </div>
                          <p className="wallet-addr-line">{walletSecrets.privHex}</p>
                        </>
                      ) : (
                        <p className="settings-note">No key stored on this device.</p>
                      )}
                      <button className="btn-ghost" onClick={() => setExportRevealed(false)}>Hide</button>
                    </>
                  )}
                  <h3>Restore a wallet</h3>
                  <p className="settings-note">Paste the 12 words of another wallet to switch to it. This replaces the wallet on this device, so save the current words first.</p>
                  <ImportForm
                    importText={importText}
                    setImportText={setImportText}
                    importError={importError}
                    importBusy={importBusy}
                    onImport={onImportWallet}
                  />
                </>
              )}
              <div className="over-buttons">
                <button className="btn-primary" onClick={() => setSettingsOpen(false)}>Done</button>
              </div>
            </div>
          </div>
        )}

        {pendingWallet && (
          <div className="overlay save-words">
            <div className="panel">
              <div className="eyebrow">Your wallet</div>
              <h2>Save these 12 words</h2>
              <p className="words-warn">Write them down somewhere safe. Anyone with these words owns this wallet, and there is no reset.</p>
              <div className="words-grid">
                {pendingWallet.mnemonic.split(" ").map((w, i) => (
                  <span key={i} className="word"><b>{i + 1}</b> {w}</span>
                ))}
              </div>
              <div className="wallet-addr-line">Address: {pendingWallet.address}</div>
              <div className="over-buttons">
                <button className="btn-primary" onClick={onConfirmSavedWords}>I saved my words</button>
                <button className="btn-ghost" onClick={() => setPendingWallet(null)}>Cancel</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
