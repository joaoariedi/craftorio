// @ts-check
// The order of the turns under the Alternating strategy (#911): each new run takes the next eligible account after the
// last one used. With A, B paused and C, runs one after the other go to A, C, A, C; once B resumes, after A comes B.
// - inTurn is pure: the provider's accounts in the owner's order and the last one used in, the same accounts starting
//   at the next turn out. choice.js then runs its passes over them, so an account that is not eligible is passed over
//   there, and the turn only orders the accounts of the same pass.
// - The last account still in the list: the turn starts after its place of now. Removed: at the account now in the
//   place it had, or at the first one when that is past the end. None recorded: at the first one.
// - run-choice.js keeps the last one used, per provider and apart for simulated runs.

/**
 * @typedef {import('./store').Account} Account
 * @typedef {{ accountId: string, place: number }} Last the last account used. place: its index, when it was picked,
 *   among all the accounts of its provider in the owner's order, paused ones included
 */

/**
 * @param {Account[]} accounts all the accounts of the provider, in the owner's order
 * @param {Last | null | undefined} last
 * @returns {Account[]}
 */
function inTurn(accounts, last) {
  if (!last) return accounts;
  const current = accounts.findIndex((a) => a.id === last.accountId);
  const start = current < 0 ? last.place : current + 1;
  // a start at or past the end leaves the owner's order: the first one is next
  return [...accounts.slice(start), ...accounts.slice(0, start)];
}

module.exports = { inTurn };
