// @ts-check
// Whether the Oracle's next turn resumes its saved session (state.json, oracle.js), and on which account (#244, #896, #913).
// Nothing here writes: oracle.js rotates the session and saves the state.

const { type } = require('@craftorio/shared/providers').byId('claude');

/**
 * @typedef {{ sessionId?: string | null, model?: string, account?: string | null, accountId?: string, compactNext?: boolean,
 *   contextTokens?: number, lastTurnAt?: string, startReason?: string }} State
 */

/**
 * `v2`: Accounts v2 is on, so the call finds its own account (accounts/agent-turn.js). Else `account` is the name in
 * Settings of the next turn's account, null for the CLI's own folder; a simulated turn keeps the saved one.
 * @param {State} st @param {boolean} mock @returns {{ account: string | null, v2: boolean }}
 */
function turnAccount(st, mock) {
  if (mock) return { account: st.account || null, v2: false };
  if (require('../accounts/support-turn').accountsWorkspace(type)) return { account: null, v2: true };
  return { account: require('../../engine/providers').turnAccountName(type), v2: false };
}

/**
 * Why the saved session cannot go on, or null: full, another model or (#896) another provider account, whose folder does
 * not hold it. #913: `accountId` is saved only with Accounts v2 on, so a session opened with the flag in its other
 * position does not go on either.
 * @param {State} st
 * @param {{ mock: boolean, model: string, account: string | null, v2: boolean, full: boolean }} next
 */
function rotationOf(st, { mock, model, account, v2, full }) {
  if (!st.sessionId) return null;
  if (full) return 'compaction';
  if (mock) return null;
  if (st.model !== model) return 'model-change';
  return (st.account || null) !== account || !!st.accountId !== v2 ? 'account-change' : null;
}

/**
 * The state the next turn starts from: the saved one while its session goes on, else one with no session. #244: idle past
 * the prompt cache's lifetime (`warmMs`), resuming would rewrite the whole context at the cache-write price; a fresh
 * session from state.md costs a fraction of it.
 * @param {State} st @param {string | null} why rotationOf's @param {number} warmMs @returns {State}
 */
function stateForTurn(st, why, warmMs) {
  const warm = Date.now() - Date.parse(st.lastTurnAt || '') < warmMs;
  if (!why && (!st.sessionId || warm)) return st;
  return { ...st, sessionId: null, compactNext: false, contextTokens: 0, startReason: why || 'idle' };
}

module.exports = {
  rotationOf,
  stateForTurn,
  turnAccount,
};
