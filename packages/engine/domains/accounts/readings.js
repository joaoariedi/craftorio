// @ts-check
// How much of each account is left and where the figure comes from (#904). It interprets what its caller already
// has and starts no CLI, scan or probe. The accounts' service uses readAccount, recordSignIn (#907) and recordNewAccount. A provider's
// limit is saved with recordFailure by a run (#912, run-choice.js recordLimit) and by the Oracle, the Product Owner and
// the refactor ranking (#913, agent-turn.js); nothing records a turn's readings yet.
// The record functions save into state.json (store.js), per account id:
//   { blockedUntil, windows: { 'five-hour' | weekly: { reading, reference } }, signIn: { state, at } }
// - reading: { usedPercent, readAt, end, noLimit }, the last official one. usedPercent: 0 to 100, null when the
//   provider gave none; end: the renewal, null when not known; noLimit: the provider confirmed there is no such limit.
// - reference: { end, tokens, unreported }, the last window that reached its limit: an official 100%, or a limit
//   notice that names the window or states its end. tokens: input + output in the ledger; unreported: its calls
//   that reported none.
// - signIn.state: `signed-in`, `sign-in-again` (expired or missing) or `unavailable` (any other failure).
// readAccount works out the rest from `now`, without a write. Per window: { usedPercent, source, tokens, readAt,
// start, end, noLimit, outdated }. `source` is `official`, else `estimate` (the window's tokens over the reference's), else
// `unknown` with usedPercent null, never zero or unlimited.
// - A reading is outdated from its renewal on, or one window length after it was taken when it gave no renewal.
//   `outdated` says that its percentage expired so (#922); `readAt` is still the reading's.
// - After a known renewal, the next window starts at the first call in the ledger and lasts the window's length.
// - An older reading never replaces a newer one, and an identical one is not written (Claude repeats its event).
// - Nothing is written for a simulated call or while the accountsV2 flag is off.
// - A new account starts as `sign-in-again` (recordNewAccount, #920), on a default folder too: it gets no work before
//   its sign-in is found.
// - No message text, e-mail or credential is saved. A damaged state.json throws and is left as it is.

const registry = require('@craftorio/shared/providers');
const { isDeepStrictEqual } = require('util');
const {
  isQuotaError,
  isSignInError,
  quotaResetAt,
  STDERR_TAIL,
} = require('../../engine/provider-limits');
const { DEFAULT_COOLDOWN_MS } = require('../../engine/turn-account');
const { readSettings } = require('../workspace-files/settings');
const { callTimes, readWindow } = require('./ledger');
const {
  readConfig,
  readState,
  rememberCredit,
  writeState,
} = require('./store');

/**
 * @typedef {import('./store').Workspace} Workspace
 * @typedef {import('./store').WindowName} WindowName
 * @typedef {import('./store').Reading} Reading
 * @typedef {import('./store').SavedWindow} SavedWindow
 * @typedef {import('./store').SignIn} SignIn
 * @typedef {import('./store').AccountState} AccountState
 * @typedef {{ accountId: string, now?: number, simulated?: boolean }} Target now: epoch ms
 * @typedef {{ windows: { label?: string, usedPercent: number | null, windowMinutes: number | null, resetsAt: string | null }[],
 *   updatedAt: string | null }} CodexPlan of local-usage.js
 * @typedef {{ start: number, end: number }} Span epoch ms, the end excluded
 * @typedef {{ usedPercent: number | null, source: 'official' | 'estimate' | 'unknown', tokens: number | null,
 *   readAt: string | null, start: string | null, end: string | null, noLimit: boolean, outdated: boolean }} WindowFigure
 * @typedef {{ windows: Record<WindowName, WindowFigure>, blockedUntil: string | null, signIn: SignIn['state'] | 'unknown' }} AccountReading
 */

const MINUTE = 60e3;
/** @type {Record<WindowName, { minutes: number, claudeKey: string, notice: RegExp }>} notice: how a limit message names it */
const WINDOWS = {
  'five-hour': { minutes: 300, claudeKey: 'five_hour', notice: /\b(?:5|five)[- ]hour\b/i },
  weekly: { minutes: 10080, claudeKey: 'seven_day', notice: /\bweekly\b|\b(?:7|seven)[- ]day\b/i },
};
const NAMES = /** @type {WindowName[]} */ (Object.keys(WINDOWS));
const lengthOf = (/** @type {WindowName} */ name) => WINDOWS[name].minutes * MINUTE;
// each retry means another reading was saved meanwhile: several accounts can work at once
const MAX_ATTEMPTS = 10;

const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();

// null for what is not a time a date can hold
const isoOrNull = (/** @type {number} */ ms) => (Number.isNaN(new Date(ms).getTime()) ? null : iso(ms));

// 0 to 100, null when the provider gave no number; the rounding drops what a float leaves (0.07 * 100)
function percentOf(/** @type {unknown} */ value) {
  return typeof value === 'number' && value >= 0 ? Math.min(100, Math.round(value * 1e6) / 1e6) : null;
}

// ---- writing ---------------------------------------------------------------------------------------------

/**
 * Saves what `change` makes of the account, on the state as it is now; an unchanged account is not written.
 * @param {Workspace} ws
 * @param {Target} target
 * @param {(account: AccountState) => AccountState} change
 * @returns {Promise<void>}
 */
async function update(ws, { accountId, simulated }, change) {
  if (simulated || readSettings(ws).accountsV2 !== true) return;
  for (let attempt = 1; ; attempt++) {
    const { accounts, revision } = readState(ws);
    const account = accounts[accountId] ?? {};
    const changed = change(account);
    if (isDeepStrictEqual(changed, account)) return;
    try {
      await writeState(ws, { accounts: { ...accounts, [accountId]: changed } }, { revision });
      return;
    } catch (e) {
      if (e.code !== 'STALE_REVISION' || attempt === MAX_ATTEMPTS) throw e;
    }
  }
}

// The account with a sign-in state seen at `at`, unless a later one is known
/** @returns {AccountState} */
function withSignIn(/** @type {AccountState} */ account, /** @type {SignIn['state']} */ state, /** @type {number} */ at) {
  const { signIn } = account;
  if (signIn && (signIn.state === state || Date.parse(signIn.at) > at)) return account;
  return { ...account, signIn: { state, at: iso(at) } };
}

// The window that reached its limit at `end`, as the reference of the next estimates, unless it or a later window already is
/** @returns {SavedWindow} */
function withReference(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {WindowName} */ name, /** @type {SavedWindow} */ saved, /** @type {number} */ end) {
  const known = Date.parse(saved.reference?.end ?? '');
  if (known === end || known - lengthOf(name) >= end) return saved;
  const { tokens, unreported } = readWindow(ws, { accountId, start: end - lengthOf(name), end });
  return { ...saved, reference: { end: iso(end), tokens: tokens.total, unreported } };
}

// When a reading stops being valid (epoch ms)
const expiryOf = (/** @type {WindowName} */ name, /** @type {Reading} */ { readAt, end }) => (end ? Date.parse(end) : Date.parse(readAt) + lengthOf(name));

// Whether a reading says something the saved one does not: newer, and different or (with no renewal to tell) valid for longer
function replaces(/** @type {WindowName} */ name, /** @type {Reading | undefined} */ saved, /** @type {Reading} */ reading) {
  if (!saved) return true;
  const at = Date.parse(reading.readAt);
  if (Date.parse(saved.readAt) > at) return false;
  const outlived = !saved.end && !saved.noLimit && at >= expiryOf(name, saved);
  return outlived || !isDeepStrictEqual({ ...saved, readAt: null }, { ...reading, readAt: null });
}

// Saves the official readings of one moment; a provider that gave one is available and signed in
/** @returns {Promise<void>} */
async function recordReadings(/** @type {Workspace} */ ws, /** @type {Target} */ target, /** @type {Partial<Record<WindowName, Reading>>} */ readings, /** @type {number} */ at) {
  if (!Object.keys(readings).length) return;
  await update(ws, target, (account) => {
    const windows = { ...account.windows };
    for (const name of NAMES) {
      const reading = readings[name];
      if (!reading || !replaces(name, windows[name]?.reading, reading)) continue;
      const saved = { ...windows[name], reading };
      const reached = reading.usedPercent === 100 && reading.end;
      windows[name] = reached ? withReference(ws, target.accountId, name, saved, Date.parse(reached)) : saved;
    }
    return withSignIn({ ...account, windows }, 'signed-in', at);
  });
}

/**
 * Claude Code's `rate_limit_event`, read at `now`. A window the event leaves out stays as it was: its absence
 * was never proved to mean there is no limit.
 * @param {Workspace} ws
 * @param {Target & { event: any }} reading
 * @returns {Promise<void>}
 */
async function recordClaudeEvent(ws, { event, now = Date.now(), ...target }) {
  const unified = event?.rate_limit_info?.unifiedWindows;
  /** @type {Partial<Record<WindowName, Reading>>} */
  const readings = {};
  for (const name of NAMES) {
    const given = unified?.[WINDOWS[name].claudeKey];
    if (!given) continue;
    readings[name] = {
      usedPercent: typeof given.utilization === 'number' ? percentOf(given.utilization * 100) : null,
      readAt: iso(now),
      end: given.resetsAt > 0 ? isoOrNull(given.resetsAt * 1000) : null,
      noLimit: false,
    };
  }
  await recordReadings(ws, target, readings, now);
}

/**
 * A Codex plan (`plans.codexAccounts[].plan` of local-usage.js), read at its `updatedAt`: one without it is ignored,
 * as nothing says how old it is. A window missing from a plan whose windows all have a length is a confirmed absence.
 * @param {Workspace} ws
 * @param {Target & { plan: CodexPlan | null, partial?: boolean }} reading
 * @returns {Promise<void>}
 */
async function recordCodexPlan(ws, { plan, partial = false, ...target }) {
  const at = Date.parse(plan?.updatedAt ?? '');
  if (!plan || Number.isNaN(at)) return;
  const complete = !partial && plan.windows.length > 0 && plan.windows.every((w) => Number(w.windowMinutes) > 0);
  /** @type {Partial<Record<WindowName, Reading>>} */
  const readings = {};
  for (const name of NAMES) {
    // one minute of tolerance: a length rounded down must not read as an absent window
    const given = plan.windows.find((w) => w.windowMinutes !== null && Math.abs(w.windowMinutes - WINDOWS[name].minutes) <= 1);
    if (!given && !complete) continue;
    readings[name] = {
      usedPercent: percentOf(given?.usedPercent),
      readAt: iso(at),
      end: isoOrNull(Date.parse(given?.resetsAt ?? '')),
      noLimit: !given,
    };
  }
  await recordReadings(ws, target, readings, at);
}

// The window a limit notice is about and its end, null when it cannot be tied to one
/** @returns {{ name: WindowName, end: number } | null} */
function noticeWindow(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {AccountState} */ account, /** @type {string} */ text, /** @type {number | null} */ stated, /** @type {number} */ now) {
  const endOf = (/** @type {WindowName} */ name) => spanAt(ws, accountId, name, account.windows?.[name], now)?.end ?? null;
  const named = NAMES.filter((name) => WINDOWS[name].notice.test(text));
  if (named.length) {
    const [name] = named;
    const renewal = lastEnd(name, account.windows?.[name]);
    // the provider's own times before the window worked out from the ledger
    const end = renewal !== null && renewal > now ? renewal : stated ?? endOf(name);
    return named.length === 1 && end !== null ? { name, end } : null;
  }
  if (stated === null) return null;
  // a message gives its time to the minute; one that fits both windows proves neither
  const fits = NAMES.map((name) => ({ name, end: endOf(name) })).filter(({ end }) => end !== null && Math.abs(end - stated) < MINUTE);
  return fits.length === 1 ? { name: fits[0].name, end: Number(fits[0].end) } : null;
}

/**
 * A provider's failed turn, from its CLI's message. A usage limit blocks the account until the time it states, else
 * for Settings' cooldown, and never shortens a block; an expired or missing session asks for a new sign-in; any other
 * failure is an unavailable provider. The percentages stay as they are.
 * @param {Workspace} ws
 * @param {Target & { type: string, message: any }} failure type: the provider type (claude-code); message: an Error or its message
 * @returns {Promise<void>}
 */
async function recordFailure(ws, { type, message, now = Date.now(), ...target }) {
  if (isSignInError(type, message)) return update(ws, target, (account) => withSignIn(account, 'sign-in-again', now));
  if (!isQuotaError(type, message)) return update(ws, target, (account) => withSignIn(account, 'unavailable', now));
  const reset = quotaResetAt(type, message, now);
  const stated = reset !== null && reset > now ? reset : null;
  const cooldown = Number(readSettings(ws).accountCooldownMinutes) * MINUTE;
  const until = stated ?? now + (cooldown > 0 ? cooldown : DEFAULT_COOLDOWN_MS);
  const [text] = String(message?.message ?? message).split(STDERR_TAIL);
  let previousUsd = 0;
  await update(ws, target, (account) => {
    previousUsd = 0;
    const changed = withSignIn(account, 'signed-in', now);
    // An explicit prepaid rejection is operationally zero, not a provider balance reading.
    const adapter = registry.byType(type);
    if (adapter?.consoleApi?.creditRejection.test(text)) {
      const config = readConfig(ws);
      const id = target.accountId;
      if (config.limits[id]?.minBalanceUsd != null && config.accounts.some(a => a.id === id && a.type === 'api' && a.provider === adapter.id)
          && (!account.balance || Date.parse(account.balance.updatedAt) < now)) {
        if (account.balance?.usd === 0) return changed;
        previousUsd = account.balance?.usd ?? 0;
        return { ...changed, balance: { usd: 0, updatedAt: iso(now) } };
      }
    }
    const reached = noticeWindow(ws, target.accountId, account, text, stated, now);
    return {
      ...changed,
      blockedUntil: Date.parse(account.blockedUntil ?? '') >= until ? account.blockedUntil : iso(until),
      ...(reached ? { windows: { ...account.windows, [reached.name]: withReference(ws, target.accountId, reached.name, account.windows?.[reached.name] ?? {}, reached.end) } } : {}),
    };
  });
  if (previousUsd > 0) {
    try { await rememberCredit(ws, target.accountId, previousUsd, iso(now)); } catch { /* display only */ }
  }
}

/**
 * The answer of provider-accounts.js accountStatus. It says signed out for a null folder without looking, so that
 * answer is ignored for a System default account (#902).
 * @param {Workspace} ws
 * @param {Target & { status: { signedIn: boolean, account?: string } }} answer
 * @returns {Promise<void>}
 */
async function recordSignIn(ws, { status, now = Date.now(), ...target }) {
  await update(ws, target, (account) => {
    if (!status.signedIn && readConfig(ws).accounts.some((a) => a.id === target.accountId && a.dir == null)) return account;
    return withSignIn(account, status.signedIn ? 'signed-in' : 'sign-in-again', now);
  });
}

/**
 * An account about to enter the list, not signed in yet. Unlike an answer of accountStatus, this holds on a default
 * folder too. Throws when it cannot be saved: the account must not enter the list then.
 * @param {Workspace} ws
 * @param {Target} target
 * @returns {Promise<void>}
 */
async function recordNewAccount(ws, { now = Date.now(), ...target }) {
  await update(ws, target, (account) => withSignIn(account, 'sign-in-again', now));
}

// ---- reading ---------------------------------------------------------------------------------------------

// The last renewal known for a window (epoch ms), null when there is none. The reference's end may have been worked
// out from the ledger, so it counts over the reading's only for a window that came after it
function lastEnd(/** @type {WindowName} */ name, /** @type {SavedWindow | undefined} */ saved) {
  const read = saved?.reading?.end ? Date.parse(saved.reading.end) : null;
  const reached = saved?.reference ? Date.parse(saved.reference.end) : null;
  return read === null || (reached !== null && reached - lengthOf(name) >= read) ? reached : read;
}

// The window in force at `now`: the provider's, else the ones that followed it, each from its first call in the
// ledger; null when no renewal is known or no call started a new one
/** @returns {Span | null} */
function spanAt(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {WindowName} */ name, /** @type {SavedWindow | undefined} */ saved, /** @type {number} */ now) {
  let end = lastEnd(name, saved);
  if (end === null) return null;
  if (end <= now) {
    for (const time of callTimes(ws, { accountId, since: end })) {
      if (time <= now && time >= end) end = time + lengthOf(name);
    }
  }
  return end > now ? { start: end - lengthOf(name), end } : null;
}

// The estimated percentage of a window, null without a reference it can be compared with
function estimateOf(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {WindowName} */ name, /** @type {SavedWindow | undefined} */ saved, /** @type {ReturnType<typeof readWindow>} */ used) {
  const reference = saved?.reference;
  if (!reference || used.unreported) return null;
  // the notice can come before its own turn is in the ledger: the window is added up again, the saved figure is the least
  const end = Date.parse(reference.end);
  const again = readWindow(ws, { accountId, start: end - lengthOf(name), end });
  const tokens = Math.max(reference.tokens, again.tokens.total);
  return tokens === 0 || reference.unreported || again.unreported ? null : percentOf((used.tokens.total / tokens) * 100);
}

/** @returns {WindowFigure} */
function figureOf(/** @type {Workspace} */ ws, /** @type {string} */ accountId, /** @type {WindowName} */ name, /** @type {SavedWindow | undefined} */ saved, /** @type {number} */ now) {
  const reading = saved?.reading;
  const isValid = !!reading && now < expiryOf(name, reading);
  const outdated = !!reading && !reading.noLimit && reading.usedPercent !== null && !isValid;
  /** @type {WindowFigure} */
  const unknown = { usedPercent: null, source: 'unknown', tokens: null, readAt: reading?.readAt ?? null, start: null, end: null, noLimit: false, outdated };
  // it has no window to outlive: it holds until a plan shows the window
  if (reading?.noLimit) return { ...unknown, noLimit: true };
  const official = isValid ? reading.usedPercent : null;
  // with no renewal nothing says which window the percentage is of
  if (reading && official !== null && !reading.end) return { ...unknown, usedPercent: official, source: 'official' };
  const span = spanAt(ws, accountId, name, saved, now);
  if (!span) return unknown;
  const used = readWindow(ws, { accountId, ...span });
  const known = { ...unknown, tokens: used.tokens.total, start: iso(span.start), end: iso(span.end) };
  if (official !== null) return { ...known, usedPercent: official, source: 'official' };
  const estimate = estimateOf(ws, accountId, name, saved, used);
  return estimate === null ? known : { ...known, usedPercent: estimate, source: 'estimate' };
}

/**
 * What is known of an account at `now`. Writes nothing; throws when state.json is damaged or the ledger cannot be read.
 * @param {Workspace} ws
 * @param {{ accountId: string, now?: number }} query
 * @returns {AccountReading}
 */
function readAccount(ws, { accountId, now = Date.now() }) {
  const { blockedUntil, windows, signIn } = readState(ws).accounts[accountId] ?? {};
  const figure = (/** @type {WindowName} */ name) => figureOf(ws, accountId, name, windows?.[name], now);
  return {
    windows: { 'five-hour': figure('five-hour'), weekly: figure('weekly') },
    blockedUntil: blockedUntil && Date.parse(blockedUntil) > now ? blockedUntil : null,
    signIn: signIn?.state ?? 'unknown',
  };
}

module.exports = {
  readAccount,
  recordClaudeEvent,
  recordCodexPlan,
  recordFailure,
  recordNewAccount,
  recordSignIn,
};
