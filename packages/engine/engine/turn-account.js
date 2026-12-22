// @ts-check
// The provider account of a turn outside a run (#896): the Product Owner, the Oracle, the supervisor's chat
// and watch, the mockup designer, every caller of providers.runTurn that gives no `accountEnv` (a run always
// gives its own, run/accounts.js). With Accounts v2 on they all give theirs too (domains/accounts/support-turn.js,
// #914, and agent-turn.js, #913), so none comes here. And the rules both share over Settings' `providers.<provider>.accounts`
// (#312) and <workspace>/accounts-out.json (#651): the usable accounts, which are out and until when.
//
// followAccounts(source): the service gives the open workspace's accounts, read again at each turn
//   (run-settings.js turnAccountOptions).
// A turn runs on the first enabled account that is not out. No account registered, or a CLI without a config
// folder variable (Grok, the simulation): nothing changes, the CLI's own folder. Accounts registered but none
// enabled: refused, as the CLI's default folder may be a disabled one. All out: refused with the time the
// first one is back (a run waits instead).
// A usage limit marks the account out for the runs too and repeats the turn once on each account left.
// A CLI session lives in the folder of the account that opened it. A caller that resumes one compares the
// account it recorded with turnAccountName(type), and gives runTurn `sessionAccount` (the recorded name) and
// `freshPrompt()` (the whole opening prompt), used when the account changes during the turn. The result then
// says `startedFresh`, and `account`, the name to record.

'use strict';

const fs = require('fs');
const registry = require('@craftorio/shared/providers');
const {
  accountEnv,
  isQuotaError,
  quotaResetAt,
} = require('./provider-limits');

// how long an account stays out when its limit message gives no reset time (Settings' accountCooldownMinutes)
const DEFAULT_COOLDOWN_MS = 60 * 60e3;
// #651: the prefix of a simulation's entries in accounts-out.json, and in the accounts ledger (#903)
const SIMULATION_KEY = 'simulation:';

/**
 * @typedef {{ name: string, dir: string, enabled?: boolean }} Account
 * @typedef {{ accounts: Record<string, Account[]>, accountCooldownMs?: number, accountsOutFile?: string | null, timeLabel?: (at: number) => string }} AccountOptions
 */

// ---- the rules shared with the runs (run/accounts.js) --------------------------------------------------

/**
 * The provider's usable accounts, in order: enabled unless `enabled: false`, with a name and a folder.
 * @param {Record<string, Account[]>} accounts @param {string} provider @returns {Account[]}
 */
function enabledAccounts(accounts, provider) {
  const list = accounts[provider];
  return (Array.isArray(list) ? list : []).filter((a) => a && a.enabled !== false && a.name && a.dir);
}

/** #651: accounts-out.json as { key: epoch ms } ({} when missing or unreadable). @param {string | null | undefined} file @returns {Record<string, number>} */
function readOutFile(file) {
  if (!file) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {}).map(([k, v]) => [k, Date.parse(String(v))]).filter(([, at]) => Number.isFinite(at)));
  } catch { return {}; }
}

/** #651: an account out, kept in the workspace's file (the entries already back are dropped). @param {string} file @param {string} key @param {number} until */
function writeOutFile(file, key, until) {
  const now = Date.now();
  const kept = Object.fromEntries(Object.entries(readOutFile(file)).filter(([, at]) => at > now));
  kept[key] = Math.max(kept[key] || 0, until);
  fs.writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(kept).map(([k, at]) => [k, new Date(at).toISOString()])), null, 2));
}

/** Until when a limit message puts its account out: the reset time it gives, when in the future, else the cooldown. @param {string} type @param {any} message @param {number} cooldownMs @param {number} [now] */
function outUntil(type, message, cooldownMs, now = Date.now()) {
  const reset = quotaResetAt(type, message, now);
  return reset && reset > now ? reset : now + cooldownMs;
}

// ---- the turns outside a run ---------------------------------------------------------------------------

/** @type {(() => AccountOptions | null) | null} */
let source = null;

/** The accounts the turns outside a run follow, read at each turn. → stop following. @param {() => AccountOptions | null} read */
function followAccounts(read) {
  source = read;
  return () => { if (source === read) source = null; };
}

/**
 * The account of the next turn, or null (the CLI's own folder). `tried`: the accounts this turn already
 * hit the limit of, and until when each is out.
 * @param {string} type @param {Map<string, number>} [tried]
 */
function chooseAccount(type, tried = new Map()) {
  const adapter = registry.byType(type);
  const options = adapter?.configDirEnv ? source?.() : null;
  if (!adapter || !options?.accounts[adapter.id]?.length) return null;
  const enabled = enabledAccounts(options.accounts, adapter.id);
  if (!enabled.length) throw new Error(`Every ${adapter.label} account is disabled in Settings (Accounts): enable one there to use this assistant.`);
  const out = readOutFile(options.accountsOutFile);
  const backAt = (/** @type {Account} */ a) => Math.max(out[`${adapter.id}|${a.name}`] || 0, tried.get(a.name) || 0);
  const account = enabled.find((a) => !tried.has(a.name) && backAt(a) <= Date.now());
  if (account) return { account, options, key: `${adapter.id}|${account.name}` };
  const first = enabled.reduce((a, b) => (backAt(b) < backAt(a) ? b : a));
  const label = options.timeLabel || ((/** @type {number} */ at) => new Date(at).toISOString());
  throw new Error(`Every enabled ${adapter.label} account is at its usage limit: the first one back is "${first.name}", at ${label(backAt(first))}. Settings (Accounts) lists them.`);
}

/** The name of the account the next turn runs on, null for the CLI's own folder; throws when the turn would be refused. @param {string} type @returns {string | null} */
const turnAccountName = (type) => chooseAccount(type)?.account.name ?? null;

/**
 * One CLI turn, `run(opts)`, on its account. A caller that gives `accountEnv` (a run) chose it already.
 * @param {any} opts runTurn's @param {(opts: any) => Promise<any>} run
 */
async function runOnAccount(opts, run) {
  if (opts.accountEnv) return run(opts);
  const { type } = opts.provider;
  const tried = new Map();
  let chosen = chooseAccount(type);
  if (!chosen) return run(opts);
  for (;;) {
    const { account, options, key } = chosen;
    // the session is in another account's folder: this one would not find it
    const startedFresh = !!opts.providerSessionId && (tried.size > 0 || (opts.sessionAccount ?? null) !== account.name);
    const fresh = startedFresh ? { providerSessionId: null, prompt: opts.freshPrompt?.() ?? opts.prompt } : {};
    try {
      const res = await run({ ...opts, ...fresh, accountEnv: accountEnv(type, account) });
      return { ...res, account: account.name, startedFresh };
    } catch (e) {
      const err = /** @type {Error & { partial?: any }} */ (e);
      if (opts.signal?.aborted || !isQuotaError(type, err.message)) throw err;
      const until = outUntil(type, err.message, Number(options.accountCooldownMs) > 0 ? Number(options.accountCooldownMs) : DEFAULT_COOLDOWN_MS);
      tried.set(account.name, until);
      try {
        if (options.accountsOutFile) writeOutFile(options.accountsOutFile, key, until);
      } catch (w) { console.error(`accounts: could not keep ${key} out:`, /** @type {Error} */ (w).message); }
      try { chosen = chooseAccount(type, tried); } catch (none) {
        // what the turn already spent goes with the error, and why its last account stopped
        const refused = /** @type {Error} */ (none);
        throw Object.assign(new Error(`${refused.message} "${account.name}" answered: ${err.message}`), { partial: err.partial });
      }
      // the accounts were removed from Settings meanwhile
      if (!chosen) throw err;
    }
  }
}

module.exports = {
  DEFAULT_COOLDOWN_MS,
  enabledAccounts,
  followAccounts,
  outUntil,
  readOutFile,
  runOnAccount,
  SIMULATION_KEY,
  turnAccountName,
  writeOutFile,
};
