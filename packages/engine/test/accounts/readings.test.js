// #904 acceptance (written before the code): how much of each account is left and where the figure comes from
// (packages/engine/domains/accounts/readings.js).
// The contract this file pins (names are assumptions, the issue leaves them open; the developer implements them):
// - Four functions take what the caller already has and return a Promise, resolved once it is saved or ignored.
//   Each takes { accountId, now (epoch ms, Date.now() when absent), simulated (true: a simulated call), … }:
//   recordClaudeEvent(ws, { event }): Claude Code's `rate_limit_event`, read at `now`.
//   recordCodexPlan(ws, { plan }): one `plans.codexAccounts[].plan` of local-usage.js, read at its `updatedAt`.
//   recordFailure(ws, { type, message }): a failed turn of a provider type (claude-code | codex-cli | grok-cli).
//   recordSignIn(ws, { status }): the answer of provider-accounts.js accountStatus, { signedIn, account? }.
// - readAccount(ws, { accountId, now }) → { windows: { 'five-hour', weekly }, blockedUntil, signIn }, sync, writes nothing.
//   a window: { usedPercent (0 to 100, or null), source: 'official' | 'estimate' | 'unknown', tokens (input + output, or
//   null), readAt, start, end (ISO or null), noLimit (true: the provider confirmed there is no such limit) }.
//   blockedUntil: ISO, null when not blocked at `now`. signIn: 'signed-in' | 'sign-in-again' | 'unavailable' | 'unknown'.
// - A damaged state.json rejects or throws, as in store.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { recordCall } = require('../../domains/accounts/ledger');
const { readState, writeConfig, writeState } = require('../../domains/accounts/store');

// required inside each test: the module does not exist before the change
const load = () => require('../../domains/accounts/readings');

const MINUTE = 60e3;
const at = (clock) => Date.parse(`2026-12-16T${clock}:00.000Z`);
const iso = (ms) => new Date(ms).toISOString();

// the five-hour window most tests use: 05:00 to 10:00; the weekly one: 13 to 20 December
const START = at('05:00');
const END = at('10:00');
const NOW = at('09:00');
const WEEK_END = Date.parse('2026-12-20T00:00:00.000Z');
const WEEK_START = Date.parse('2026-12-13T00:00:00.000Z');

const SIGNED_OUT = 'Not logged in · Please run /login';
const FIVE_HOUR_NOTICE = "You've hit your 5-hour limit"; // names its window, gives no time
const limitUntil = (ms) => `Claude AI usage limit reached|${ms / 1000}`;

function newWorkspace(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'readings-904-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true, ...settings });
  return ws;
}
const accountsDir = (ws) => path.join(ws.root, 'accounts');
const stateFile = (ws) => path.join(accountsDir(ws), 'state.json');
const stateText = (ws) => fs.readFileSync(stateFile(ws), 'utf8');

const claudeEvent = (unifiedWindows) => ({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows } });
const fiveHour = (utilization, end = END) => claudeEvent({ five_hour: { utilization, resetsAt: end / 1000 } });
const codexPlan = (windows, updatedAt = iso(NOW)) => ({ planType: 'plus', windows, credits: null, limitReached: null, updatedAt });
const codexWindow = (windowMinutes, usedPercent, end) => ({ label: 'window', usedPercent, windowMinutes, resetsAt: end ? iso(end) : null });

const read = (ws, now, accountId = 'a1') => load().readAccount(ws, { accountId, now });
const figure = (w) => [w.usedPercent, w.source];
const recordEvent = (ws, event, now = NOW, accountId = 'a1') => load().recordClaudeEvent(ws, { accountId, event, now });
const recordPlan = (ws, plan, now = NOW, accountId = 'a1') => load().recordCodexPlan(ws, { accountId, plan, now });
const recordFailure = (ws, message, now = NOW, type = 'claude-code') => load().recordFailure(ws, { accountId: 'a1', type, message, now });

let calls = 0;
// a call of `total` tokens, the cache apart; null: the call reported none
const used = (ws, time, total, more = {}) => recordCall(ws, {
  id: `call-${++calls}`,
  time: iso(time),
  accountId: 'a1',
  model: 'model-a',
  tokens: total === null ? null : { input: total - 10, output: 10, cache_read: 7777, cache_write: 99 },
  ...more,
});

// ---- sources ----------------------------------------------------------------------------------------

test('#904 official: a Claude event of 0.42 reads as 42% used, with its time, start and end', async (t) => {
  const ws = newWorkspace(t);
  await recordEvent(ws, claudeEvent({
    five_hour: { utilization: 0.42, resetsAt: END / 1000 },
    seven_day: { utilization: 0.25, resetsAt: WEEK_END / 1000 },
  }));
  const { windows } = read(ws, NOW);
  const shown = (w) => [...figure(w), w.readAt, w.start, w.end, w.noLimit];
  assert.deepEqual(shown(windows['five-hour']), [42, 'official', iso(NOW), iso(START), iso(END), false]);
  assert.deepEqual(shown(windows.weekly), [25, 'official', iso(NOW), iso(WEEK_START), iso(WEEK_END), false]);
});

test('#904 official: a Codex plan of 42 reads as 42% used, each window found by its length and not its position', async (t) => {
  const ws = newWorkspace(t);
  const updatedAt = iso(at('08:30'));
  await recordPlan(ws, codexPlan([codexWindow(10080, 7, WEEK_END), codexWindow(300, 42, END)], updatedAt));
  const { windows } = read(ws, NOW);
  const shown = (w) => [...figure(w), w.readAt, w.start, w.end];
  assert.deepEqual(shown(windows['five-hour']), [42, 'official', updatedAt, iso(START), iso(END)]);
  assert.deepEqual(shown(windows.weekly), [7, 'official', updatedAt, iso(WEEK_START), iso(WEEK_END)]);
});

test('#904 a missing percentage is unknown, while a reported zero is an official 0%', async (t) => {
  const ws = newWorkspace(t);
  await recordEvent(ws, claudeEvent({ five_hour: { resetsAt: END / 1000 }, seven_day: { utilization: 0, resetsAt: WEEK_END / 1000 } }), NOW, 'claude');
  await recordPlan(ws, codexPlan([codexWindow(300, null, END), codexWindow(10080, 0, WEEK_END)]), NOW, 'codex');
  for (const id of ['claude', 'codex']) {
    const { windows } = read(ws, NOW, id);
    assert.deepEqual([figure(windows['five-hour']), figure(windows.weekly)], [[null, 'unknown'], [0, 'official']], id);
  }
});

test('#904 unknown: an account with no data (Grok) has no figure, limit or block, and reading it creates nothing', (t) => {
  const ws = newWorkspace(t);
  const { windows, blockedUntil, signIn } = read(ws, NOW);
  for (const name of ['five-hour', 'weekly']) {
    const w = windows[name];
    assert.deepEqual([...figure(w), w.readAt, w.start, w.end, w.noLimit], [null, 'unknown', null, null, null, false], name);
  }
  assert.deepEqual([blockedUntil, signIn], [null, 'unknown']);
  assert.equal(fs.existsSync(accountsDir(ws)), false);
});

// ---- estimate ---------------------------------------------------------------------------------------

// the window 05:00 to 10:00 reached its limit after 1000 tokens
async function reachedLimit(ws) {
  await used(ws, at('06:00'), 1000);
  await recordEvent(ws, fiveHour(1));
}

test('#904 estimate: after a window that reached its limit, the next one is its tokens over that window\'s', async (t) => {
  const ws = newWorkspace(t);
  await reachedLimit(ws);
  await used(ws, at('12:00'), 250);
  const w = read(ws, at('13:00')).windows['five-hour'];
  // it starts at the first call after the renewal, not at the renewal
  assert.deepEqual([...figure(w), w.tokens, w.start, w.end], [25, 'estimate', 250, iso(at('12:00')), iso(at('17:00'))]);
});

test('#904 an estimate is never above 100%', async (t) => {
  const ws = newWorkspace(t);
  await reachedLimit(ws);
  await used(ws, at('12:00'), 5000);
  const w = read(ws, at('13:00')).windows['five-hour'];
  assert.deepEqual([...figure(w), w.tokens], [100, 'estimate', 5000]);
});

test('#904 an official percentage is preferred to the estimate, and shows the tokens of its window', async (t) => {
  const ws = newWorkspace(t);
  await reachedLimit(ws);
  await used(ws, at('12:00'), 250);
  await recordEvent(ws, fiveHour(0.4, at('17:00')), at('13:00'));
  const w = read(ws, at('13:00')).windows['five-hour'];
  assert.deepEqual([...figure(w), w.tokens], [40, 'official', 250]);
});

test('#904 a window that reached its limit gives no estimate to another length or another account', async (t) => {
  const ws = newWorkspace(t);
  await used(ws, at('06:00'), 1000);
  await recordEvent(ws, claudeEvent({
    five_hour: { utilization: 1, resetsAt: END / 1000 },
    seven_day: { utilization: 0.5, resetsAt: at('11:00') / 1000 },
  }));
  await recordEvent(ws, fiveHour(0.5), NOW, 'a2');
  await used(ws, at('12:00'), 250);
  await used(ws, at('12:00'), 250, { accountId: 'a2' });
  assert.deepEqual(figure(read(ws, at('13:00')).windows['five-hour']), [25, 'estimate']);
  assert.deepEqual(figure(read(ws, at('13:00')).windows.weekly), [null, 'unknown']);
  assert.deepEqual(figure(read(ws, at('13:00'), 'a2').windows['five-hour']), [null, 'unknown']);
});

for (const [what, before, utilization, after] of /** @type {[string, (number | null)[], number, (number | null)[]][]} */ ([
  ['no window reached its limit', [1000], 0.8, [250]],
  ['the window that reached its limit has no tokens', [], 1, [250]],
  ['a call of the window that reached its limit reported no tokens', [1000, null], 1, [250]],
  ['a call of the current window reported no tokens', [1000], 1, [250, null]],
])) {
  test(`#904 when ${what}, the known tokens are shown and the percentage is unknown`, async (t) => {
    const ws = newWorkspace(t);
    for (const total of before) await used(ws, at('06:00'), total);
    await recordEvent(ws, fiveHour(utilization));
    for (const total of after) await used(ws, at('12:00'), total);
    const w = read(ws, at('13:00')).windows['five-hour'];
    assert.deepEqual([...figure(w), w.tokens], [null, 'unknown', 250]);
  });
}

for (const [what, message, expected] of /** @type {[string, string, any[]][]} */ ([
  ['names the window', FIVE_HOUR_NOTICE, [25, 'estimate']],
  ['states the end of the window', limitUntil(END), [25, 'estimate']],
  ['cannot be tied to a window', limitUntil(at('11:30')), [null, 'unknown']],
])) {
  test(`#904 after a limit notice that ${what}, the next window is ${expected[1]}`, async (t) => {
    const ws = newWorkspace(t);
    await used(ws, at('06:00'), 1000);
    await recordEvent(ws, fiveHour(0.8));
    await recordFailure(ws, message);
    await used(ws, at('12:00'), 250);
    assert.deepEqual(figure(read(ws, at('13:00')).windows['five-hour']), expected);
  });
}

// ---- outdated ---------------------------------------------------------------------------------------

test('#904 outdated: from its renewal on, a reading is unknown and keeps its time, without a write', async (t) => {
  const ws = newWorkspace(t);
  await recordEvent(ws, fiveHour(0.42));
  const before = stateText(ws);
  assert.deepEqual(figure(read(ws, END - 1).windows['five-hour']), [42, 'official']);
  const w = read(ws, END).windows['five-hour'];
  assert.deepEqual([...figure(w), w.readAt], [null, 'unknown', iso(NOW)]);
  assert.equal(stateText(ws), before);
});

test('#904 outdated: without a renewal time, a reading lasts one window length', async (t) => {
  const ws = newWorkspace(t);
  await recordPlan(ws, codexPlan([codexWindow(300, 42, null)]));
  const fresh = read(ws, NOW + 299 * MINUTE).windows['five-hour'];
  assert.deepEqual([...figure(fresh), fresh.start, fresh.end], [42, 'official', null, null]);
  const old = read(ws, NOW + 301 * MINUTE).windows['five-hour'];
  assert.deepEqual([...figure(old), old.readAt], [null, 'unknown', iso(NOW)]);
});

// ---- limit notice -----------------------------------------------------------------------------------

test('#904 a limit notice blocks until its stated time, whatever a later official percentage says', async (t) => {
  const ws = newWorkspace(t);
  const until = at('12:00');
  await recordFailure(ws, limitUntil(until));
  await recordEvent(ws, fiveHour(0.1), NOW + MINUTE);
  const account = read(ws, NOW + MINUTE);
  assert.equal(account.blockedUntil, iso(until));
  assert.deepEqual(figure(account.windows['five-hour']), [10, 'official']);
  assert.equal(read(ws, until - 1).blockedUntil, iso(until));
  assert.equal(read(ws, until + 1).blockedUntil, null);
});

test('#904 a limit notice blocks an account whose estimate is below 100%', async (t) => {
  const ws = newWorkspace(t);
  await reachedLimit(ws);
  await used(ws, at('12:00'), 250);
  await recordFailure(ws, limitUntil(at('16:00')), at('13:00'));
  const account = read(ws, at('13:00'));
  assert.equal(account.blockedUntil, iso(at('16:00')));
  assert.deepEqual(figure(account.windows['five-hour']), [25, 'estimate']);
});

for (const [what, settings, minutes] of /** @type {[string, object, number][]} */ ([
  ['the default cooldown', {}, 60],
  ['the cooldown of Settings', { accountCooldownMinutes: 15 }, 15],
])) {
  test(`#904 a limit notice with no time blocks for ${what}`, async (t) => {
    const ws = newWorkspace(t, settings);
    await recordFailure(ws, "You've reached your free Grok Build usage limit", NOW, 'grok-cli');
    assert.equal(read(ws, NOW).blockedUntil, iso(NOW + minutes * MINUTE));
  });
}

test('#904 a second notice never shortens the block, and a later one extends it', async (t) => {
  const ws = newWorkspace(t);
  await recordFailure(ws, limitUntil(at('13:00')));
  await recordFailure(ws, FIVE_HOUR_NOTICE, NOW + MINUTE);
  assert.equal(read(ws, NOW + MINUTE).blockedUntil, iso(at('13:00')));
  await recordFailure(ws, limitUntil(at('14:00')), NOW + 2 * MINUTE);
  assert.equal(read(ws, NOW + 2 * MINUTE).blockedUntil, iso(at('14:00')));
});

// ---- no weekly limit --------------------------------------------------------------------------------

test('#904 a Codex plan with only a 300-minute window confirms there is no weekly limit, until a plan has one', async (t) => {
  const ws = newWorkspace(t);
  await recordPlan(ws, codexPlan([codexWindow(300, 42, END)]));
  const { windows } = read(ws, NOW);
  assert.deepEqual([windows.weekly.noLimit, windows.weekly.usedPercent, windows['five-hour'].noLimit], [true, null, false]);
  const later = NOW + MINUTE;
  await recordPlan(ws, codexPlan([codexWindow(300, 42, END), codexWindow(10080, 7, WEEK_END)], iso(later)), later);
  const { weekly } = read(ws, later).windows;
  assert.deepEqual([weekly.noLimit, ...figure(weekly)], [false, 7, 'official']);
});

for (const [what, record] of /** @type {[string, (ws: any) => Promise<any>][]} */ ([
  ['a null plan', (ws) => recordPlan(ws, null)],
  ['a plan with no windows', (ws) => recordPlan(ws, codexPlan([]))],
  ['a plan whose window has no length', (ws) => recordPlan(ws, codexPlan([codexWindow(null, 42, END)]))],
  ['a Claude event without seven_day', (ws) => recordEvent(ws, fiveHour(0.42))],
])) {
  test(`#904 ${what} leaves the weekly window unread, not confirmed absent`, async (t) => {
    const ws = newWorkspace(t);
    await record(ws);
    const { weekly } = read(ws, NOW).windows;
    assert.deepEqual([weekly.noLimit, ...figure(weekly)], [false, null, 'unknown']);
  });
}

// ---- sign-in ----------------------------------------------------------------------------------------

for (const [what, type, message, signIn, blocked] of /** @type {[string, string, string, string, boolean][]} */ ([
  ['an expired Claude session', 'claude-code', SIGNED_OUT, 'sign-in-again', false],
  ['an expired Codex session', 'codex-cli', 'Your access token could not be refreshed. Please log out and sign in again.', 'sign-in-again', false],
  ['a usage limit', 'claude-code', limitUntil(at('12:00')), 'signed-in', true],
  ['a provider that cannot be reached', 'claude-code', 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', 'unavailable', false],
])) {
  test(`#904 ${what} reads as ${signIn}${blocked ? ' and blocked' : ''}, and changes no percentage`, async (t) => {
    const ws = newWorkspace(t);
    await load().recordSignIn(ws, { accountId: 'a1', status: { signedIn: true }, now: NOW });
    await recordEvent(ws, fiveHour(0.42));
    await recordFailure(ws, message, NOW + MINUTE, type);
    const account = read(ws, NOW + MINUTE);
    assert.equal(account.signIn, signIn);
    assert.equal(account.blockedUntil !== null, blocked);
    assert.deepEqual(figure(account.windows['five-hour']), [42, 'official']);
  });
}

test('#904 a new sign-in ends the sign-in again state, and a missing one asks for it', async (t) => {
  const { recordSignIn } = load();
  const ws = newWorkspace(t);
  await recordFailure(ws, SIGNED_OUT);
  await recordSignIn(ws, { accountId: 'a1', status: { signedIn: true }, now: NOW + MINUTE });
  assert.equal(read(ws, NOW + MINUTE).signIn, 'signed-in');
  await recordSignIn(ws, { accountId: 'a1', status: { signedIn: false }, now: NOW + 2 * MINUTE });
  assert.equal(read(ws, NOW + 2 * MINUTE).signIn, 'sign-in-again');
});

// accountStatus answers signedIn: false for a null folder without looking, so it proves nothing there
test('#904 a System default account (dir null) is not reported as signed out by accountStatus', async (t) => {
  const ws = newWorkspace(t);
  await writeConfig(ws, { accounts: [{ id: 'a1', name: 'System default', provider: 'claude', type: null, dir: null }] }, { revision: 0 });
  await load().recordSignIn(ws, { accountId: 'a1', status: { signedIn: false }, now: NOW });
  assert.equal(read(ws, NOW).signIn, 'unknown');
});

test('#904 no message text, e-mail or credential reaches state.json', async (t) => {
  const ws = newWorkspace(t);
  await load().recordSignIn(ws, { accountId: 'a1', status: { signedIn: true, account: 'someone@example.com' }, now: NOW });
  const messages = [SIGNED_OUT, FIVE_HOUR_NOTICE, 'API Error: 500 Internal server error'];
  for (const [i, message] of messages.entries()) await recordFailure(ws, `${message} someone@example.com sk-test-904`, NOW + (i + 1) * MINUTE);
  const text = stateText(ws);
  assert.deepEqual(['someone@example.com', 'sk-test-904', 'Not logged in', 'hit your', 'API Error'].filter((s) => text.includes(s)), []);
});

// ---- writes -----------------------------------------------------------------------------------------

test('#904 two readings saved at once for different accounts are both kept, with what was there', async (t) => {
  const ws = newWorkspace(t);
  const blockedUntil = iso(at('12:00'));
  await writeState(ws, { accounts: { old: { blockedUntil }, a1: { blockedUntil } } }, { revision: 0 });
  await Promise.all([recordEvent(ws, fiveHour(0.42)), recordPlan(ws, codexPlan([codexWindow(300, 7, END)]), NOW, 'a2')]);
  assert.deepEqual(figure(read(ws, NOW).windows['five-hour']), [42, 'official']);
  assert.deepEqual(figure(read(ws, NOW, 'a2').windows['five-hour']), [7, 'official']);
  // a state.json saved before the readings holds only blockedUntil
  assert.deepEqual(['old', 'a1'].map((id) => read(ws, NOW, id).blockedUntil), [blockedUntil, blockedUntil]);
});

test('#904 an older reading never replaces a newer one', async (t) => {
  const ws = newWorkspace(t);
  await recordPlan(ws, codexPlan([codexWindow(300, 42, END)], iso(at('08:30'))));
  const before = stateText(ws);
  await recordPlan(ws, codexPlan([codexWindow(300, 10, END)], iso(at('08:00'))));
  assert.deepEqual(figure(read(ws, NOW).windows['five-hour']), [42, 'official']);
  assert.equal(stateText(ws), before);
});

test('#904 an identical reading does not change the revision', async (t) => {
  const ws = newWorkspace(t);
  await recordEvent(ws, fiveHour(0.42));
  const { revision } = readState(ws);
  // Claude repeats its event during a turn
  await recordEvent(ws, fiveHour(0.42), NOW + 1000);
  assert.equal(readState(ws).revision, revision);
});

// ---- unchanged --------------------------------------------------------------------------------------

async function recordEverything(ws, more = {}) {
  const { recordClaudeEvent, recordCodexPlan, recordFailure: failure, recordSignIn } = load();
  const common = { accountId: 'a1', now: NOW + MINUTE, ...more };
  await recordClaudeEvent(ws, { ...common, event: fiveHour(0.9) });
  await recordCodexPlan(ws, { ...common, plan: codexPlan([codexWindow(300, 95, END)], iso(NOW + MINUTE)) });
  await failure(ws, { ...common, type: 'claude-code', message: limitUntil(at('12:00')) });
  await failure(ws, { ...common, type: 'claude-code', message: SIGNED_OUT });
  await recordSignIn(ws, { ...common, status: { signedIn: true } });
}

test('#904 with Accounts v2 off nothing is written and accounts/ is not created', async (t) => {
  const ws = newWorkspace(t, { accountsV2: false });
  await recordEverything(ws);
  assert.equal(fs.existsSync(accountsDir(ws)), false);
});

test('#904 with Accounts v2 turned off later, the saved readings are left as they are', async (t) => {
  const ws = newWorkspace(t);
  await recordEvent(ws, fiveHour(0.42));
  const before = stateText(ws);
  writeSettings(ws, { accountsV2: false });
  await recordEverything(ws);
  assert.equal(stateText(ws), before);
});

test('#904 a simulated call never changes the real account\'s reading, nor its tokens', async (t) => {
  const ws = newWorkspace(t);
  await used(ws, at('06:00'), 1000);
  await recordEvent(ws, fiveHour(0.42));
  const before = read(ws, NOW + MINUTE);
  assert.equal(before.windows['five-hour'].tokens, 1000);
  await recordEverything(ws, { simulated: true });
  await used(ws, at('07:00'), 5000, { simulated: true });
  assert.deepEqual(read(ws, NOW + MINUTE), before);
});

test('#904 a damaged state.json is reported and left as it is', async (t) => {
  const ws = newWorkspace(t);
  fs.mkdirSync(accountsDir(ws), { recursive: true });
  fs.writeFileSync(stateFile(ws), '{ "accounts"');
  assert.throws(() => read(ws, NOW), /state\.json/);
  await assert.rejects(async () => recordEvent(ws, fiveHour(0.42)), /state\.json/);
  assert.equal(stateText(ws), '{ "accounts"');
});

test('#904 a limit notice leaves the accounts of Settings and accounts-out.json, which the runs use, alone', async (t) => {
  const ws = newWorkspace(t, { providers: { claude: { accounts: [{ name: 'Work', dir: '/profiles/work' }] } } });
  const before = fs.readFileSync(ws.settings, 'utf8');
  await recordFailure(ws, limitUntil(at('12:00')));
  assert.equal(read(ws, NOW).blockedUntil, iso(at('12:00')));
  assert.equal(fs.readFileSync(ws.settings, 'utf8'), before);
  assert.equal(fs.existsSync(path.join(ws.root, 'accounts-out.json')), false);
});
