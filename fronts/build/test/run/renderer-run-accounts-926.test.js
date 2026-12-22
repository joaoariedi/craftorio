// #926 acceptance tests (written before the code): a run's accounts, as Accounts v2 records them, on the Run screen.
// - Overview (fronts/build/views/run/run-overview.js): one line per provider the run used (simulates || provider: a
//   simulated session's provider is `mock`), with the provider, the account of its latest session and the reason it was
//   chosen, in words. The name leads, the reason follows; a long name has its whole text on hover (a title attribute).
//   While the provider's agent waits for an account the line says why; then the account again. A run with no
//   account_id (Accounts v2 off) has no accounts block.
// - Activity (fronts/build/views/run/run-activity-model.js, read by run-activity.js): a switch row names both accounts,
//   the reason the new one was chosen and its time; a wait row with a `reason` is `waiting` while it lasts, says why and
//   the next attempt in the workspace time zone, and ends (the row stays) on the same agent's session.opened,
//   agent.account_switch or agent.fallback, the same agent's new run.waiting_credits, run.recovered or workflow.finished;
//   another agent's events never end it (two agents may wait at once). A wait without `reason` (flag off) stays `done`,
//   as today.
// - Session badges (run.js: the session card and the session detail of the Sessions dialog): their tooltip names the
//   account by its current name, or its recorded name marked as removed. No row, line or title ever shows the provider's raw message (`reason`
//   of agent.account_switch) or a raw code.
// - Names: the new module fronts/build/views/run/run-accounts.js (window.RunAccounts, listed in index.html) reads
//   api.listAccounts() once when a run with an account id is shown and once more after each accounts:changed
//   (api.onAccountsChanged); an older read answered late never undoes a newer one; run events and the clock never
//   read it; a run with no account id never does. A renamed account shows its current name; one no longer listed shows its recorded name marked as removed; a refused
//   (accounts-v2-off) or failed list shows the recorded names, unmarked, with no error.
// Seams: the whole page (packages/ui-kit/test/agent-chat-page-harness.js: index.html in mini-dom, every page script, a
// fake window.api). A past run is opened with openPastRun (its events from api.runEvents); a run in progress is listed
// by api.listActiveRuns, replayed from api.runEvents and followed through the api.onEvent handlers. The status checks of
// the wait row also run on RunActivityModel.build alone, without window.RunAccounts (the existing harness has none).
//
// The contract this file pins (names the issue leaves open; the developer implements them):
//   data-testid="run-overview-accounts"   the Overview's accounts block (absent with no account id)
//   data-testid="run-overview-account"    one line per provider, inside it
//   i18n keys (en.json): run.account_reason.<choice code> and run.account_reason.other, run.account_wait.<wait code> and
//     run.account_wait.other, run.account_next_attempt_unknown, run.account_removed. Texts are checked by the literal
//     parts of each key's en.json text (between its {placeholders}), read at test time, so the wording is free.
//   Activity rows keep their data-testid (run-chat-account-switch, run-waiting-credits) and data-state (waiting, passed…).
//   RunAccounts reads the list whatever state.settings.accountsV2 says (a refusal answers when it is off); the settings
//   here leave the flag unset so that Settings' own list (settings-accounts-v2.js) does not follow accounts:changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const I18n = require('@craftorio/shared/i18n');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

const RUN_ID = '20261201-100000-ac926926';
const RAW = 'RAW-PROVIDER-926 You have hit your limit, resets 3pm';
const TZ = 'Asia/Tokyo'; // the workspace's zone: 10:30 UTC is 19:30 there
const NEXT = '2026-12-01T10:30:00.000Z';
const CHOICES = ['below-threshold', 'unknown-quota', 'reserve', 'within-limits', 'next-in-turn', 'exclusive-use'];
const WAITS = ['usage-limit', 'out-of-credits', 'account-limit', 'none-eligible', 'no-accounts'];

// ---- the words, from en.json ----------------------------------------------------------------------------------

const EN_FILE = path.join(__dirname, '../../../../packages/shared/i18n/en.json');
/** The literal parts of an en.json text: fails when the key is missing. */
function parts(key) {
  const text = JSON.parse(fs.readFileSync(EN_FILE, 'utf8'))[key];
  assert.equal(typeof text, 'string', `en.json has ${key}`);
  const found = text.split(/\{[^}]*\}/).map((p) => p.replace(/^[\s.,:;·—-]+|[\s.,:;·—-]+$/g, '')).filter((p) => p.length >= 3);
  assert.ok(found.length > 0, `${key} has words`);
  return found;
}
const has = (said, key) => parts(key).every((p) => said.toLowerCase().includes(p.toLowerCase()));
function says(said, key, what = '') {
  for (const p of parts(key)) assert.ok(said.toLowerCase().includes(p.toLowerCase()), `${what} says ${key} ("${p}"): "${said}"`);
}
function noRaw(said, codes = [], what = '') {
  assert.equal(said.includes('RAW-PROVIDER-926'), false, `${what} quotes the provider's message: "${said}"`);
  for (const code of codes) assert.equal(said.includes(code), false, `${what} shows the raw code ${code}: "${said}"`);
}

// ---- the run's events -----------------------------------------------------------------------------------------

const ts = (seq) => `2026-12-01T10:00:${String(seq).padStart(2, '0')}.000Z`;
const ev = (seq, type, extra = {}) => ({ seq, ts: ts(seq), run_id: RUN_ID, type, ...extra });
const started = (seq = 1) => ev(seq, 'workflow.started', { workflow: 'feature', version: '1', mock: false, inputs: { task: 'Accounts' }, steps: [{ id: 'develop' }, { id: 'review' }] });
const opened = (seq, id, { agent = 'developer', provider = 'claude', model = 'claude-opus-5-5', account, accountId, choice, simulates } = {}) => ev(seq, 'session.opened', {
  session_id: id, step_id: 'develop',
  session: {
    id, agent, provider, model, status: 'idle', ...(simulates ? { simulates } : {}), ...(account ? { account } : {}),
    ...(accountId ? { account_id: accountId, choice_reason: choice } : {}),
  },
});
const sent = (seq, id) => ev(seq, 'session.message_sent', { session_id: id, step_id: 'develop', turn: 1, prompt: 'Implement it' });
const received = (seq, id) => ev(seq, 'session.message_received', { session_id: id, step_id: 'develop', turn: 1, text: 'Done.', usage: { input: 10, output: 5 }, duration_ms: 500 });
const switched = (seq, { from = 'Work', to = 'Home', fromId = 'acc-work', toId = 'acc-home', choice = 'reserve', agent = 'developer' } = {}) => ev(seq, 'agent.account_switch', {
  agent, step_id: 'develop', provider: 'claude', from, to, from_id: fromId, to_id: toId, reason: RAW, choice_reason: choice, until: '2026-12-01T15:00:00.000Z',
});
const waiting = (seq, reason, { next = NEXT, agent = 'developer', provider = 'claude' } = {}) => ev(seq, 'run.waiting_credits', {
  agent, step_id: 'develop', provider, until: next, ...(reason ? { reason, next_attempt: next } : {}),
});

// a run on claude (Accounts v2): Work (below threshold), then a switch to Home (the reserve)
const V2_RUN = [
  started(1), ev(2, 'step.started', { step_id: 'develop', visit: 1, step_type: 'agent' }),
  opened(3, 's1', { account: 'Work', accountId: 'acc-work', choice: 'below-threshold' }), sent(4, 's1'), received(5, 's1'),
  switched(6), opened(7, 's2', { account: 'Home', accountId: 'acc-home', choice: 'reserve' }), sent(8, 's2'), received(9, 's2'),
];
// the same run with Accounts v2 off: names only, no ids, no reasons
const OFF_RUN = [
  started(1), ev(2, 'step.started', { step_id: 'develop', visit: 1, step_type: 'agent' }),
  opened(3, 's1', { account: 'Work' }), sent(4, 's1'), received(5, 's1'),
  ev(6, 'agent.account_switch', { agent: 'developer', step_id: 'develop', provider: 'claude', from: 'Work', to: 'Home', reason: RAW, until: null }),
  opened(7, 's2', { account: 'Home' }), sent(8, 's2'), received(9, 's2'),
];

// ---- what listAccounts answers --------------------------------------------------------------------------------

const account = (id, name, provider = 'claude') => ({ id, name, provider, type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {} });
const listed = (accounts) => ({
  ok: true, revision: 1, exclusiveUse: null, waiting: [], connectionTypes: [], recordedSince: null,
  distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only', order: accounts.map((a) => a.id) },
  accounts: accounts.map((a, position) => ({ ...a, position })),
});
const ACCOUNTS = [account('acc-work', 'Work'), account('acc-home', 'Home'), account('acc-codex', 'Codex team', 'codex')];

// ---- the page -------------------------------------------------------------------------------------------------

const flat = (el) => (el ? textOf(el).replace(/\s+/g, ' ').trim() : '');
const plain = (v) => JSON.parse(JSON.stringify(v));

/**
 * The Run screen of RUN_ID. past: opened from disk (openPastRun); else a run in progress (listed by listActiveRuns,
 * replayed, then followed live). list(): what api.listAccounts answers (a function: called each time).
 */
async function openRun(events, { past = true, list = () => listed(ACCOUNTS) } = {}) {
  const engine = { list };
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true, timeZone: TZ }),
      runEvents: async () => plain(events),
      listActiveRuns: async () => (past ? [] : [{ runId: RUN_ID, workflow: 'feature', gates: [] }]),
      listRuns: async () => ({ runs: [] }),
      listAccounts: async () => plain(await engine.list()),
    },
  });
  const before = page.callsTo('listAccounts').length;
  page.sandbox.__runId = RUN_ID;
  page.run(past ? 'openPastRun(__runId)' : 'showRun(__runId, { overview: true })');
  await settle(40);
  assert.equal(page.run('state.view'), 'run', 'the Run screen shows');
  assert.equal(page.run('state.runId'), RUN_ID, 'the Run screen shows the run');
  const s = {
    page, engine,
    reads: () => page.callsTo('listAccounts').length - before,
    overview: () => page.$('#run-overview'),
    block: () => s.overview()?.querySelector('[data-testid="run-overview-accounts"]') || null,
    lines: () => (s.overview()?.querySelectorAll('[data-testid="run-overview-account"]') || []),
    line(re) {
      const all = Array.from(s.lines());
      const found = all.find((l) => re.test(flat(l)));
      assert.ok(found, `an accounts line matches ${re} (lines: ${all.map(flat).join(' | ') || 'none'})`);
      return found;
    },
    async fire(...more) {
      for (const e of more) for (const fn of page.handlers.onEvent || []) fn(plain(e));
      await settle(40);
    },
    async changed() {
      for (const fn of page.handlers.onAccountsChanged || []) fn({});
      await settle(40);
    },
    async tab(re) {
      const tab = Array.from(page.$('#view-run').querySelectorAll('[role="tab"]')).find((t) => re.test(flat(t)));
      assert.ok(tab, `a tab matches ${re}`);
      tab.click();
      await settle(20);
    },
    async activity() { await s.tab(/^activity$/i); return page.$('#run-activity'); },
    rows: (testid) => Array.from(page.$('#run-activity').querySelectorAll(`[data-testid="${testid}"]`)),
    html: (sel) => page.$(sel)?.innerHTML || '',
  };
  return s;
}

// ---- Overview -------------------------------------------------------------------------------------------------

test('#926 Overview: a run on one provider has one accounts line with the provider, its latest account and why it was chosen', { timeout: 60000 }, async () => {
  const s = await openRun(V2_RUN);
  assert.ok(s.block(), 'the Overview has an accounts block');
  assert.equal(s.lines().length, 1, 'one line per provider');
  const line = flat(s.lines()[0]);
  assert.match(line, /claude/i, 'the line names the provider');
  assert.match(line, /\bHome\b/, 'the account of the latest session');
  says(line, 'run.account_reason.reserve', 'the line');
  assert.equal(has(line, 'run.account_reason.below-threshold'), false, `not the first session's reason: "${line}"`);
  noRaw(line, CHOICES, 'the line');
  noRaw(s.html('#run-overview'), [], 'the Overview markup');
});

test('#926 Overview: the account name leads and the reason follows', { timeout: 60000 }, async () => {
  const s = await openRun(V2_RUN);
  const line = flat(s.line(/claude/i));
  const reason = parts('run.account_reason.reserve')[0].toLowerCase();
  const name = line.indexOf('Home');
  assert.ok(name >= 0, line);
  assert.ok(line.toLowerCase().indexOf(reason) > name, `the name comes before the reason: "${line}"`);
});

test('#926 Overview: a long account name has its whole text on hover', { timeout: 60000 }, async () => {
  const long = 'Equipe de plataforma e infraestrutura compartilhada da empresa, conta principal de produção';
  const events = [started(1), opened(2, 's1', { account: long, accountId: 'acc-long', choice: 'within-limits' }), sent(3, 's1'), received(4, 's1')];
  const s = await openRun(events, { list: () => listed([account('acc-long', long)]) });
  const line = s.line(/claude/i);
  const titles = Array.from(line.querySelectorAll('[title]')).map((el) => el.getAttribute('title'));
  if (line.getAttribute('title') != null) titles.push(line.getAttribute('title'));
  assert.ok(titles.includes(long), `an element of the line has the whole name as its title (titles: ${titles.join(' | ') || 'none'})`);
});

test('#926 Overview: an agent that fell back to another provider gives one line per provider, each with its own account', { timeout: 60000 }, async () => {
  const events = [
    started(1), opened(2, 's1', { account: 'Work', accountId: 'acc-work', choice: 'below-threshold' }), sent(3, 's1'), received(4, 's1'),
    ev(5, 'agent.fallback', { agent: 'developer', step_id: 'develop', from: 'claude:claude-opus-5-5', to: 'codex:gpt-5', reason: RAW }),
    opened(6, 's3', { provider: 'codex', model: 'gpt-5', account: 'Codex team', accountId: 'acc-codex', choice: 'within-limits' }), sent(7, 's3'), received(8, 's3'),
  ];
  const s = await openRun(events);
  assert.equal(s.lines().length, 2, `two lines: ${Array.from(s.lines()).map(flat).join(' | ')}`);
  const claude = flat(s.line(/claude/i));
  const codex = flat(s.line(/codex/i));
  assert.match(claude, /\bWork\b/);
  says(claude, 'run.account_reason.below-threshold', 'the claude line');
  assert.match(codex, /Codex team/);
  says(codex, 'run.account_reason.within-limits', 'the codex line');
  noRaw(flat(s.block()), CHOICES, 'the accounts block');
});

test('#926 Overview: a simulated run groups its sessions by the provider they simulate, never "mock"', { timeout: 60000 }, async () => {
  const events = [
    started(1),
    opened(2, 's1', { provider: 'mock', simulates: 'claude', account: 'Work', accountId: 'acc-work', choice: 'next-in-turn' }), sent(3, 's1'), received(4, 's1'),
    opened(5, 's4', { agent: 'reviewer', provider: 'mock', simulates: 'codex', model: 'gpt-5', account: 'Codex team', accountId: 'acc-codex', choice: 'unknown-quota' }),
  ];
  const s = await openRun(events);
  assert.equal(s.lines().length, 2, `one line per simulated provider: ${Array.from(s.lines()).map(flat).join(' | ')}`);
  assert.match(flat(s.line(/claude/i)), /\bWork\b/);
  assert.match(flat(s.line(/codex/i)), /Codex team/);
  assert.doesNotMatch(flat(s.block()), /\bmock\b/i);
});

test('#926 Overview: a run with no account id (Accounts v2 off) has no accounts block and never reads the accounts', { timeout: 60000 }, async () => {
  const s = await openRun(OFF_RUN);
  assert.equal(s.block(), null, 'no accounts block');
  assert.equal(s.lines().length, 0);
  await s.activity();
  await s.changed();
  await s.tab(/^overview$/i);
  assert.equal(s.reads(), 0, 'api.listAccounts is never called for it');
});

test('#926 Overview: an unknown choice code says the general reason, never the code', { timeout: 60000 }, async () => {
  const events = [started(1), opened(2, 's1', { account: 'Work', accountId: 'acc-work', choice: 'a-new-choice-926' }), sent(3, 's1'), received(4, 's1')];
  const s = await openRun(events);
  const line = flat(s.line(/claude/i));
  says(line, 'run.account_reason.other', 'the line');
  noRaw(line, ['a-new-choice-926'], 'the line');
});

// ---- Activity: the switch row ---------------------------------------------------------------------------------

test('#926 Activity: a switch row names both accounts, why the new one was chosen and when, never the provider\'s message', { timeout: 60000 }, async () => {
  const s = await openRun(V2_RUN);
  await s.activity();
  const [row] = s.rows('run-chat-account-switch');
  assert.ok(row, 'a switch row');
  const said = flat(row);
  assert.match(said, /\bWork\b/);
  assert.match(said, /\bHome\b/);
  says(said, 'run.account_reason.reserve', 'the switch row');
  assert.ok(said.includes(s.page.run(`timeOf(${JSON.stringify(ts(6))})`)), `the row shows its time: "${said}"`);
  noRaw(said, CHOICES, 'the switch row');
  noRaw(row.innerHTML, [], 'the switch row markup');
});

test('#926 Activity: each choice code reads in words, and an unknown one says the general reason', { timeout: 60000 }, async () => {
  const codes = [...CHOICES, 'a-new-choice-926'];
  const events = [started(1), opened(2, 's1', { account: 'Work', accountId: 'acc-work', choice: 'below-threshold' }),
    ...codes.map((choice, i) => switched(3 + i, { choice, from: i % 2 ? 'Home' : 'Work', to: i % 2 ? 'Work' : 'Home', fromId: i % 2 ? 'acc-home' : 'acc-work', toId: i % 2 ? 'acc-work' : 'acc-home' }))];
  const s = await openRun(events);
  await s.activity();
  const rows = s.rows('run-chat-account-switch').map(flat);
  assert.equal(rows.length, codes.length, 'one switch row each');
  codes.forEach((code, i) => {
    says(rows[i], CHOICES.includes(code) ? `run.account_reason.${code}` : 'run.account_reason.other', `the ${code} row`);
    noRaw(rows[i], [...CHOICES, 'a-new-choice-926'], `the ${code} row`);
  });
});

test('#926 Activity: a switch row of a run with Accounts v2 off stays as today (names, no reason)', { timeout: 60000 }, async () => {
  const s = await openRun(OFF_RUN);
  await s.activity();
  const [row] = s.rows('run-chat-account-switch');
  const said = flat(row);
  assert.match(said, /\bWork\b/);
  assert.match(said, /\bHome\b/);
  for (const code of CHOICES) assert.equal(has(said, `run.account_reason.${code}`), false, `no ${code} reason: "${said}"`);
  noRaw(said, [], 'the switch row');
});

// ---- Activity and Overview: the wait --------------------------------------------------------------------------

const LIVE_START = [started(1), ev(2, 'step.started', { step_id: 'develop', visit: 1, step_type: 'agent' }),
  opened(3, 's1', { account: 'Work', accountId: 'acc-work', choice: 'below-threshold' }), sent(4, 's1')];

test('#926 a run waiting for an account: the wait row is waiting, says why and the next attempt in the workspace zone; it ends on the agent\'s next session', { timeout: 60000 }, async () => {
  const s = await openRun(LIVE_START, { past: false });
  await s.fire(waiting(5, 'usage-limit'));
  await s.activity();
  let [row] = s.rows('run-waiting-credits');
  assert.ok(row, 'a wait row');
  assert.equal(row.getAttribute('data-state'), 'waiting', 'the wait row is waiting while it lasts');
  const said = flat(row);
  says(said, 'run.account_wait.usage-limit', 'the wait row');
  assert.match(said, /\b19:30\b|\b7:30\s*PM\b/i, `the next attempt in ${TZ}: "${said}"`);
  assert.doesNotMatch(said, /\b10:30\b/, `not in UTC: "${said}"`);
  noRaw(said, WAITS, 'the wait row');

  await s.fire(opened(6, 's2', { account: 'Home', accountId: 'acc-home', choice: 'next-in-turn' }));
  [row] = s.rows('run-waiting-credits');
  assert.ok(row, 'the wait row stays');
  assert.notEqual(row.getAttribute('data-state'), 'waiting', 'the wait ended with the agent\'s next session');
});

test('#926 Overview: the provider\'s line says why it waits while it lasts, then the account again', { timeout: 60000 }, async () => {
  const s = await openRun(LIVE_START, { past: false });
  await s.fire(waiting(5, 'none-eligible'));
  let line = flat(s.line(/claude/i));
  says(line, 'run.account_wait.none-eligible', 'the line during the wait');
  noRaw(line, WAITS, 'the line');
  await s.fire(opened(6, 's2', { account: 'Home', accountId: 'acc-home', choice: 'next-in-turn' }));
  line = flat(s.line(/claude/i));
  assert.match(line, /\bHome\b/, 'the account again');
  says(line, 'run.account_reason.next-in-turn', 'the line after the wait');
  assert.equal(has(line, 'run.account_wait.none-eligible'), false, `the wait is over: "${line}"`);
});

test('#926 Activity: a wait with no next attempt says it is not known', { timeout: 60000 }, async () => {
  const s = await openRun(LIVE_START, { past: false });
  await s.fire(waiting(5, 'out-of-credits', { next: null }));
  await s.activity();
  const [row] = s.rows('run-waiting-credits');
  assert.ok(row, 'a wait row');
  says(flat(row), 'run.account_wait.out-of-credits', 'the wait row');
  says(flat(row), 'run.account_next_attempt_unknown', 'the wait row');
});

test('#926 Activity: each wait code reads in words, and an unknown one says the general reason', { timeout: 60000 }, async () => {
  const codes = [...WAITS, 'a-new-wait-926'];
  const events = [started(1), opened(2, 's1', { account: 'Work', accountId: 'acc-work', choice: 'below-threshold' }), ...codes.map((code, i) => waiting(3 + i, code))];
  const s = await openRun(events);
  await s.activity();
  const rows = s.rows('run-waiting-credits').map(flat);
  assert.equal(rows.length, codes.length, 'one wait row each');
  codes.forEach((code, i) => {
    says(rows[i], WAITS.includes(code) ? `run.account_wait.${code}` : 'run.account_wait.other', `the ${code} row`);
    noRaw(rows[i], [...WAITS, 'a-new-wait-926'], `the ${code} row`);
  });
});

test('#926 two agents waiting at once: one agent\'s wait never ends the other\'s, in the Activity or the Overview', { timeout: 60000 }, async () => {
  const s = await openRun([...LIVE_START,
    opened(5, 's5', { agent: 'reviewer', provider: 'codex', model: 'gpt-5', account: 'Codex team', accountId: 'acc-codex', choice: 'within-limits' })], { past: false });
  await s.fire(waiting(6, 'usage-limit'), waiting(7, 'none-eligible', { agent: 'reviewer', provider: 'codex' }));
  const stateOf = (key) => {
    const row = s.rows('run-waiting-credits').find((r) => has(flat(r), key));
    assert.ok(row, `a wait row says ${key} (rows: ${s.rows('run-waiting-credits').map(flat).join(' | ')})`);
    return row.getAttribute('data-state');
  };
  await s.activity();
  assert.equal(s.rows('run-waiting-credits').length, 2, 'one wait row per agent');
  assert.equal(stateOf('run.account_wait.usage-limit'), 'waiting', 'the developer waits');
  assert.equal(stateOf('run.account_wait.none-eligible'), 'waiting', 'the reviewer\'s wait does not end the developer\'s');
  await s.tab(/^overview$/i);
  says(flat(s.line(/claude/i)), 'run.account_wait.usage-limit', 'the claude line');
  says(flat(s.line(/codex/i)), 'run.account_wait.none-eligible', 'the codex line');

  // the developer goes on with another account: only its wait ends
  await s.fire(opened(8, 's2', { account: 'Home', accountId: 'acc-home', choice: 'next-in-turn' }));
  const claude = flat(s.line(/claude/i));
  assert.match(claude, /\bHome\b/, 'the claude line shows the account again');
  assert.equal(has(claude, 'run.account_wait.usage-limit'), false, `the developer's wait is over: "${claude}"`);
  says(flat(s.line(/codex/i)), 'run.account_wait.none-eligible', 'the codex line still waits');
  await s.activity();
  assert.equal(s.rows('run-waiting-credits').length, 2, 'both wait rows stay');
  assert.notEqual(stateOf('run.account_wait.usage-limit'), 'waiting', 'the developer\'s wait ended');
  assert.equal(stateOf('run.account_wait.none-eligible'), 'waiting', 'the reviewer still waits');
});

// The wait's status, on the model alone (no window.RunAccounts: the model works without it)
function model(events, run = { id: RUN_ID, status: 'running', startedAt: Date.parse(ts(0)), finishedAt: null }) {
  const window = {
    I18n,
    Providers: require('@craftorio/shared/providers'),
    SessionCost: require('@craftorio/shared/session-cost'),
    RunChatModel: require('../../views/runchat/run-chat-model'),
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../../views/run/run-activity-model'), 'utf8'), { window });
  return JSON.parse(JSON.stringify(window.RunActivityModel.build({ events, run })));
}
const waits = (rows) => rows.filter((r) => r.waitingCredits).map((r) => r.status);
const MODEL_START = [started(1), opened(2, 's1', { account: 'Work', accountId: 'acc-work', choice: 'below-threshold' }), sent(3, 's1'), waiting(4, 'usage-limit')];

test('#926 model: a wait with a reason is waiting while it lasts; another agent\'s session does not end it', () => {
  assert.deepEqual(waits(model(MODEL_START)), ['waiting']);
  assert.deepEqual(waits(model([...MODEL_START, opened(5, 's9', { agent: 'reviewer', account: 'Home', accountId: 'acc-home', choice: 'reserve' })])), ['waiting']);
});

for (const [what, end, finished] of [
  ['the same agent\'s session.opened', opened(5, 's2', { account: 'Home', accountId: 'acc-home', choice: 'next-in-turn' })],
  ['the same agent\'s agent.account_switch', switched(5)],
  ['the same agent\'s agent.fallback', ev(5, 'agent.fallback', { agent: 'developer', step_id: 'develop', from: 'claude:claude-opus-5-5', to: 'codex:gpt-5', reason: RAW })],
  ['run.recovered', ev(5, 'run.recovered', { step_id: 'develop' })],
  ['workflow.finished', ev(5, 'workflow.finished', { status: 'failed' }), true],
]) {
  test(`#926 model: a wait ends on ${what}, and its row stays`, () => {
    assert.deepEqual(waits(model(MODEL_START)), ['waiting'], 'waiting before');
    const run = finished ? { id: RUN_ID, status: 'failed', startedAt: Date.parse(ts(0)), finishedAt: Date.parse(ts(5)) } : undefined;
    const after = waits(model([...MODEL_START, end], run));
    assert.equal(after.length, 1, 'the wait row stays');
    assert.notEqual(after[0], 'waiting', 'the wait is over');
  });
}

test('#926 model: a new wait ends the one before; only the new one is waiting', () => {
  assert.deepEqual(waits(model([...MODEL_START, waiting(5, 'none-eligible')])).map((st) => st === 'waiting'), [false, true]);
});

test('#926 model: a wait without a reason (Accounts v2 off) stays done, as today', () => {
  assert.deepEqual(waits(model([started(1), opened(2, 's1', { account: 'Work' }), sent(3, 's1'), waiting(4, null)])), ['done']);
});

test('#926 model: without window.RunAccounts a v2 switch row still names both accounts, never the provider\'s message', () => {
  const rows = model([started(1), opened(2, 's1', { account: 'Work', accountId: 'acc-work', choice: 'below-threshold' }), switched(3)]);
  const row = rows.find((r) => r.accountSwitch);
  assert.ok(row, 'a switch row');
  assert.match(row.text, /\bWork\b/);
  assert.match(row.text, /\bHome\b/);
  assert.equal(JSON.stringify(row).includes('RAW-PROVIDER-926'), false);
});

// ---- the current names ----------------------------------------------------------------------------------------

test('#926 a renamed account shows its current name in the Overview and the Activity, without reopening the run', { timeout: 60000 }, async () => {
  let accounts = ACCOUNTS;
  const s = await openRun(V2_RUN, { list: () => listed(accounts) });
  assert.match(flat(s.line(/claude/i)), /\bHome\b/);
  accounts = ACCOUNTS.map((a) => (a.id === 'acc-home' ? { ...a, name: 'Casa' } : a));
  await s.changed();
  const line = flat(s.line(/claude/i));
  assert.match(line, /\bCasa\b/, 'the current name in the Overview');
  assert.doesNotMatch(line, /\bHome\b/);
  await s.activity();
  const said = flat(s.rows('run-chat-account-switch')[0]);
  assert.match(said, /\bCasa\b/, 'the current name in the switch row');
  assert.match(said, /\bWork\b/);
  assert.doesNotMatch(said, /\bHome\b/);
});

test('#926 a list read before a later rename, answered after it, never brings the older name back', { timeout: 60000 }, async () => {
  const renamed = (name) => ACCOUNTS.map((a) => (a.id === 'acc-home' ? { ...a, name } : a));
  const pending = []; // the reads after the first, each answered when the test says
  let first = true;
  const list = () => {
    if (first) { first = false; return listed(ACCOUNTS); }
    return new Promise((resolve) => pending.push(resolve));
  };
  const s = await openRun(V2_RUN, { list });
  assert.match(flat(s.line(/claude/i)), /\bHome\b/);
  await s.changed(); // read 2: will answer "Antiga" late
  await s.changed(); // read 3: answers "Casa" first
  assert.equal(pending.length, 2, 'one read per accounts:changed');
  pending[1](listed(renamed('Casa')));
  await settle(40);
  assert.match(flat(s.line(/claude/i)), /\bCasa\b/, 'the latest read shows');
  pending[0](listed(renamed('Antiga')));
  await settle(40);
  const line = flat(s.line(/claude/i));
  assert.match(line, /\bCasa\b/, `the late answer is dropped: "${line}"`);
  assert.doesNotMatch(line, /\bAntiga\b/);
});

test('#926 an account no longer listed shows its recorded name, marked as removed', { timeout: 60000 }, async () => {
  const s = await openRun(V2_RUN, { list: () => listed(ACCOUNTS.filter((a) => a.id !== 'acc-home')) });
  const line = flat(s.line(/claude/i));
  assert.match(line, /\bHome\b/, 'the recorded name');
  says(line, 'run.account_removed', 'the line');
  await s.activity();
  says(flat(s.rows('run-chat-account-switch')[0]), 'run.account_removed', 'the switch row');
});

for (const [what, list] of [
  ['refused (accounts-v2-off)', () => ({ ok: false, reason: 'accounts-v2-off', message: RAW })],
  ['failed', () => { throw new Error(RAW); }],
]) {
  test(`#926 a ${what} list leaves the recorded names, unmarked, with no error`, { timeout: 60000 }, async () => {
    const rejected = [];
    const onRejection = (e) => rejected.push(String(e?.message || e));
    process.on('unhandledRejection', onRejection);
    try {
      const s = await openRun(V2_RUN, { list });
      assert.ok(s.reads() >= 1, 'the list was asked for');
      const line = flat(s.line(/claude/i));
      assert.match(line, /\bHome\b/, 'the recorded name');
      says(line, 'run.account_reason.reserve', 'the line');
      assert.equal(has(line, 'run.account_removed'), false, `not marked as removed: "${line}"`);
      noRaw(line, ['accounts-v2-off'], 'the line');
      await s.activity();
      const said = flat(s.rows('run-chat-account-switch')[0]);
      assert.match(said, /\bWork\b/);
      assert.equal(has(said, 'run.account_removed'), false, said);
      await settle(10);
      assert.deepEqual(rejected.filter((m) => m.includes('RAW-PROVIDER-926')), [], 'no unhandled rejection');
      assert.deepEqual(s.page.errors.map((e) => String(e?.message || e)).filter((m) => m.includes('RAW-PROVIDER-926')), [], 'no error thrown');
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });
}

test('#926 a rename made while a run with no account id shows is seen when the first run shows again', { timeout: 60000 }, async () => {
  const OFF_ID = '20261201-110000-off92600';
  let accounts = ACCOUNTS;
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true, timeZone: TZ }),
      runEvents: async (id) => plain(id === OFF_ID ? OFF_RUN.map((e) => ({ ...e, run_id: OFF_ID })) : V2_RUN),
      listActiveRuns: async () => [],
      listRuns: async () => ({ runs: [] }),
      listAccounts: async () => plain(listed(accounts)),
    },
  });
  const show = async (id) => {
    page.sandbox.__runId = id;
    page.run('openPastRun(__runId)');
    await settle(40);
    assert.equal(page.run('state.runId'), id, `the Run screen shows ${id}`);
  };
  const claudeLine = () => {
    const lines = Array.from(page.$('#run-overview')?.querySelectorAll('[data-testid="run-overview-account"]') || []);
    const found = lines.find((l) => /claude/i.test(flat(l)));
    assert.ok(found, `an accounts line for claude (lines: ${lines.map(flat).join(' | ') || 'none'})`);
    return flat(found);
  };
  await show(RUN_ID);
  assert.match(claudeLine(), /\bHome\b/);
  await show(OFF_ID);
  accounts = ACCOUNTS.map((a) => (a.id === 'acc-home' ? { ...a, name: 'Casa' } : a));
  for (const fn of page.handlers.onAccountsChanged || []) fn({});
  await settle(40);
  await show(RUN_ID);
  const line = claudeLine();
  assert.match(line, /\bCasa\b/, 'the current name, back on the first run');
  assert.doesNotMatch(line, /\bHome\b/);
});

// The Sessions dialog (Activity › Sessions): the badge of a session card and the one of the session's detail
async function sessionTitles(s, id) {
  await s.activity();
  const button = s.page.$('[data-activity-sessions]');
  assert.ok(button, 'the Activity has a Sessions button');
  button.click();
  await settle(20);
  const card = () => Array.from(s.page.$('#sessions').querySelectorAll('[data-testid="run-session-card"]')).find((c) => c.getAttribute('data-id') === id) || null;
  assert.ok(card(), `a session card ${id}`);
  card().click();
  await settle(20);
  return {
    card: () => card()?.querySelector('[data-account]')?.getAttribute('title') || '',
    detail: () => {
      const head = s.page.$('#tab-detail')?.querySelector('.detail-head');
      const badge = Array.from(head?.querySelectorAll('[title]') || []).find((el) => /\bbadge\b/.test(el.getAttribute('class') || ''));
      return badge?.getAttribute('title') || '';
    },
  };
}

test('#926 session badges: the tooltips of the session card and of its detail name the account by its current name', { timeout: 60000 }, async () => {
  let accounts = ACCOUNTS;
  const s = await openRun(V2_RUN, { list: () => listed(accounts) });
  const titles = await sessionTitles(s, 's2');
  assert.match(titles.card(), /\bHome\b/, `the card's tooltip: "${titles.card()}"`);
  assert.match(titles.detail(), /\bHome\b/, `the detail's tooltip: "${titles.detail()}"`);
  accounts = ACCOUNTS.map((a) => (a.id === 'acc-home' ? { ...a, name: 'Casa' } : a));
  await s.changed();
  assert.match(titles.detail(), /\bCasa\b/, `the detail's tooltip follows the rename: "${titles.detail()}"`);
  assert.doesNotMatch(titles.detail(), /\bHome\b/);
  const again = await sessionTitles(s, 's2');
  assert.match(again.card(), /\bCasa\b/, `the card's tooltip, current name: "${again.card()}"`);
  assert.doesNotMatch(again.card(), /\bHome\b/);
  noRaw(again.card() + again.detail(), [], 'the tooltips');
});

test('#926 session badges: a removed account keeps its recorded name in the tooltips, marked as removed', { timeout: 60000 }, async () => {
  const s = await openRun(V2_RUN, { list: () => listed(ACCOUNTS.filter((a) => a.id !== 'acc-home')) });
  const titles = await sessionTitles(s, 's2');
  for (const [where, title] of [['card', titles.card()], ['detail', titles.detail()]]) {
    assert.match(title, /\bHome\b/, `the ${where}'s tooltip keeps the recorded name: "${title}"`);
    says(title, 'run.account_removed', `the ${where}'s tooltip`);
  }
});

// ---- few reads ------------------------------------------------------------------------------------------------

test('#926 the accounts are read once when the run shows, once more per accounts:changed, never on run events or the clock', { timeout: 60000 }, async () => {
  const s = await openRun(LIVE_START, { past: false });
  assert.equal(s.reads(), 1, 'one read when the run shows');
  await s.fire(
    ev(5, 'session.stream', { session_id: 's1', step_id: 'develop', turn: 1, item: { kind: 'text', text: 'working' } }),
    received(6, 's1'),
    switched(7),
    opened(8, 's2', { account: 'Home', accountId: 'acc-home', choice: 'reserve' }),
  );
  for (let i = 0; i < 3; i++) s.page.run('renderTicking()');
  await s.activity();
  await s.tab(/^overview$/i);
  await settle(20);
  assert.equal(s.reads(), 1, 'run events, tabs and ticks read nothing');
  await s.changed();
  assert.equal(s.reads(), 2, 'one more read after accounts:changed');
  for (let i = 0; i < 3; i++) s.page.run('renderTicking()');
  await settle(20);
  assert.equal(s.reads(), 2);
});
