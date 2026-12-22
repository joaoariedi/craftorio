// @ts-check
// One runTurn of the Oracle, the Product Owner or the refactor ranking (#913), all outside any run.
// runAgentTurn(opts) takes runTurn's options and makes the call through supportTurn (support-turn.js): with Accounts v2
// on, the budget, an account of the owner's distribution, its limits and the ledger. It adds:
// - Simulation: a real call refused by CRAFTORIO_SIMULATION_ONLY is refused before the choice, so nothing is written.
// - A resumed session (`providerSessionId`) stays on `sessionAccountId`, the account that opened it, also while the owner
//   has it paused. On any other account the session is not sent: the call starts a new one with `freshPrompt()` and the
//   result says `startedFresh`.
// - A usage limit or an expired login blocks that account. Only a login refusal before work can be
//   replayed. The call is
//   repeated at once, at most once on each other account. With none left it is supportTurn's refusal, with the `partial`
//   of the last attempt. A cancel, a timeout or any other error ends the call and blocks nothing. `singleAttempt`
//   (the Oracle's gate escalation, #1103, whose turn and time caps are for the whole call): the limit blocks the
//   account and the error is thrown, with that attempt's partial, instead of a repeat on another account.
// The result has `accountId`, the account that answered. With Accounts v2 off, runTurn gets the caller's options as they
// are and follows Settings' accounts (engine/turn-account.js).

const {
  isQuotaError,
  isSignInError,
} = require('../../engine/provider-limits');
const {
  refuseReal,
  refuseRealOracle,
} = require('../../engine/simulation');
const { recordFailure } = require('./readings');
const { totalTokens } = require('@craftorio/shared/session-cost');
const {
  accountsChanged,
  accountsWorkspace,
  supportTurn,
} = require('./support-turn');

/**
 * @param {any} opts runTurn's, and `sessionAccountId`: the id of the account that opened the session to resume
 * @returns {Promise<any>} runTurn's result
 */
async function runAgentTurn({ sessionAccountId = null, singleAttempt = false, ...opts }) {
  const { model, oracleTurn, providerSessionId, signal } = opts;
  const { type } = opts.provider;
  /** @type {Set<string>} */
  const tried = new Set();
  /** @type {any} the usage limit that ended the previous attempt */
  let limit = null;
  for (;;) {
    const ws = accountsWorkspace(type);
    if (ws) (oracleTurn ? refuseRealOracle : refuseReal)(`the ${type} provider`);
    const attempt = { accountId: '' };
    let worked = false;
    const onItem = (/** @type {any} */ item) => {
      if (['tool_call', 'tool_result', 'thinking'].includes(item.kind)) worked = true;
      opts.onItem?.(item);
    };
    const accountId = providerSessionId && !tried.size ? sessionAccountId : null;
    try {
      return await supportTurn({ type, model, accountId, keepPaused: true, signal }, async ({ account, options }) => {
        // the limit could not be saved, or the flag was turned off meanwhile
        if (limit && (!account || tried.has(account.id))) throw limit;
        attempt.accountId = account?.id ?? '';
        const moved = !!providerSessionId && (!!limit || (account?.id ?? null) !== sessionAccountId);
        const fresh = moved ? { providerSessionId: null, prompt: opts.freshPrompt?.() ?? opts.prompt } : {};
        // read at each call: the tests replace it
        const res = await require('../../engine/providers').runTurn({ ...opts, ...fresh, ...options, onItem });
        return { ...res, ...(account ? { accountId: account.id } : {}), ...(moved ? { startedFresh: true } : {}) };
      });
    } catch (e) {
      // no call was made on an account: a refusal (its text may read like a usage limit), or Accounts v2 is off
      if (!ws || !attempt.accountId) throw limit && e !== limit ? Object.assign(e, { partial: limit.partial }) : e;
      const login = isSignInError(type, e);
      if (signal?.aborted || (!login && !isQuotaError(type, e))) throw e;
      limit = e;
      tried.add(attempt.accountId);
      try {
        await recordFailure(ws, { accountId: attempt.accountId, type, message: e });
        accountsChanged();
      } catch (w) {
        console.error('accounts: could not save provider refusal:', w.message);
        throw e;
      }
      if (singleAttempt || (login && (worked || hasUsage(e.partial)))) throw e;
    }
  }
}

function hasUsage(/** @type {any} */ partial) {
  return partial?.costUsd > 0 || partial?.modelCalls > 0 || totalTokens(partial?.usage || {}) > 0;
}

module.exports = {
  runAgentTurn,
};
