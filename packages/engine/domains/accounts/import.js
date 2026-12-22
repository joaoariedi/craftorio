// @ts-check
// The first activation of Accounts v2 (#902): brings the accounts the owner already has into the store (store.js),
// once. The service (service/areas/settings.js importAccounts) finds them; this module starts no CLI and reads no
// profile folder, so no credential can reach the store.
// - What comes in: the accounts registered in the settings, in their order, then each signed-in CLI's default
//   folder, named `System default` with `dir: null` (the CLI's own default: no folder variable is given to it).
// - No duplicates: one account per provider and folder. An account registered on the default folder keeps its name
//   and folder, and no System default is added for it.
// - A CLI with no folder variable (Grok) has one account, with `dir: null`: the first registered one, else the default.
// - `type` is null, "to confirm, not available for distribution": nothing proves an account's type yet.
// - `id` is random: it says nothing of the name or the folder, so both can change.
// - `importedAt` records the import, also one that found nothing; from then on the owner adds the accounts. It is read
//   again after an outdated revision, before the retry, so two activations at once import once.
// - A damaged config.json throws and is left as it is (store.js).

const { randomUUID } = require('crypto');
const { samePath } = require('../platform');
const { hasOneAccount } = require('./connections');
const { readConfig, writeConfig } = require('./store');

/**
 * @typedef {import('./store').Account} Account
 * @typedef {{ registered: Record<string, { name: string, dir: string }[]>, defaultDirs: Record<string, string>, signedIn: string[] }} Found
 *   registered: the settings' accounts by provider; defaultDirs: each CLI's default folder; signedIn: the providers
 *   signed in on it
 */

const SYSTEM_DEFAULT = 'System default';
// each retry means another process saved the configuration meanwhile
const MAX_ATTEMPTS = 5;

/**
 * An account with an id of its own; `dir` is null for a CLI that takes no folder.
 * @param {{ name: string, provider: string, type: Account['type'], dir: string | null }} fields
 * @returns {Account}
 */
function newAccount({ name, provider, type, dir }) {
  return { id: randomUUID(), name, provider, type, dir: hasOneAccount(provider) ? null : dir };
}

/**
 * Why an account cannot join the list, null when it can: its CLI takes one account only, or another account of the
 * provider is on the same folder. Also the rule of an account the owner adds (#907, service/areas/accounts.js).
 * @param {Pick<Account, 'provider' | 'dir'>[]} accounts
 * @param {Pick<Account, 'provider' | 'dir'>} candidate
 * @param {Record<string, string>} defaultDirs each CLI's default folder
 * @returns {'one-account-only' | 'duplicate-folder' | null}
 */
function duplicateReason(accounts, candidate, defaultDirs) {
  const folderOf = (/** @type {Pick<Account, 'provider' | 'dir'>} */ a) => a.dir ?? defaultDirs[a.provider];
  const others = accounts.filter((a) => a.provider === candidate.provider);
  if (others.length && hasOneAccount(candidate.provider)) return 'one-account-only';
  return others.some((a) => samePath(folderOf(a), folderOf(candidate))) ? 'duplicate-folder' : null;
}

/**
 * The accounts found that the list does not have yet.
 * @param {Account[]} existing
 * @param {Found} found
 * @returns {Account[]}
 */
function newAccounts(existing, { registered, defaultDirs, signedIn }) {
  const candidates = [
    ...Object.entries(registered).flatMap(([provider, list]) => list.map(({ name, dir }) => ({ name, provider, dir }))),
    ...signedIn.map((provider) => ({ name: SYSTEM_DEFAULT, provider, dir: null })),
  ];
  /** @type {Account[]} */
  const added = [];
  for (const { name, provider, dir } of candidates) {
    if (duplicateReason([...existing, ...added], { provider, dir }, defaultDirs)) continue;
    added.push(newAccount({ name, provider, type: null, dir }));
  }
  return added;
}

/**
 * Imports the accounts found, unless an import was already recorded. Throws when config.json is damaged.
 * @param {import('./store').Workspace} ws
 * @param {Found} found
 * @returns {Promise<void>}
 */
async function importAccounts(ws, found) {
  for (let attempt = 1; ; attempt++) {
    const { accounts, order, importedAt, revision } = readConfig(ws);
    if (importedAt) return;
    const added = newAccounts(accounts, found);
    const patch = { accounts: [...accounts, ...added], order: [...order, ...added.map((a) => a.id)], importedAt: new Date().toISOString() };
    try {
      await writeConfig(ws, patch, { revision });
      return;
    } catch (e) {
      if (e.code !== 'STALE_REVISION' || attempt === MAX_ATTEMPTS) throw e;
    }
  }
}

module.exports = {
  duplicateReason,
  importAccounts,
  newAccount,
};
