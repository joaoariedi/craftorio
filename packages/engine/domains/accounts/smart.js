// @ts-check
// The comparison of the Smart strategy (#915): first the subscription whose quota would be lost soonest.
// - The score is the quota to use per hour until renewal: (limit - used percent - expected use) / hours until renewal.
//   With a 90% limit, Trabalho at 70% of the week renewing in 15 minutes has 20 points / 0.25 h = 80 per hour, and
//   Pessoal at 38% renewing in 3 h 10 min has 52 / 3.17 h = 16.4 per hour: Trabalho goes first.
// - limit: the account's threshold, or 100 in the reserve. The points left are never below zero, and the time left is
//   never under a minute, so the score of a renewal seconds away is finite.
// - The window is the weekly one, or the 5-hour one when the weekly is confirmed to have no limit.
// - Enough data: every window that applies (not `noLimit`) has a percentage and a renewal, and at least one applies. When
//   one of the subscriptions lacks it there is no best one: choice.js goes back to Priority.
// - The best subscription shares the work with the prepaid accounts by fewest runs in progress. Runs never order the
//   subscriptions between themselves, and dollars are never compared with quota.
// - All functions are pure. choice.js gives the accounts in the owner's order, which settles every tie.

/**
 * @typedef {import('./readings').AccountReading['windows']} Windows
 * @typedef {{ accountId: string, windows: Windows, limit: number, expectedUse: number }} Contender
 * @typedef {{ accountId: string, window: import('./store').WindowName, pointsLeft: number, hoursLeft: number,
 *   perHour: number }} Score
 * @typedef {{ accountId: string, runs: number }} RunCount
 * @typedef {{ subscriptions: Score[], runs?: RunCount[], missing?: string[] }} Comparison why Smart picked an account.
 *   runs: of each competitor, when prepaid accounts took part. missing: the subscriptions that lack data, when Priority
 *   decided because of them (none is scored then)
 */

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;

/** @returns {Score | null} null when the subscription lacks data */
function scoreOf(/** @type {Contender} */ { accountId, windows, limit, expectedUse }, /** @type {number} */ now) {
  const applied = Object.values(windows).filter((w) => !w.noLimit);
  if (applied.some((w) => w.usedPercent === null || w.end === null)) return null;
  const window = windows.weekly.noLimit ? 'five-hour' : 'weekly';
  const { usedPercent, end, noLimit } = windows[window];
  if (noLimit || usedPercent === null || end === null) return null;
  const pointsLeft = Math.max(0, limit - usedPercent - expectedUse);
  const hoursLeft = Math.max(MINUTE, Date.parse(end) - now) / HOUR;
  return { accountId, window, pointsLeft, hoursLeft, perHour: pointsLeft / hoursLeft };
}

/**
 * The scores of the subscriptions and the best one, null when there is none or when one of them lacks data.
 * @param {Contender[]} contenders in the owner's order
 * @param {number} now epoch ms
 * @returns {{ best: string | null, subscriptions: Score[], missing: string[] }}
 */
function compareSubscriptions(contenders, now) {
  const scores = contenders.map((contender) => scoreOf(contender, now));
  const missing = contenders.filter((_, i) => !scores[i]).map((c) => c.accountId);
  if (missing.length) return { best: null, subscriptions: [], missing };
  const subscriptions = scores.flatMap((score) => score ?? []);
  /** @type {Score | null} */
  let best = null;
  for (const score of subscriptions) if (!best || score.perHour > best.perHour) best = score;
  return { best: best?.accountId ?? null, subscriptions, missing };
}

/**
 * The competitor with the fewest runs in progress. A tie goes to the subscription, then to the owner's order.
 * @param {string | null} subscription the best one, if any
 * @param {string[]} prepaid the eligible prepaid accounts, in the owner's order
 * @param {Map<string, number>} running runs in progress by account; none when it is not there
 * @returns {{ winner: string | null, runs: RunCount[] }}
 */
function shareByRuns(subscription, prepaid, running) {
  const runs = [...(subscription === null ? [] : [subscription]), ...prepaid]
    .map((accountId) => ({ accountId, runs: running.get(accountId) ?? 0 }));
  const fewest = Math.min(...runs.map((r) => r.runs));
  return { winner: runs.find((r) => r.runs === fewest)?.accountId ?? null, runs };
}

module.exports = {
  compareSubscriptions,
  shareByRuns,
};
