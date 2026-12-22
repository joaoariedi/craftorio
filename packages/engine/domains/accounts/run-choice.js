// @ts-check
// The account of each run in progress (#908), in <workspace>/accounts/runs.json: { runs: [entry], turns: [turn] },
// one entry per run and provider. The run calls it through its step registry (engine/run/step-registry.js
// runAccounts()) and keeps the account it gets (engine/run/accounts.js).
// - pickAccount chooses (choice.js) and records in one operation under a slot, so two processes never lose an entry.
//   The run's own entry, or else the account its log names (`keep`), comes before a new choice while that account exists.
// - moveAccount (#912) leaves the account the run is on and chooses again: it drops the run's own entry and ignores
//   `keep`. Both leave out the accounts the run knows are out (`out`), and a wait leaves no entry of the run for the
//   provider, so a restart never picks the limited account from it.
// - recordLimit (#912) saves a provider's limit in state.json (readings.js), so other runs skip the account.
// - The slot is `runs`, never the store's `write`: writeState takes that one itself and would wait on this operation.
//   recordLimit takes `write`, so it is never called inside `runs`.
// - The entry goes when the run ends (releaseRun). One whose process is dead on this host does not count and goes with
//   the next write; the process of another host cannot be checked, so its entry counts until its run ends.
// - A simulated run's entry never counts for a real run.
// - The runs in progress of each account, for Smart (smart.js, #915), are counted inside the slot, so two processes never
//   pick on the same count. The run's own entry is left out.
// - `turns` (#911) has the last account used, one per provider and `simulated` value, for Alternating (alternating.js).
//   Every new pick records it in the same write, whatever the strategy; a run that goes on with its account and a wait do
//   not. It stays when the run ends. A file without `turns` is valid.
// - forecastAccount (#916) tells what a new run would get now: the same choice on the same two readings as a pick, with no
//   slot and nothing written. It promises nothing: the start chooses again.
// - Exclusive use (exclusive.js, #917) holds for every new choice here, through choice.js. A run that is on an account of
//   the provider keeps it until a limit, as its entry or `keep` comes first. exclusiveAccount tells a waiting run whether
//   the exclusive use it waits for is still in force.
// - An entry or a turn never has the account's folder or a credential: a field the schema does not list makes the file damaged.
//   A damaged file throws with its path and is left as it is, as in store.js.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateSchema } = require('@craftorio/shared/json-schema');
const {
  acquireSlot,
  pidAlive,
} = require('../../engine/machine-slot');
const { writeJsonSafe } = require('../workspace-files/atomic-state');
const {
  chooseAccount,
  inOrder,
} = require('./choice');
const { exclusiveUseAt } = require('./exclusive');
const { recordFailure } = require('./readings');
const {
  readConfig,
  UTC_TIME,
} = require('./store');

/**
 * @typedef {import('./store').Workspace} Workspace
 * @typedef {import('./store').Account} Account
 * @typedef {{ runId: string, provider: string, accountId: string, name: string, reason: string, time: string, pid: number,
 *   host: string, simulated: boolean }} Entry time: when the account was picked (UTC ISO)
 * @typedef {import('./alternating').Last & { provider: string, simulated: boolean }} Turn
 * @typedef {{ runs: Entry[], turns?: Turn[] }} Saved
 * @typedef {{ id: string, reason: string }} Keep the account a recovered run was on, and why it was picked
 * @typedef {{ runId: string, provider: string, simulated: boolean, keep?: Keep | null, signal?: AbortSignal,
 *   out?: Map<string, number> }} Request out: the accounts the run knows are out -> until when (epoch ms)
 * @typedef {{ account: Account, reason: string, comparison?: import('./smart').Comparison, wait?: undefined }} Picked
 *   comparison: of a new pick under Smart; never in the run's entry
 */

const TEXT = { type: 'string', minLength: 1 };
const ENTRY = {
  runId: TEXT,
  provider: TEXT,
  accountId: TEXT,
  name: { type: 'string' },
  reason: TEXT,
  time: UTC_TIME,
  pid: { type: 'integer', minimum: 1 },
  host: { type: 'string' },
  simulated: { type: 'boolean' },
};
const TURN = {
  provider: TEXT,
  simulated: { type: 'boolean' },
  accountId: TEXT,
  place: { type: 'integer', minimum: 0 },
};
const listOf = (/** @type {object} */ properties) => (
  { type: 'array', items: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } });
const SCHEMA = {
  type: 'object',
  properties: { runs: listOf(ENTRY), turns: listOf(TURN) },
  required: ['runs'],
  additionalProperties: false,
};

const folder = (/** @type {Workspace} */ ws) => path.join(ws.root, 'accounts');
const runsFile = (/** @type {Workspace} */ ws) => path.join(folder(ws), 'runs.json');

/** @returns {Saved} the whole file, with no run when there is none */
function readSaved(/** @type {Workspace} */ ws) {
  const file = runsFile(ws);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { runs: [] };
    throw e;
  }
  const damaged = (/** @type {string} */ why) => new Error(`${file} is damaged and was left as it is: ${why}`);
  let saved;
  // the parser's own message quotes the text of the file
  try { saved = JSON.parse(text); } catch { throw damaged('not valid JSON'); }
  const problems = validateSchema(saved, SCHEMA, '');
  if (problems.length) throw damaged(problems.join('; '));
  return saved;
}

const counts = (/** @type {Entry} */ { pid, host }) => host !== os.hostname() || pidAlive(pid);
/** @returns {Entry[]} the ones that count for a real run, or for a simulated one */
const inProgress = (/** @type {Entry[]} */ runs, /** @type {boolean} */ simulated) => runs.filter((e) => (simulated || !e.simulated) && counts(e));

/**
 * @template T
 * @param {Workspace} ws
 * @param {AbortSignal | undefined} signal ends the wait for the slot
 * @param {() => T} change
 * @returns {Promise<T>}
 */
async function locked(ws, signal, change) {
  const slot = await acquireSlot('runs', { dir: folder(ws), holder: 'accounts runs', pollMs: 50, waitMs: 15e3, maxHoldMs: 30e3, signal });
  try { return change(); } finally { slot.release(); }
}

/**
 * The runs in progress that count for a real run, or for a simulated one (which the real ones count for too).
 * @param {Workspace} ws
 * @param {{ simulated: boolean }} query
 * @returns {Entry[]}
 */
function runsInProgress(ws, { simulated }) {
  return inProgress(readSaved(ws).runs, simulated);
}

/**
 * The account with that id as it is now, null when it was removed.
 * @param {Workspace} ws
 * @param {string} id
 * @returns {Account | null}
 */
function findAccount(ws, id) {
  return readConfig(ws).accounts.find((a) => a.id === id) ?? null;
}

/**
 * The id of the account in exclusive use now (#917), null without any. Throws when config.json is damaged.
 * @param {Workspace} ws
 * @returns {string | null}
 */
function exclusiveAccount(ws) {
  return exclusiveUseAt(readConfig(ws), Date.now())?.accountId ?? null;
}

/** @returns {Map<string, number>} how many of these entries each account has */
function countByAccount(/** @type {Entry[]} */ entries) {
  const count = new Map();
  for (const { accountId } of entries) count.set(accountId, (count.get(accountId) ?? 0) + 1);
  return count;
}

/** @returns {Map<string, number>} the runs in progress of each account, as a choice for a real or a simulated run counts them */
const runningByAccount = (/** @type {Entry[]} */ runs, /** @type {boolean} */ simulated) => countByAccount(inProgress(runs, simulated));

/** @returns {Turn | undefined} the last account used, for a real or a simulated run */
const lastTurn = (/** @type {Turn[]} */ turns, /** @type {{ provider: string, simulated: boolean }} */ { provider, simulated }) => (
  turns.find((turn) => turn.provider === provider && turn.simulated === simulated));

/** The account's index among all the accounts of its provider in the owner's order. */
function placeOf(/** @type {Workspace} */ ws, /** @type {Account} */ { id, provider }) {
  const place = inOrder(readConfig(ws)).filter((a) => a.provider === provider).findIndex((a) => a.id === id);
  return Math.max(place, 0); // another process can remove it right after the pick: config.json has its own lock
}

/**
 * Inside the slot: records the account the run is already on, when it still exists, else the one `choose` picks after
 * the last one used, which takes the turn. `choose` also gets the other runs in progress by account. `leave`: never the
 * account the run is already on. A wait drops the run's entry.
 * @template {Picked | import('./choice').Wait | null} R
 * @param {Workspace} ws
 * @param {Request & { leave?: boolean }} request
 * @param {(last: Turn | undefined, running: Map<string, number>) => R} choose
 * @returns {Picked | R}
 */
function record(ws, { runId, provider, simulated, keep, leave = false }, choose) {
  const saved = readSaved(ws);
  const { runs, turns = [] } = saved;
  const own = runs.find((e) => e.runId === runId && e.provider === provider);
  /** @returns {Picked | null} */
  const still = (/** @type {Keep | null | undefined} */ on) => {
    const account = on ? findAccount(ws, on.id) : null;
    return on && account ? { account, reason: on.reason } : null;
  };
  const last = lastTurn(turns, { provider, simulated });
  const kept = leave ? null : still(own && { id: own.accountId, reason: own.reason }) ?? still(keep);
  const pick = kept ?? choose(last, runningByAccount(runs.filter((e) => e !== own), simulated));
  // the run's other entries may still name the process it was recovered from
  const others = runs.filter((e) => e !== own && (e.runId === runId || counts(e)));
  if (!pick || pick.wait) {
    if (pick && own) writeJsonSafe(runsFile(ws), { ...saved, runs: others });
    return pick;
  }
  const { account, reason } = /** @type {Picked} */ (pick);
  /** @type {Entry} */
  const entry = {
    runId,
    provider,
    accountId: account.id,
    name: account.name,
    reason,
    time: own?.accountId === account.id ? own.time : new Date().toISOString(),
    pid: process.pid,
    host: os.hostname(),
    simulated,
  };
  /** @type {Saved} */
  const next = { runs: [...others, entry], turns };
  if (!kept) next.turns = [...turns.filter((turn) => turn !== last), { provider, simulated, accountId: account.id, place: placeOf(ws, account) }];
  writeJsonSafe(runsFile(ws), next);
  return pick;
}

/**
 * The run's account for the provider, recorded: the one it is on, else the owner's distribution's pick. A wait
 * records nothing. Throws when a file is damaged.
 * @param {Workspace} ws
 * @param {Request & { model: string, leave?: boolean }} request
 * @returns {Promise<Picked | import('./choice').Wait>}
 */
function pickAccount(ws, { model, ...request }) {
  const { runId, provider, signal, out } = request;
  return locked(ws, signal, () => record(ws, request, (last, running) => chooseAccount(ws, { provider, model, runId, last, out, running })));
}

/**
 * What pickAccount would give a new run now (#916). Only reads. Throws when a file is damaged.
 * @param {Workspace} ws
 * @param {{ provider: string, model: string, simulated: boolean }} query
 * @returns {Picked | import('./choice').Wait}
 */
function forecastAccount(ws, { provider, model, simulated }) {
  const { runs, turns = [] } = readSaved(ws);
  return chooseAccount(ws, { provider, model, last: lastTurn(turns, { provider, simulated }), running: runningByAccount(runs, simulated) });
}

/**
 * Another pick for a run that leaves its account, or that waited for one (#912): the one it was on is chosen only when
 * it is eligible again.
 * @param {Workspace} ws
 * @param {Request & { model: string }} request
 * @returns {Promise<Picked | import('./choice').Wait>}
 */
function moveAccount(ws, request) {
  return pickAccount(ws, { ...request, leave: true });
}

/**
 * Saves that the provider stopped the account at `now`, for the other runs. Nothing for a simulated run, an account
 * removed meanwhile or with the flag off by then.
 * @param {Workspace} ws
 * @param {{ accountId: string, type: string, message: string, now: number, simulated: boolean }} limit type: the provider's
 * @returns {Promise<void>}
 */
async function recordLimit(ws, limit) {
  if (findAccount(ws, limit.accountId)) await recordFailure(ws, limit);
}

/**
 * Records again, under this process, the account a recovered run goes on with; nothing when it was removed.
 * @param {Workspace} ws
 * @param {Request} request
 * @returns {Promise<void>}
 */
async function renewRun(ws, request) {
  await locked(ws, request.signal, () => record(ws, request, () => null));
}

/**
 * Removes the entries of a run that ended. The last turns stay.
 * @param {Workspace} ws
 * @param {string} runId
 * @returns {Promise<void>}
 */
async function releaseRun(ws, runId) {
  // a run that picked no account creates no folder
  if (!readSaved(ws).runs.some((e) => e.runId === runId)) return;
  await locked(ws, undefined, () => {
    const saved = readSaved(ws);
    writeJsonSafe(runsFile(ws), { ...saved, runs: saved.runs.filter((e) => e.runId !== runId && counts(e)) });
  });
}

module.exports = {
  exclusiveAccount,
  findAccount,
  forecastAccount,
  moveAccount,
  pickAccount,
  recordLimit,
  releaseRun,
  renewRun,
  runsInProgress,
};
