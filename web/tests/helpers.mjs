// Shared helpers for the verify suites.
// ensureLoggedIn: the app gates behind login. In a fresh browser
// context there is no saved wallet, so click through "Create my
// wallet" + the save screen. When a wallet is already saved
// (same context reloaded), the login screen never appears and this
// is a no-op. `sleep` is the suite's own sleep helper.
export async function ensureLoggedIn(page, sleep) {
  const loginBtn = page.locator("button", { hasText: "Create my wallet" });
  if ((await loginBtn.count()) === 0) return;
  await loginBtn.first().click();
  // The save screen appears only after the wallet is generated
  // (async: wordlist + PBKDF2 + key derivation). A fixed sleep +
  // count() check silently skips the click when generation is slow,
  // so wait for the button instead (Playwright auto-waits).
  const savedBtn = page.locator("button", { hasText: "I saved my words" });
  await savedBtn.first().click({ timeout: 15000 });
  await sleep(1500);
}
