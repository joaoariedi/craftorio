// @ts-check
// Exclusive use (#917): for the time the owner chose, all work runs on one account, or waits. It is the `exclusiveUse` of
// config.json (store.js): { accountId, since, until }, `until` null until the owner turns it off.
// - This module has the durations, the start and the end, and whether it is in force at a given time. What follows from
//   it is in chooseAccount (choice.js), the wait of a run (engine/run/accounts.js) and the calls outside a run
//   (support-turn.js).
// - The end is worked out once, at the start, and saved as a UTC time. The durations:
//     window-renewal    until the account's 5-hour window renews; not available without a known renewal (no reading, no
//                       such limit, an API account)
//     five-hours        5 elapsed hours, also when the clocks change meanwhile; the one used when none is given
//     midnight          the next midnight in the workspace's time zone (settings.timeZone)
//     until-turned-off  no end
// - No timer ends it: exclusiveUseAt compares the end with the time of each choice, so it also ends with the app closed.
//   From `until` on it is not in force, although it stays in the file until the next start or end. The same holds when
//   its account is no longer in the list.
// - Start and end write `exclusiveUse` and nothing else, so the saved strategy, order, policy, reserve, thresholds and
//   limits apply again after it. No account is paused and state.json is not written.
// - A refused start writes nothing: an unknown account, a duration that does not exist or is not available, or an
//   outdated revision (code STALE_REVISION, from writeConfig).

const TimeZone = require('@craftorio/shared/time-zone');
const { readSettings } = require('../workspace-files/settings');
const { readAccount } = require('./readings');
const {
  oneOf,
  readConfig,
  writeConfig,
} = require('./store');

/**
 * @typedef {import('./store').Workspace} Workspace
 * @typedef {import('./store').Config} Config
 * @typedef {import('./store').ExclusiveUse} ExclusiveUse
 * @typedef {'window-renewal' | 'five-hours' | 'midnight' | 'until-turned-off'} DurationId
 * @typedef {{ id: DurationId, available: boolean, until: string | null }} Duration until: UTC ISO; null with no end, or
 *   when it is not available
 */

const FIVE_HOURS_MS = 5 * 60 * 60e3;
// what a channel takes as a duration (#918)
const DURATION = oneOf('duration', ['window-renewal', 'five-hours', 'midnight', 'until-turned-off']);

const iso = (/** @type {number} */ at) => new Date(at).toISOString();

/**
 * The durations the owner can choose for an account, each with the end it would have from `now`. Throws for an account
 * that is not in config.json and when a file is damaged.
 * @param {Workspace} ws
 * @param {{ accountId: string, now?: number }} query
 * @returns {Duration[]}
 */
function durationOptions(ws, { accountId, now = Date.now() }) {
  const account = readConfig(ws).accounts.find((a) => a.id === accountId);
  if (!account) throw new Error('Exclusive use needs an account of the list.');
  const renewal = account.type === 'api' ? null : readAccount(ws, { accountId, now }).windows['five-hour'].end;
  return [
    { id: 'window-renewal', available: renewal !== null, until: renewal },
    { id: 'five-hours', available: true, until: iso(now + FIVE_HOURS_MS) },
    { id: 'midnight', available: true, until: iso(TimeZone.nextDay(now, readSettings(ws).timeZone)) },
    { id: 'until-turned-off', available: true, until: null },
  ];
}

/**
 * Starts exclusive use of an account, in place of the one in force if any → the configuration as saved.
 * @param {Workspace} ws
 * @param {{ accountId: string, duration?: DurationId, revision: number, now?: number }} request revision: the one the
 *   owner's choice was based on
 * @returns {Promise<Config>}
 */
async function startExclusiveUse(ws, { accountId, duration = 'five-hours', revision, now = Date.now() }) {
  const chosen = durationOptions(ws, { accountId, now }).find((d) => d.id === duration);
  if (!chosen) throw new Error('This duration of exclusive use does not exist.');
  if (!chosen.available) throw new Error('This duration is not available: when the 5-hour window of the account renews is not known.');
  return writeConfig(ws, { exclusiveUse: { accountId, since: iso(now), until: chosen.until } }, { revision });
}

/**
 * Ends exclusive use → the configuration as saved.
 * @param {Workspace} ws
 * @param {{ revision: number }} basedOn
 * @returns {Promise<Config>}
 */
function endExclusiveUse(ws, { revision }) {
  return writeConfig(ws, { exclusiveUse: null }, { revision });
}

/**
 * The exclusive use in force at `now` (epoch ms), else null.
 * @param {Config} config
 * @param {number} now
 * @returns {ExclusiveUse | null}
 */
function exclusiveUseAt({ accounts, exclusiveUse }, now) {
  if (!exclusiveUse || !accounts.some((a) => a.id === exclusiveUse.accountId)) return null;
  const { until = null } = exclusiveUse;
  return until === null || now < Date.parse(until) ? exclusiveUse : null;
}

module.exports = {
  DURATION,
  durationOptions,
  endExclusiveUse,
  exclusiveUseAt,
  startExclusiveUse,
};
