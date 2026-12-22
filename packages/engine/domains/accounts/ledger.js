// @ts-check
// What each call used (#903): <workspace>/accounts/ledger.jsonl, next to the accounts' store (store.js), one JSON
// object per line:
//   { id, time, accountId, model, tokens, usd, source, runId }
// - id: the call's; the first record of an id is kept, a later one changes nothing. time: UTC ISO.
// - accountId: prefixed with `simulation:` for a simulated call, so it never counts for the real account.
// - tokens: { input, output, cache_read, cache_write }, or null when the call reported none.
// - usd and source: `official` (the cost the call reported, zero included), `estimate` (calculated from its tokens
//   at the model's price) or `unknown` (usd null: no tokens, or no known price).
// - runId: null for a call outside a run.
// recordCall(ws, call) appends; the search for the id and the append hold a slot of their own inside the folder
// (`ledger`), so two processes record a call once and nobody waits for a configuration write. It throws when the
// call was not recorded. Only the fields above are accepted, so a credential cannot be kept by mistake; a refusal
// names the field, never its value.
// checkWritable(ws) throws when a call could not be recorded now, and adds no line (#909).
// readTotals(ws, { accountId, period }) adds up the day, week or month in the workspace's time zone, and says when it
// ends; readSince(ws, { accountId, since }) adds up from an instant on (#905). They never create the folder.
// A damaged line is left as it is and counted in `unreadable`; the next call starts on a new line.
// readWindow(ws, { accountId, start, end }) adds up the tokens between two instants, for a provider's window, which
// starts at any minute; readModels(ws, the same) says which models used them, most used first, and whether that is all
// (#922); callTimes(ws, { accountId, since }) says when the calls were, to find where one starts (#904).
// mostUsedFirst(models) is the order the screens show models in, those of readTotals too (#923).

const fs = require('fs');
const path = require('path');
const {
  priceOf,
  runCost,
  tokensCost,
  totalTokens,
} = require('@craftorio/shared/session-cost');
const { validateSchema } = require('@craftorio/shared/json-schema');
const TimeZone = require('@craftorio/shared/time-zone');
const { acquireSlot } = require('../../engine/machine-slot');
const { SIMULATION_KEY } = require('../../engine/turn-account');
const { readSettings } = require('../workspace-files/settings');
const { UTC_TIME } = require('./store');

/**
 * @typedef {{ root: string, settings: string }} Workspace the workspace layout
 * @typedef {{ input: number, output: number, cache_read: number, cache_write: number }} Tokens
 * @typedef {{ id: string, time: string, accountId: string, model: string, tokens?: Partial<Tokens> | null,
 *   usd?: number | null, runId?: string | null, simulated?: boolean }} Call usd: the cost the call reported
 * @typedef {'official' | 'estimate' | 'unknown'} CostSource
 * @typedef {{ id: string, time: string, accountId: string, model: string, tokens: Tokens | null, usd: number | null,
 *   source: CostSource, runId: string | null }} Line
 * @typedef {'day' | 'week' | 'month'} Period
 * @typedef {{ input: number, output: number, cache: number, total: number }} TokenFigure total: input + output
 * @typedef {{ usd: number, complete: boolean, estimated: boolean, tokens: TokenFigure }} Spending complete: false when
 *   a call's cost is unknown; estimated: some of the dollars were calculated from tokens
 * @typedef {Spending & { model: string, share: number }} ModelSpending
 * @typedef {Spending & { byModel: ModelSpending[], end: number, unreadable: number, unreported: number }} Totals
 *   share: 0 to 1 of the account's tokens, the cache apart; end: when the period ends and the next one starts (epoch
 *   ms); unreadable: the damaged lines of the whole file; unreported: how many of the calls reported no tokens
 */

const ID = { type: 'string', minLength: 1 };
const COUNT = { type: 'integer', minimum: 0 };
const TOKEN_FIELDS = { input: COUNT, output: COUNT, cache_read: COUNT, cache_write: COUNT };
// patterns, not enums: an enum's refusal repeats the value it was given
const COMMON = {
  id: ID,
  time: UTC_TIME,
  accountId: ID,
  model: ID,
  tokens: { type: ['object', 'null'], properties: TOKEN_FIELDS, additionalProperties: false },
  usd: { type: ['number', 'null'], minimum: 0 },
  runId: { type: ['string', 'null'], minLength: 1 },
};
const CALL = {
  type: 'object',
  properties: { ...COMMON, simulated: { type: 'boolean' } },
  required: ['id', 'time', 'accountId', 'model'],
  additionalProperties: false,
};
const LINE = {
  type: 'object',
  properties: {
    ...COMMON,
    tokens: { ...COMMON.tokens, required: Object.keys(TOKEN_FIELDS) },
    source: { type: 'string', title: 'cost source', pattern: '^(official|estimate|unknown)$' },
  },
  required: ['id', 'time', 'accountId', 'model', 'tokens', 'usd', 'source', 'runId'],
  additionalProperties: false,
};

/** @type {Record<Period, (now: number, tz: string) => [number, number]>} the period's start, and its end (excluded) */
const PERIODS = {
  day: (now, tz) => [TimeZone.startOfDay(now, tz), TimeZone.nextDay(now, tz)],
  week: (now, tz) => {
    const start = TimeZone.startOfWeek(now, tz);
    // by the calendar: a week with a clock change is not 7 × 24 h
    return [start, TimeZone.startOfDayKey(TimeZone.shiftDay(TimeZone.dayKey(start, tz), 7), tz)];
  },
  month: (now, tz) => [TimeZone.startOfMonth(now, tz), TimeZone.nextMonth(now, tz)],
};

const ledgerFile = (/** @type {Workspace} */ ws) => path.join(ws.root, 'accounts', 'ledger.jsonl');

// The problems of a call or a line, with what its schema cannot say
function problemsOf(value, schema) {
  const problems = validateSchema(value, schema, '');
  if (problems.length) return problems;
  if (Number.isNaN(Date.parse(value.time))) problems.push('time: not a valid UTC ISO time');
  // JSON would save NaN and Infinity as null, an unknown cost
  if (value.usd != null && !Number.isFinite(value.usd)) problems.push('usd: not a finite number');
  return problems;
}

// One line of the file, null when it is damaged
/** @returns {Line | null} */
function parseLine(/** @type {string} */ text) {
  try {
    const line = JSON.parse(text);
    return problemsOf(line, LINE).length ? null : line;
  } catch { return null; }
}

// The ledger as saved, empty when there is none: { lines, unreadable, cut (the last line has no end) }
function readLedger(/** @type {Workspace} */ ws) {
  let text = '';
  try { text = fs.readFileSync(ledgerFile(ws), 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') {
      // A Windows directory read can report EISDIR without the file name.
      if (e.code === 'EISDIR') e.message = 'Cannot read the accounts ledger: ' + e.message;
      throw e;
    }
  }
  const parsed = text.split('\n').filter((l) => l.trim()).map(parseLine);
  const lines = parsed.filter((l) => l !== null);
  return { lines, unreadable: parsed.length - lines.length, cut: text !== '' && !text.endsWith('\n') };
}

/** @returns {{ usd: number | null, source: CostSource }} */
function costOf(/** @type {Workspace} */ ws, /** @type {Call} */ { model, tokens, usd }) {
  if (usd != null) return { usd, source: 'official' };
  const price = tokens && totalTokens(tokens) > 0 ? priceOf(model, readSettings(ws).prices) : null;
  const estimate = tokens && price ? tokensCost(tokens, price) : NaN;
  // not a number either when the owner's price is not one
  return Number.isFinite(estimate) ? { usd: estimate, source: 'estimate' } : { usd: null, source: 'unknown' };
}

/** @returns {Line} */
function lineOf(/** @type {Workspace} */ ws, /** @type {Call} */ call) {
  const { id, time, accountId, model, tokens, runId, simulated } = call;
  return {
    id,
    time,
    accountId: simulated ? `${SIMULATION_KEY}${accountId}` : accountId,
    model,
    // field by field: a count given as undefined is a zero too, or JSON would leave it out and the line be unreadable
    tokens: tokens ? {
      input: tokens.input ?? 0,
      output: tokens.output ?? 0,
      cache_read: tokens.cache_read ?? 0,
      cache_write: tokens.cache_write ?? 0,
    } : null,
    ...costOf(ws, call),
    runId: runId ?? null,
  };
}

/**
 * Records a call once: resolved when the call is in the ledger, also when its id already was. Throws when the call
 * is refused (nothing is written) or could not be recorded; the message can be shown to the owner. Only the second
 * error has a `cause`: the same call may be recorded later.
 * @param {Workspace} ws
 * @param {Call} call
 * @param {{ waitMs?: number }} [options] waitMs: how long to wait for another process's write
 * @returns {Promise<void>}
 */
async function recordCall(ws, call, { waitMs = 15e3 } = {}) {
  const problems = problemsOf(call, CALL);
  if (problems.length) throw new Error(`Refused to record a call in the accounts ledger: ${problems.join('; ')}`);
  const file = ledgerFile(ws);
  try {
    const line = lineOf(ws, call);
    // in the workspace, not the machine's locks folder: that one follows TMP, which can differ between two processes
    const slot = await acquireSlot('ledger', { dir: path.dirname(file), holder: 'accounts ledger', pollMs: 50, waitMs, maxHoldMs: 30e3 });
    try {
      const { lines, cut } = readLedger(ws);
      if (lines.some((l) => l.id === line.id)) return;
      fs.appendFileSync(file, `${cut ? '\n' : ''}${JSON.stringify(line)}\n`);
    } finally {
      slot.release();
    }
  } catch (e) {
    throw new Error(`The call was not recorded in the accounts ledger (${file}): ${e.message}`, { cause: e });
  }
}

/**
 * Throws when the ledger cannot be read or written, or its folder cannot hold the slot. Nothing is created or changed.
 * @param {Workspace} ws
 * @returns {void}
 */
function checkWritable(ws) {
  const file = ledgerFile(ws);
  fs.accessSync(path.dirname(file), fs.constants.W_OK);
  // opened, not only asked about: a folder in its place passes the permission check
  try {
    const fd = fs.openSync(file, 'r+');
    try {
      // Windows can open a directory with r+. Check the same handle before allowing a call.
      if (!fs.fstatSync(fd).isFile()) throw new Error('The accounts ledger must be a regular file');
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e; // no call was recorded yet
  }
}

// An account's lines from `start` to `end` (epoch ms, the end excluded)
const linesBetween = (/** @type {Line[]} */ lines, /** @type {string} */ accountId, /** @type {number} */ start, /** @type {number} */ end) => (
  lines.filter((l) => l.accountId === accountId && Date.parse(l.time) >= start && Date.parse(l.time) < end));

/** @returns {Spending} */
function spendingOf(/** @type {Line[]} */ lines) {
  return {
    usd: lines.reduce((sum, l) => sum + (l.usd ?? 0), 0),
    complete: lines.every((l) => l.source !== 'unknown'),
    estimated: lines.some((l) => l.source === 'estimate'),
    // its tokens only: its dollars take a reported zero for no cost
    tokens: runCost(lines, null).tokens,
  };
}

// The same calls, model by model; share: 0 to 1 of their tokens
/** @returns {ModelSpending[]} */
function byModelOf(/** @type {Line[]} */ calls) {
  const { total } = spendingOf(calls).tokens;
  return [...new Set(calls.map((l) => l.model))].map((model) => {
    const own = spendingOf(calls.filter((l) => l.model === model));
    return { model, ...own, share: total ? own.tokens.total / total : 0 };
  });
}

const unreportedIn = (/** @type {Line[]} */ calls) => calls.filter((l) => l.tokens === null).length;

/**
 * From most to least tokens, a tie by the model's id.
 * @template {{ model: string, tokens: number }} T
 * @param {T[]} models
 * @returns {T[]}
 */
const mostUsedFirst = (models) => [...models].sort((a, b) => b.tokens - a.tokens || (a.model < b.model ? -1 : 1));

/**
 * What an account used in the day, week (from Monday) or month of `now`, in the workspace's time zone; zero and
 * complete without calls. A simulated account is read by its prefixed id. Throws when the file cannot be read.
 * @param {Workspace} ws
 * @param {{ accountId: string, period: Period, now?: number }} query
 * @returns {Totals}
 */
function readTotals(ws, { accountId, period, now = Date.now() }) {
  if (!Object.hasOwn(PERIODS, period)) throw new Error(`The accounts ledger has no period "${period}": use day, week or month`);
  const [start, end] = PERIODS[period](now, readSettings(ws).timeZone);
  const { lines, unreadable } = readLedger(ws);
  const calls = linesBetween(lines, accountId, start, end);
  return { ...spendingOf(calls), byModel: byModelOf(calls), end, unreadable, unreported: unreportedIn(calls) };
}

/**
 * What an account used from an instant on (included), over any number of months. Throws when the file cannot be read
 * or the instant is not one: no call would count from it.
 * @param {Workspace} ws
 * @param {{ accountId: string, since: string }} query since: UTC ISO
 * @returns {Spending & { unreadable: number }}
 */
function readSince(ws, { accountId, since }) {
  const start = Date.parse(since);
  if (Number.isNaN(start)) throw new Error('The accounts ledger cannot add up the calls: the instant to start from is not a valid time');
  const { lines, unreadable } = readLedger(ws);
  return { ...spendingOf(lines.filter((l) => l.accountId === accountId && Date.parse(l.time) >= start)), unreadable };
}

/**
 * The tokens of an account between two instants (epoch ms, the end excluded). Throws when the file cannot be read.
 * @param {Workspace} ws
 * @param {{ accountId: string, start: number, end: number }} query
 * @returns {{ tokens: TokenFigure, unreported: number }} unreported: how many of the calls reported no tokens
 */
function readWindow(ws, { accountId, start, end }) {
  const calls = linesBetween(readLedger(ws).lines, accountId, start, end);
  return { tokens: spendingOf(calls).tokens, unreported: unreportedIn(calls) };
}

/**
 * The models an account used between two instants (epoch ms, the end excluded), from most to least tokens, a tie by the
 * model's id. Their tokens add up to readWindow's total. Throws when the file cannot be read.
 * @param {Workspace} ws
 * @param {{ accountId: string, start: number, end: number }} query
 * @returns {{ models: { model: string, tokens: number, share: number }[], complete: boolean }} tokens: input + output;
 *   complete: false when a call reported no tokens, or a damaged line may hide one
 */
function readModels(ws, { accountId, start, end }) {
  const { lines, unreadable } = readLedger(ws);
  const calls = linesBetween(lines, accountId, start, end);
  const models = mostUsedFirst(byModelOf(calls).map(({ model, tokens, share }) => ({ model, tokens: tokens.total, share })));
  return { models, complete: unreadable === 0 && unreportedIn(calls) === 0 };
}

/**
 * When an account's calls from `since` (epoch ms, included) on were, in order.
 * @param {Workspace} ws
 * @param {{ accountId: string, since: number }} query
 * @returns {number[]}
 */
function callTimes(ws, { accountId, since }) {
  return linesBetween(readLedger(ws).lines, accountId, since, Infinity).map((l) => Date.parse(l.time)).sort((a, b) => a - b);
}

module.exports = {
  callTimes,
  checkWritable,
  mostUsedFirst,
  readLedger,
  readModels,
  readSince,
  readTotals,
  readWindow,
  recordCall,
};
