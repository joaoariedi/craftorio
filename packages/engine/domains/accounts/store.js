// @ts-check
// The new accounts' data (#899, behind the accountsV2 flag of settings.json), apart from today's
// `providers.<provider>.accounts`: <workspace>/accounts/config.json (what the owner set) and state.json (what
// the app learned about each account: its readings, written by readings.js; and its balance: limits.js). The folder
// is created by the first write, never by a read.
// - A write names the revision it was based on; an outdated one is refused (code STALE_REVISION). The check and
//   the write hold a slot inside the folder (engine/machine-slot.js), so two processes cannot both pass it.
// - Only the fields of the schemas below are saved or read, so a credential cannot be kept by mistake. A refusal
//   names the field, never its value.
// - A damaged file is reported (reads and writes throw) and left as it is, never replaced by an empty one.

const fs = require('fs');
const path = require('path');
const { validateSchema } = require('@craftorio/shared/json-schema');
const { acquireSlot } = require('../../engine/machine-slot');
const { writeJsonSafe } = require('../workspace-files/atomic-state');
const { readSettings } = require('../workspace-files/settings');

/**
 * @typedef {{ root: string, settings: string }} Workspace the workspace layout
 * @typedef {{ id: string, name: string, provider: string, type: 'subscription' | 'api' | null, dir?: string | null, paused?: boolean }} Account
 *   type null: to confirm, not available for distribution until the owner sets it (#902); paused absent: not paused
 * @typedef {'priority' | 'alternating' | 'smart'} Strategy
 * @typedef {'subscriptions-only' | 'api-reserve' | 'subscriptions-and-api'} Policy
 * @typedef {{ threshold?: number, minBalanceUsd?: number, dailyUsd?: number, weeklyUsd?: number, monthlyUsd?: number }} AccountLimits
 * @typedef {{ accountId: string, since?: string, until?: string | null }} ExclusiveUse until null: until turned off
 * @typedef {{ accounts: Account[], order: string[], strategy: Strategy, threshold: number, reserve: boolean, policy: Policy,
 *   limits: Record<string, AccountLimits>, exclusiveUse: ExclusiveUse | null, importedAt?: string, revision: number }} SavedConfig
 *   importedAt: when the accounts the owner already had were imported (import.js), absent before that
 * @typedef {SavedConfig & { strategyInForce: Strategy }} Config strategyInForce: the one today's flags allow, never saved
 * @typedef {'five-hour' | 'weekly'} WindowName
 * @typedef {{ usedPercent: number | null, readAt: string, end: string | null, noLimit: boolean }} Reading end: the renewal
 * @typedef {{ end: string, tokens: number, unreported: number }} Reference a window that reached its limit (readings.js)
 * @typedef {{ reading?: Reading, reference?: Reference }} SavedWindow
 * @typedef {{ state: 'signed-in' | 'sign-in-again' | 'unavailable', at: string }} SignIn
 * @typedef {{ blockedUntil?: string | null, windows?: Partial<Record<WindowName, SavedWindow>>, signIn?: SignIn, balance?: Balance }} AccountState
 * @typedef {{ accounts: Record<string, AccountState>, revision: number }} State
 * @typedef {{ usd: number, updatedAt: string }} Balance what the owner read at the provider, and when (UTC ISO)
 * @typedef {{ name: string, defaults: Record<string, any>, properties: Record<string, any> }} StoredFile
 */

// the flag of settings.json each strategy needs; Priority needs none
const STRATEGY_FLAGS = { alternating: 'accountsAlternating', smart: 'accountsSmart' };

const ID = { type: 'string', minLength: 1 };
const USD = { type: 'number', minimum: 0 };
// percent: 50 to 95 in steps of 5 (spec D10)
const THRESHOLD = { type: 'number', enum: [50, 55, 60, 65, 70, 75, 80, 85, 90, 95] };
// a pattern, not an enum: an enum's refusal repeats the value it was given
const oneOf = (title, values) => ({ type: 'string', title, pattern: `^(${values.join('|')})$` });
const ACCOUNT_TYPE = oneOf('account type', ['subscription', 'api']);
const POLICY = oneOf('policy', ['subscriptions-only', 'api-reserve', 'subscriptions-and-api']);
const STRATEGY = oneOf('strategy', ['priority', ...Object.keys(STRATEGY_FLAGS)]);
const UTC_TIME = { type: 'string', title: 'UTC ISO time', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z$' };
const only = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

/** @type {StoredFile} */
const CONFIG = {
  name: 'config.json',
  defaults: {
    accounts: [],
    order: [],
    strategy: 'priority',
    threshold: 90,
    reserve: false,
    policy: 'subscriptions-only',
    limits: {},
    exclusiveUse: null,
  },
  properties: {
    accounts: {
      type: 'array',
      items: only({
        id: ID,
        name: { type: 'string' },
        provider: ID,
        // null: to confirm, not available for distribution; a missing or unknown type is refused
        type: { ...ACCOUNT_TYPE, type: ['string', 'null'] },
        dir: { type: ['string', 'null'] }, // the CLI's config folder
        paused: { type: 'boolean' },
      }, ['id', 'name', 'provider', 'type']),
    },
    order: { type: 'array', items: ID },
    strategy: STRATEGY,
    threshold: THRESHOLD,
    reserve: { type: 'boolean' },
    policy: POLICY,
    limits: {
      type: 'object',
      additionalProperties: only({ threshold: THRESHOLD, minBalanceUsd: USD, dailyUsd: USD, weeklyUsd: USD, monthlyUsd: USD }),
    },
    exclusiveUse: {
      ...only({ accountId: ID, since: { type: 'string' }, until: { type: ['string', 'null'] } }, ['accountId']),
      type: ['object', 'null'],
    },
    importedAt: { type: 'string' }, // ISO time; no default: absent until the import (import.js)
  },
};

const COUNT = { type: 'integer', minimum: 0 };
const WINDOW = only({
  reading: only({
    usedPercent: { type: ['number', 'null'], minimum: 0, maximum: 100 },
    readAt: UTC_TIME,
    end: { ...UTC_TIME, type: ['string', 'null'] },
    noLimit: { type: 'boolean' },
  }, ['usedPercent', 'readAt', 'end', 'noLimit']),
  reference: only({ end: UTC_TIME, tokens: COUNT, unreported: COUNT }, ['end', 'tokens', 'unreported']),
});

/** @type {StoredFile} */
const STATE = {
  name: 'state.json',
  defaults: { accounts: {} },
  properties: {
    accounts: {
      type: 'object',
      // every field is optional: a file saved before the readings (#904) has only blockedUntil
      additionalProperties: only({
        blockedUntil: { type: ['string', 'null'] },
        windows: only({ 'five-hour': WINDOW, weekly: WINDOW }),
        signIn: only({ state: oneOf('sign-in state', ['signed-in', 'sign-in-again', 'unavailable']), at: UTC_TIME }, ['state', 'at']),
        // here and not in config.json: it changes during exclusive use, when the minimum is locked (#905)
        balance: only({ usd: USD, updatedAt: UTC_TIME }, ['usd', 'updatedAt']),
      }),
    },
  },
};

const folder = (/** @type {Workspace} */ ws) => path.join(ws.root, 'accounts');

// The file as saved, the defaults at revision 0 when there is none; throws when it cannot be trusted
function readStored(/** @type {Workspace} */ ws, /** @type {StoredFile} */ stored) {
  const file = path.join(folder(ws), stored.name);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { ...structuredClone(stored.defaults), revision: 0 };
    throw e;
  }
  const damaged = (why) => new Error(`${file} is damaged and was left as it is: ${why}`);
  let saved;
  // the parser's own message quotes the text of the file
  try { saved = JSON.parse(text); } catch { throw damaged('not valid JSON'); }
  const problems = validateSchema(saved, only({ ...stored.properties, revision: { type: 'integer', minimum: 1 } }, ['revision']), '');
  if (problems.length) throw damaged(problems.join('; '));
  return { ...structuredClone(stored.defaults), ...saved };
}

// Saves the patch over the file, whole keys at a time, one revision later → the file as written
async function writeStored(/** @type {Workspace} */ ws, /** @type {StoredFile} */ stored, patch, revision) {
  // as JSON will hold it: an undefined key is left out, NaN and Infinity become null and are refused
  const change = JSON.parse(JSON.stringify(patch ?? null));
  const problems = validateSchema(change, only(stored.properties), '');
  if (problems.length) throw new Error(`Refused to write ${stored.name}: ${problems.join('; ')}`);
  if (!Number.isInteger(revision)) throw new Error(`Refused to write ${stored.name}: the change names no revision`);
  const current = () => {
    const saved = readStored(ws, stored);
    if (saved.revision !== revision) {
      throw Object.assign(new Error(`${stored.name} changed since it was read (revision ${saved.revision}, not ${revision}): read it again`), { code: 'STALE_REVISION' });
    }
    return saved;
  };
  current(); // a write refused here creates no folder
  // in the workspace, not the machine's locks folder: that one follows TMP, which can differ between two processes
  const slot = await acquireSlot('write', { dir: folder(ws), holder: 'accounts store', pollMs: 50, waitMs: 15e3, maxHoldMs: 30e3 });
  try {
    return writeJsonSafe(path.join(folder(ws), stored.name), { ...current(), ...change, revision: revision + 1 });
  } finally {
    slot.release();
  }
}

/** @returns {Config} */
function withStrategyInForce(/** @type {Workspace} */ ws, /** @type {SavedConfig} */ config) {
  const flag = STRATEGY_FLAGS[config.strategy];
  return { ...config, strategyInForce: !flag || readSettings(ws)[flag] === true ? config.strategy : 'priority' };
}

/**
 * The accounts' configuration; the defaults at revision 0 when none was saved. Throws when config.json is damaged.
 * @param {Workspace} ws
 * @returns {Config}
 */
function readConfig(ws) {
  return withStrategyInForce(ws, /** @type {SavedConfig} */ (readStored(ws, CONFIG)));
}

/**
 * Saves the keys of `patch` (each replaced whole, the others kept) → the configuration as saved.
 * @param {Workspace} ws
 * @param {Partial<Omit<SavedConfig, 'revision'>>} patch
 * @param {{ revision: number }} basedOn the revision the change was based on
 * @returns {Promise<Config>}
 */
async function writeConfig(ws, patch, { revision }) {
  return withStrategyInForce(ws, /** @type {SavedConfig} */ (await writeStored(ws, CONFIG, patch, revision)));
}

/**
 * What the app learned about each account (when a blocked one returns, its readings, its sign-in) and its balance.
 * Throws when state.json is damaged.
 * @param {Workspace} ws
 * @returns {State}
 */
function readState(ws) {
  return /** @type {State} */ (readStored(ws, STATE));
}

/**
 * Saves the keys of `patch`, by the rules of writeConfig.
 * @param {Workspace} ws
 * @param {Partial<Omit<State, 'revision'>>} patch
 * @param {{ revision: number }} basedOn
 * @returns {Promise<State>}
 */
async function writeState(ws, patch, { revision }) {
  return /** @type {State} */ (await writeStored(ws, STATE, patch, revision));
}

// Display only. Keep state.json readable by older engines and never change spending limits.
const REFERENCES = {
  name: 'balance-references.json',
  defaults: { accounts: {} },
  properties: { accounts: { type: 'object', additionalProperties: only({ usd: USD, updatedAt: UTC_TIME }, ['usd', 'updatedAt']) } },
};

function initialCredit(ws, id, balance) {
  if (balance.usd !== 0) return balance.usd;
  try {
    const reference = readStored(ws, REFERENCES).accounts[id];
    return reference?.updatedAt === balance.updatedAt ? reference.usd : 0;
  } catch { return 0; } // A damaged display reference must not block the account list.
}

async function rememberCredit(ws, id, usd, updatedAt) {
  const { accounts, revision } = readStored(ws, REFERENCES);
  await writeStored(ws, REFERENCES, { accounts: { ...accounts, [id]: { usd, updatedAt } } }, revision);
}

module.exports = {
  ACCOUNT_TYPE,
  initialCredit,
  oneOf,
  POLICY,
  readConfig,
  readState,
  rememberCredit,
  STRATEGY,
  STRATEGY_FLAGS,
  THRESHOLD,
  UTC_TIME,
  writeConfig,
  writeState,
};
