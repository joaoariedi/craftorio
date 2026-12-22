// @ts-check
// Which connection types the app offers for a new account of each CLI (#920), from
// docs/agents/engine/providers.md ("Connection types that must not be offered"). One rule for accounts:list, which tells
// the screen what to offer, for accounts:add, which chooses the account's folder, and for the sign-in terminal, which
// refuses the rest (service/areas/accounts.js). The reasons:
//   type-not-proved      the app's check did not prove this type yet: API accounts other than Claude Console
//   one-account-only     the CLI has no variable for its folder (Grok), so it has one account
//   one-account-on-macos its sign-in is in the Keychain (Claude on macOS), not in the account's folder: one account there
// - A CLI that takes one account uses its default folder.
// - The platform is read at each call.

const registry = require('@craftorio/shared/providers');

/**
 * @typedef {import('./store').Account} Account
 * @typedef {'one-account-only' | 'one-account-on-macos'} OneAccountReason
 * @typedef {{ provider: string, type: 'subscription' | 'api', offered: boolean, reason: OneAccountReason | 'type-not-proved' | null }} ConnectionType
 */

const TYPES = /** @type {const} */ (['subscription', 'api']);

// a CLI with no variable for its folder
const hasOneAccount = (/** @type {string} */ provider) => registry.resolve(provider)?.configDirEnv === null;

/** @returns {OneAccountReason | null} why the CLI takes one account on this machine, null when it takes several */
function oneAccountReason(/** @type {string} */ provider) {
  if (hasOneAccount(provider)) return 'one-account-only';
  return process.platform === 'darwin' && registry.resolve(provider)?.macKeychainSignIn ? 'one-account-on-macos' : null;
}

const isProved = (/** @type {Account['type']} */ type, /** @type {string} */ provider) => type !== 'api' || !!registry.byId(provider)?.consoleApi;

/**
 * Every CLI's connection types, with why one cannot be added to these accounts.
 * @param {Pick<Account, 'provider'>[]} accounts
 * @returns {ConnectionType[]}
 */
function connectionTypes(accounts) {
  const reasonOf = (/** @type {string} */ provider, /** @type {'subscription' | 'api'} */ type) => {
    if (!isProved(type, provider)) return 'type-not-proved';
    return accounts.some((a) => a.provider === provider) ? oneAccountReason(provider) : null;
  };
  return registry.clis().flatMap((/** @type {{ id: string }} */ { id: provider }) => TYPES.map((type) => {
    const reason = reasonOf(provider, type);
    return { provider, type, offered: !reason, reason };
  }));
}

module.exports = {
  connectionTypes,
  hasOneAccount,
  isProved,
  oneAccountReason,
};
