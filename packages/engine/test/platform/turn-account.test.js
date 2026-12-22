// #896: the account of a turn outside a run (engine/turn-account.js): the first enabled one that is not out, in
// Settings' order; a usage limit moves the turn to the next one and is shared with the runs through
// <workspace>/accounts-out.json; nothing enabled or everything out refuses the turn.
// Seam: runOnAccount with a fake turn in place of the CLI. Each caller of providers.runTurn with a fake CLI:
// test/service/turn-account-callers.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { followAccounts, runOnAccount, turnAccountName } = require('../../engine/turn-account');
const runAccounts = require('../../engine/run/accounts');

const CLAUDE = 'claude-code';
const HOUR = 3600e3;
const acc = (name, enabled = true) => ({ name, dir: `/accounts/${name}`, enabled });
const limitUntil = (at) => `Claude returned an error: success Claude AI usage limit reached|${at / 1000}`;
const LIMIT = 'Claude returned an error: success 5-hour limit reached'; // no reset time
const inOneHour = () => Math.ceil(Date.now() / 1000) * 1000 + HOUR;

// the accounts followed, as Settings hold them (`settings.accounts` may change between turns), and the turns
// the fake CLI got; `limits`: { <account>: the message it fails with }
function setUp(t, accounts, limits = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-account-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settings = { accounts, accountCooldownMs: 2 * HOUR, accountsOutFile: path.join(dir, 'accounts-out.json') };
  t.after(followAccounts(() => settings));
  const turns = [];
  const turn = (opts = {}, type = CLAUDE) => runOnAccount({ provider: { type }, prompt: 'the question', ...opts }, async (o) => {
    turns.push(o);
    const name = path.posix.basename(Object.values(o.accountEnv || {})[0] || '');
    if (limits[name]) throw Object.assign(new Error(limits[name]), { partial: { costUsd: 0.1 } });
    return { text: 'done', providerSessionId: 's-new' };
  });
  const out = () => JSON.parse(fs.readFileSync(settings.accountsOutFile, 'utf8'));
  return { settings, limits, turn, turns, out, envs: () => turns.map((o) => o.accountEnv) };
}

test('#896 the first enabled account in Settings\' order, through the CLI\'s own variable', async (t) => {
  const s = setUp(t, { claude: [acc('b', false), acc('a'), acc('c')], codex: [acc('x')] });
  const res = await s.turn();
  await s.turn({}, 'codex-cli');
  assert.deepEqual(s.envs(), [{ CLAUDE_CONFIG_DIR: '/accounts/a' }, { CODEX_HOME: '/accounts/x' }]);
  assert.deepEqual([res.text, res.account], ['done', 'a']);
});

test('#896 Settings are read at each turn: disabling and reordering reach the next one', async (t) => {
  const s = setUp(t, { claude: [acc('a'), acc('b')] });
  assert.equal(turnAccountName(CLAUDE), 'a');
  s.settings.accounts = { claude: [acc('a', false), acc('b')] };
  assert.equal(turnAccountName(CLAUDE), 'b');
  s.settings.accounts = { claude: [acc('c'), acc('b')] };
  assert.equal(turnAccountName(CLAUDE), 'c');
});

test('#896 accounts registered but none enabled: the turn is refused before the CLI starts, naming Settings', async (t) => {
  const s = setUp(t, { claude: [acc('a', false), acc('b', false)] });
  await assert.rejects(s.turn(), /Every Claude.* account is disabled in Settings/);
  assert.equal(s.turns.length, 0);
});

test('#896 nothing changes without a registered account, for a CLI with no folder variable or for a run\'s turn', async (t) => {
  const s = setUp(t, { codex: [acc('x', false)], grok: [acc('g', false)] });
  await s.turn();
  await s.turn({}, 'grok-cli');
  await s.turn({ accountEnv: {} }, 'codex-cli'); // a run chose: the CLI's own folder
  assert.deepEqual(s.envs(), [undefined, undefined, {}]);
  assert.equal(turnAccountName('mock'), null);
});

test('#896 a usage limit repeats the turn once on each account left and keeps them out until their reset or the cooldown', async (t) => {
  const reset = inOneHour();
  const s = setUp(t, { claude: [acc('a'), acc('b'), acc('off', false), acc('c')] }, { a: limitUntil(reset), b: LIMIT });
  const before = Date.now();
  assert.equal((await s.turn()).account, 'c');
  assert.deepEqual(s.envs().map((e) => e.CLAUDE_CONFIG_DIR), ['/accounts/a', '/accounts/b', '/accounts/c']);
  const out = s.out();
  assert.equal(Date.parse(out['claude|a']), reset);
  assert.ok(Date.parse(out['claude|b']) >= before + 2 * HOUR, 'no reset time: the configured cooldown');
  assert.equal(turnAccountName(CLAUDE), 'c', 'the next turn skips them');
});

test('#896 every enabled account out: the turn fails at once with the time the first one is back', async (t) => {
  const reset = inOneHour();
  const s = setUp(t, { claude: [acc('a'), acc('b'), acc('off', false)] }, { a: LIMIT, b: limitUntil(reset) });
  s.settings.timeLabel = (at) => `<${at}>`;
  const back = new RegExp(`at its usage limit: the first one back is "b", at <${reset}>`);
  await assert.rejects(s.turn(), (e) => back.test(e.message) && e.partial.costUsd === 0.1);
  assert.equal(s.turns.length, 2);
  await assert.rejects(s.turn(), back);
  assert.equal(s.turns.length, 2, 'the CLI is not started again');
});

test('#896 any other failure, or a stopped turn, stays on its account', async (t) => {
  const s = setUp(t, { claude: [acc('a'), acc('b')] }, { a: 'Timed out after 60s' });
  await assert.rejects(s.turn(), /Timed out/);
  s.limits.a = LIMIT;
  await assert.rejects(s.turn({ signal: AbortSignal.abort() }), /limit reached/);
  assert.deepEqual(s.envs().map((e) => e.CLAUDE_CONFIG_DIR), ['/accounts/a', '/accounts/a']);
  assert.equal(turnAccountName(CLAUDE), 'a');
});

test('#896 a session is resumed on its own account only; another one gets the opening prompt', async (t) => {
  const s = setUp(t, { claude: [acc('a'), acc('b')] });
  const resume = { providerSessionId: 's-1', freshPrompt: () => 'the opening and the question' };
  const given = () => [s.turns.at(-1).providerSessionId, s.turns.at(-1).prompt];
  assert.equal((await s.turn({ ...resume, sessionAccount: 'a' })).startedFresh, false);
  assert.deepEqual(given(), ['s-1', 'the question']);
  for (const sessionAccount of ['b', null]) {
    assert.equal((await s.turn({ ...resume, sessionAccount })).startedFresh, true);
    assert.deepEqual(given(), [null, 'the opening and the question']);
  }
  s.limits.a = LIMIT;
  assert.equal((await s.turn({ ...resume, sessionAccount: 'a' })).startedFresh, true);
  assert.deepEqual(given(), [null, 'the opening and the question']);
});

// a run's account rules (run/accounts.js) on the same workspace, without a run
function runOf(s, simulated = false) {
  const run = Object.assign({ machine: { simulated }, emitEvent() {} }, runAccounts.methods);
  run.setupAccounts(s.settings.accounts, s.settings.accountCooldownMs, s.settings.accountsOutFile);
  return run;
}

test('#896 an account a run marked out is skipped here, and the reverse; a simulation\'s limit is not', async (t) => {
  const s = setUp(t, { claude: [acc('a'), acc('b'), acc('c')] }, { b: LIMIT });
  const hit = (run) => run.nextAccount('dev', { provider: 'claude' }, { account: 'a' }, CLAUDE, new Error(LIMIT));
  hit(runOf(s, true));
  assert.equal(turnAccountName(CLAUDE), 'a');
  hit(runOf(s));
  assert.equal(turnAccountName(CLAUDE), 'b');
  await s.turn();
  assert.equal(runOf(s).firstAccount('claude').name, 'c');
  assert.deepEqual(Object.keys(s.out()).sort(), ['claude|a', 'claude|b', 'simulation:claude|a']);
});

test('#896 an accounts-out.json that cannot be written does not repeat the turn on the same account', async (t) => {
  const s = setUp(t, { claude: [acc('a'), acc('b')] }, { a: LIMIT });
  s.settings.accountsOutFile = path.join(s.settings.accountsOutFile, 'no-folder', 'accounts-out.json');
  t.mock.method(console, 'error', () => {});
  assert.equal((await s.turn()).account, 'b');
  assert.equal(s.turns.length, 2);
});
