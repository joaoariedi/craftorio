// @ts-check
// The limits of an API account (#905): may a new call start, by the account's own limits in config.json (store.js),
// its balance in state.json and what its calls used (ledger.js). The accounts' list and
// Resume read it (#907); every call of a run on an API account is held by it (#909, guarded-turn.js).
// - Prepaid, when `minBalanceUsd` is set (zero included): blocked when the balance is equal to or under it. The
//   balance is the one the owner gave with updateBalance, less the account's calls from that instant on.
// - Postpaid, for each cap set (`dailyUsd`, `weeklyUsd`, `monthlyUsd`): blocked when the spending of that period is
//   equal to or over it. Each call counts in every period; they start again at midnight, on Monday and on day 1 in the
//   workspace's time zone. The spending comes from the ledger, so a changed cap clears nothing.
// - An account with both is checked against both. `blockedBy` has every reason, in this order:
//     min-balance      the balance reached the protected minimum
//     unknown-balance  there is a minimum and no balance was ever given (`balance.usd` is null, never zero)
//     daily-cap, weekly-cap, monthly-cap  the period's spending reached its cap
//     no-limits        neither a minimum nor a cap is set
// - A call of unknown cost or a damaged ledger line makes `complete` false and does not block by itself.
// - Amounts are compared to a millionth of a dollar: 0.1 + 0.2 reaches 0.3, and the cost of small calls is kept.
// - A check only reads. It throws when a file cannot be trusted, also one this account's limits do not need: an
//   error never means the call may start.

const TimeZone = require('@craftorio/shared/time-zone');
const { readSettings } = require('../workspace-files/settings');
const { readSince, readTotals } = require('./ledger');
const { readConfig, readState, writeState } = require('./store');

/**
 * @typedef {import('./store').Workspace} Workspace
 * @typedef {import('./store').AccountLimits} AccountLimits
 * @typedef {import('./ledger').Period} Period
 * @typedef {'daily-cap' | 'weekly-cap' | 'monthly-cap'} CapReason
 * @typedef {'min-balance' | 'unknown-balance' | CapReason | 'no-limits'} BlockReason
 * @typedef {{ period: Period, usd: number, capUsd: number, resetsAt: string }} PeriodUse resetsAt: UTC ISO
 * @typedef {'official' | 'estimate' | 'unknown'} FigureSource as in readings.js
 * @typedef {Omit<PeriodUse, 'usd'> & { usd: number | null, leftUsd: number | null, source: FigureSource, complete: boolean }} CapFigure
 *   complete: false when a call of the period has no known cost or the ledger has a damaged line (#923)
 * @typedef {{ allowed: boolean, blockedBy: BlockReason[], balance: { usd: number | null, minUsd: number } | null,
 *   periods: PeriodUse[], complete: boolean, estimated: boolean, timeZone: string }} LimitsCheck
 *   balance: null without a minimum, its usd null when unknown; periods: one per cap set; complete: false when some
 *   spending is unknown; estimated: calls lowered the balance, or some dollars were calculated from tokens
 */

/** @type {{ field: 'dailyUsd' | 'weeklyUsd' | 'monthlyUsd', period: Period, reason: CapReason }[]} */
const CAPS = [
  { field: 'dailyUsd', period: 'day', reason: 'daily-cap' },
  { field: 'weeklyUsd', period: 'week', reason: 'weekly-cap' },
  { field: 'monthlyUsd', period: 'month', reason: 'monthly-cap' },
];
// each retry means another process saved the state meanwhile
const MAX_ATTEMPTS = 5;

const toMillionth = (/** @type {number} */ usd) => Math.round(usd * 1e6) / 1e6;

// A saved balance less the account's calls from its instant on; usd null when none was ever given
function lowered(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {import('./store').Balance | undefined} */ given, /** @type {number} */ now) {
  // with no balance to lower there is nothing to add up, but a ledger that cannot be read still throws
  const since = readSince(ws, { accountId, since: given?.updatedAt ?? new Date(now).toISOString() });
  return { usd: given ? toMillionth(given.usd - since.usd) : null, since };
}

/**
 * The balance of an account at `now`, also without a minimum (#907). `source`: `official` as the owner read it at the
 * provider, `estimate` once calls lowered it or some spending is not known, `unknown` (usd null) when never given.
 * @param {Workspace} ws
 * @param {{ accountId: string, now?: number }} query
 * @returns {{ usd: number | null, source: FigureSource }}
 */
function readBalance(ws, { accountId, now = Date.now() }, saved = readState(ws).accounts[accountId]?.balance) {
  const { usd, since } = lowered(ws, accountId, saved, now);
  if (usd === null) return { usd, source: 'unknown' };
  return { usd, source: since.usd > 0 || !since.complete || since.unreadable ? 'estimate' : 'official' };
}

/**
 * Whether the cost of every call since the balance was given is known (#923): when it is not, the balance can be lower
 * than readBalance says, never higher.
 * @param {Workspace} ws
 * @param {{ accountId: string, now?: number }} query
 * @returns {boolean}
 */
function isBalanceComplete(ws, { accountId, now = Date.now() }) {
  const { since } = lowered(ws, accountId, readState(ws).accounts[accountId]?.balance, now);
  return since.complete && since.unreadable === 0;
}

/**
 * The spending and what is left of each cap of an account (#907). Spending that is not all known is an `estimate`, the
 * least it can be; when nothing of it is known it is null and `unknown`, never zero.
 * @param {Workspace} ws
 * @param {{ accountId: string, now?: number }} query
 * @returns {CapFigure[]}
 */
function readCaps(ws, { accountId, now = Date.now() }) {
  return checkLimits(ws, { accountId, now }).periods.map((use) => {
    const { complete, estimated, unreadable } = readTotals(ws, { accountId, period: use.period, now });
    const known = complete && !unreadable;
    if (!known && use.usd === 0) return { ...use, usd: null, leftUsd: null, source: 'unknown', complete: known };
    const leftUsd = toMillionth(Math.max(0, use.capUsd - use.usd));
    return { ...use, leftUsd, source: known && !estimated ? 'official' : 'estimate', complete: known };
  });
}

/**
 * Whether a new call of the account may start, and every limit that blocks it.
 * @param {Workspace} ws
 * @param {{ accountId: string, now?: number }} query
 * @returns {LimitsCheck}
 */
function checkLimits(ws, { accountId, now = Date.now() }) {
  const limits = readConfig(ws).limits[accountId] ?? {};
  const saved = readState(ws).accounts[accountId]?.balance;
  const minUsd = limits.minBalanceUsd;
  const given = minUsd === undefined ? undefined : saved;
  const { usd: left, since } = lowered(ws, accountId, given, now);
  const spendings = [since];
  /** @type {BlockReason[]} */
  const blockedBy = [];

  /** @type {LimitsCheck['balance']} */
  let balance = null;
  if (minUsd !== undefined) {
    balance = { usd: left, minUsd };
    if (left === null) blockedBy.push('unknown-balance');
    else if (left <= toMillionth(minUsd)) blockedBy.push('min-balance');
  }

  /** @type {PeriodUse[]} */
  const periods = [];
  for (const { field, period, reason } of CAPS) {
    const capUsd = limits[field];
    if (capUsd === undefined) continue;
    const totals = readTotals(ws, { accountId, period, now });
    const usd = toMillionth(totals.usd);
    spendings.push(totals);
    periods.push({ period, usd, capUsd, resetsAt: new Date(totals.end).toISOString() });
    if (usd >= toMillionth(capUsd)) blockedBy.push(reason);
  }
  if (!balance && !periods.length) blockedBy.push('no-limits');

  return {
    allowed: !blockedBy.length,
    blockedBy,
    balance,
    periods,
    complete: spendings.every((s) => s.complete && s.unreadable === 0),
    estimated: (given !== undefined && since.usd > 0) || spendings.some((s) => s.estimated),
    timeZone: TimeZone.zoneOf(readSettings(ws).timeZone), // the zone the periods were cut in
  };
}

/**
 * Why the limits of an API account are not valid, one reason per field; empty when they are. The store's schema
 * accepts a cap of zero, and limits with none set: only an API account needs them.
 * @param {AccountLimits} limits
 * @returns {string[]}
 */
function limitsProblems(limits) {
  const { minBalanceUsd } = limits;
  const caps = CAPS.filter(({ field }) => limits[field] !== undefined);
  if (minBalanceUsd === undefined && !caps.length) {
    return [`no limit is set: give minBalanceUsd or at least one of ${CAPS.map((c) => c.field).join(', ')}`];
  }
  const problems = [];
  // Number.isFinite also refuses what is not a number
  if (minBalanceUsd !== undefined && !(Number.isFinite(minBalanceUsd) && minBalanceUsd >= 0)) {
    problems.push('minBalanceUsd: must be an amount from US$ 0');
  }
  for (const { field } of caps) {
    const cap = limits[field];
    if (!(Number.isFinite(cap) && Number(cap) > 0)) problems.push(`${field}: must be an amount above US$ 0`);
  }
  return problems;
}

/**
 * Saves the balance the owner read at the provider, as of `now`; the rest of state.json is kept. Throws when the
 * amount is refused (nothing is written) or state.json is damaged.
 * @param {Workspace} ws
 * @param {{ accountId: string, usd: number, now?: number }} update
 * @returns {Promise<void>}
 */
async function updateBalance(ws, { accountId, usd, now = Date.now() }) {
  const balance = { usd, updatedAt: new Date(now).toISOString() };
  for (let attempt = 1; ; attempt++) {
    const { accounts, revision } = readState(ws);
    try {
      await writeState(ws, { accounts: { ...accounts, [accountId]: { ...accounts[accountId], balance } } }, { revision });
      return;
    } catch (e) {
      if (e.code !== 'STALE_REVISION' || attempt === MAX_ATTEMPTS) throw e;
    }
  }
}

module.exports = {
  CAPS,
  checkLimits,
  isBalanceComplete,
  limitsProblems,
  readBalance,
  readCaps,
  updateBalance,
};
