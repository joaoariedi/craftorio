// @ts-check
// One model call held by the limits and recorded (#909). guardTurn(ws, call) does, in this order:
//   1. Check: the general budget, through the caller's `checkBudget`. Then the account, read from config.json at each
//      call: an `api` one needs a ledger that can be written and room in its own limits (limits.js checkLimits). A
//      subscription is not checked against dollar limits, as checkLimits blocks an account that has none.
//   2. Call: the caller's `call`, once. A call in progress may end above a limit; the next one is refused. The check
//      reserves no amount, so calls that start together may all pass it.
//   3. Record: one ledger line per call, with an id of its own and the time it ended, then its result or its original
//      error. A call with no result is recorded with the cost it reported, else by its tokens, else as unknown. Not
//      recorded: one whose process never started, and one the provider refused (usage limit, credits, sign-in) with
//      nothing spent.
// - Whatever fails in step 1 is a refusal: an error with the code CALL_REFUSED (provider-limits.js). The caller goes by
//   the code, never by the message: an account's name is free text and may read like a provider's usage limit.
//   Only a refusal by the account's own limits has `accountLimit` ({ nextAttempt }, UTC ISO or null): the run then goes on
//   on another account, its fallback or after a wait (#912). The budget, the ledger and a damaged file still fail it.
// - A record that cannot be written never costs the call its answer: it stays in memory with its id, `warn` says so,
//   and the next guarded call of the workspace writes it first. Until then API calls are refused and subscriptions go
//   on. If the app closes meanwhile, the line is missing from the ledger.
// - A call with no account (`accountId` null) is only checked against the budget.
// A run reaches it through its step registry (guardedTurn()), never by a require.

const crypto = require('crypto');
const { totalTokens } = require('@craftorio/shared/session-cost');
const {
  CALL_REFUSED,
  isCreditsOut,
  isQuotaError,
  isSignInError,
} = require('../../engine/provider-limits');
const { nextAttemptOf } = require('./choice');
const { costPolicy } = require('./cost-policy');
const {
  checkWritable,
  recordCall,
} = require('./ledger');
const {
  CAPS,
  checkLimits,
} = require('./limits');
const { findAccount } = require('./run-choice');

/**
 * @typedef {import('./store').Workspace} Workspace
 * @typedef {import('./ledger').Call} Call
 * @typedef {import('./limits').LimitsCheck} LimitsCheck
 * @typedef {import('../../engine/run/step-registry').GuardedCall} GuardedCall
 */

/** @type {Map<string, Map<string, Call>>} workspace root -> the calls not recorded yet, by id */
const missed = new Map();

function missedOf(/** @type {Workspace} */ ws) {
  const calls = missed.get(ws.root) ?? new Map();
  missed.set(ws.root, calls);
  return calls;
}

async function recordMissed(/** @type {Workspace} */ ws) {
  const calls = missedOf(ws);
  for (const call of [...calls.values()]) {
    await recordCall(ws, call);
    calls.delete(call.id);
  }
}

async function record(/** @type {Workspace} */ ws, /** @type {Call} */ call, /** @type {GuardedCall['warn']} */ warn) {
  try { await recordCall(ws, call); } catch (e) {
    // without a cause the ledger refused the call itself: it would refuse it for ever
    if (e.cause) missedOf(ws).set(call.id, call);
    warn(`${e.message}${e.cause ? ' It is kept in memory and written before the next call.' : ''}`);
  }
}

const dollars = (/** @type {number | null | undefined} */ usd) => `US$ ${(usd ?? 0).toFixed(2)}`;

// Every limit that blocks the account, for the owner
function blockedText(/** @type {LimitsCheck} */ { blockedBy, balance, periods }) {
  return blockedBy.map((reason) => {
    if (reason === 'no-limits') return 'it has neither a minimum balance nor a spending cap';
    if (reason === 'unknown-balance') return 'it has a minimum balance and its balance was never given';
    if (reason === 'min-balance') return `its balance (${dollars(balance?.usd)}) is at its protected minimum (${dollars(balance?.minUsd)})`;
    const use = periods.find((p) => p.period === CAPS.find((c) => c.reason === reason)?.period);
    return `it is at its ${reason.replace('-', ' ')} (${dollars(use?.usd)} of ${dollars(use?.capUsd)}, until ${use?.resetsAt})`;
  }).join('; ');
}

// Throws when the account may not start a new call
async function checkAccount(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {string} */ model, /** @type {boolean} */ simulated, /** @type {GuardedCall['warn']} */ warn) {
  const account = findAccount(ws, accountId);
  const api = account?.type === 'api';
  try {
    await recordMissed(ws);
    if (api) checkWritable(ws);
  } catch (e) {
    if (api) throw new Error(`The API account "${account.name}" starts no new call while the accounts ledger cannot be read or written: ${e.message}`);
    warn(`The accounts ledger still misses earlier calls: ${e.message}`);
  }
  if (!api) return;
  const check = checkLimits(ws, { accountId });
  if (check.allowed) {
    if (!simulated && costPolicy(ws, account)(model, true) === 'ask') {
      throw new Error('No reliable cost for this API call. Set a model price or approve one call in Accounts.');
    }
    return;
  }
  const accountLimit = { nextAttempt: nextAttemptOf(ws, { accountId, reasons: check.blockedBy }) };
  throw Object.assign(new Error(`The API account "${account.name}" starts no new call: ${blockedText(check)}.`), { accountLimit });
}

// the ledger's four counts: a turn's usage has others
const tokensOf = (/** @type {any} */ usage) => (usage ? {
  input: usage.input,
  output: usage.output,
  cache_read: usage.cache_read,
  cache_write: usage.cache_write,
} : null);

// The provider turned the call down before it used anything
function refusedByProvider(/** @type {string | undefined} */ type, /** @type {any} */ error) {
  const spent = error?.partial?.costUsd > 0 || totalTokens(error?.partial?.usage || {}) > 0;
  return !spent && (isQuotaError(type ?? '', error) || isCreditsOut(error) || isSignInError(type ?? '', error));
}

/**
 * Checks, makes and records one model call → its result. Throws a CALL_REFUSED error when it may not start, else the
 * call's own error.
 * @param {Workspace} ws
 * @param {GuardedCall} guarded
 * @returns {Promise<any>}
 */
async function guardTurn(ws, { accountId, model, providerType, runId, simulated, checkBudget, call, started, warn }) {
  try {
    checkBudget();
    if (accountId) await checkAccount(ws, accountId, model, simulated, warn);
  } catch (e) {
    throw Object.assign(new Error(e.message, { cause: e }), { code: CALL_REFUSED, ...(e.accountLimit ? { accountLimit: e.accountLimit } : {}) });
  }
  if (!accountId) return call();

  const save = (/** @type {any} */ usage, /** @type {number | null | undefined} */ usd) => record(ws, {
    id: crypto.randomUUID(),
    time: new Date().toISOString(),
    accountId,
    model: model || 'unknown',
    tokens: tokensOf(usage),
    usd: usd ?? null,
    runId,
    simulated,
  }, warn);
  let result;
  try { result = await call(); } catch (e) {
    if (started() && !refusedByProvider(providerType, e)) await save(e?.partial?.usage, e?.partial?.unrecognized ? null : e?.partial?.costUsd);
    throw e;
  }
  // #369: a cost at another model's rates is not this call's: the ledger prices its tokens instead
  await save(result.usage, result.unrecognized ? null : result.costUsd);
  return result;
}

module.exports = {
  guardTurn,
};
