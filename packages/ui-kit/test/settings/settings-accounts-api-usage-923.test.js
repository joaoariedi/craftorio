// #923 acceptance (written before the code): an API account's row of Settings › Agents and accounts expands on its balance,
// its caps and today's use by model, and a prepaid one has Update balance. Seam: the whole page in a small real DOM
// (agent-chat-page-harness.js), used as a person does, on a fake engine that keeps the accounts, refuses an old revision and
// tells every saved change (accounts:changed), as the real one does.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - the expander and the details of #922: accounts-v2-usage-toggle and accounts-v2-usage. Inside the details of an API account
//   accounts-v2-usage-balance (the balance, its source and "Minimum to keep"), one accounts-v2-usage-period per cap, with
//   data-period day, week or month, accounts-v2-usage-total (today's tokens and dollars) and one accounts-v2-usage-model per
//   model. A bar is .acv2-bar, and data-full paints it as a limit that was reached.
// - Update balance is a button of the details, found by its name; it opens a role="dialog" with the focus in its one input,
//   "Save" and "Cancel". An invalid amount has aria-invalid="true" and its reason in the elements of aria-describedby; a
//   refusal is said in the dialog, in the page's own words.
// - Texts are matched by their key words. Only `complete: false` adds "at least" or "at most": a list without it has neither.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const CONTRACT = require('@craftorio/contract/contract.json');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

// ---- What the engine answers ----------------------------------------------------------------------------------

const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const model = (name, usd, tokens, share, more = {}) => ({ model: name, usd, tokens, share, complete: true, estimated: false, ...more });
const day = (usd, tokens, models, more = {}) => ({ usd, tokens: { input: tokens, output: 0, cache: 0, total: tokens }, complete: true, estimated: false, models, tokensComplete: true, ...more });
const NO_USE = day(0, 0, []);
const TODAY = day(4.2, 1200000, [model(OPUS, 3.15, 900000, 0.75), model(SONNET, 1.05, 300000, 0.25)]);

// when each period starts again, at midnight in São Paulo: Jan 11, Jan 14 and Feb 1
const RESETS = { day: '2030-01-11T03:00:00.000Z', week: '2030-01-14T03:00:00.000Z', month: '2030-02-01T03:00:00.000Z' };
const period = (name, usd, capUsd, more = {}) => ({ period: name, usd, capUsd, leftUsd: Math.max(0, capUsd - usd), resetsAt: RESETS[name], source: 'official', complete: true, ...more });
const UNKNOWN_SPENDING = { usd: null, leftUsd: null, source: 'unknown', complete: false };
const DAY = period('day', 32.7, 90);
const WEEK = period('week', 210, 400);
const MONTH = period('month', 485, 500);

const NO_BALANCE = { usd: null, minUsd: null, source: 'unknown', complete: true };
const UNREAD = { usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false, models: null, complete: true, outdated: false };
const account = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'api', dir: null, state: 'connected', available: true, reasons: [], limits: {}, balance: NO_BALANCE, periods: [], today: NO_USE, ...fields,
});
const subscription = (id) => account(id, { type: 'subscription', balance: undefined, periods: undefined, windows: { 'five-hour': UNREAD, weekly: UNREAD } });
const balanceOf = (usd, more = {}) => ({ balance: { usd, minUsd: 5, source: 'estimate', complete: true, ...more } });
const held = (state, ...reasons) => ({ state, available: false, reasons });
const prepaid = (fields = {}) => account('key', { ...balanceOf(42), today: TODAY, ...fields });
const postpaid = (fields = {}) => account('key', { periods: [DAY, WEEK, MONTH], today: TODAY, ...fields });
const PROTECTED = { ...balanceOf(2), ...held('protected-balance', 'min-balance') };
const UNKNOWN_BALANCE = { ...balanceOf(null, { source: 'unknown' }), ...held('connected', 'unknown-balance') };

// the service's own words, which the page never shows for a refusal it knows
const RAW = 'Raw words of the service.';

// ---- The page ---------------------------------------------------------------------------------------------------

// the text with a space between two elements, which a person sees apart
const wordsOf = (el) => (el.childNodes.length ? Array.from(el.childNodes).map(wordsOf).join(' ') : el.textContent || '').replace(/\s+/g, ' ').trim();
const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');
const plain = (value) => JSON.parse(JSON.stringify(value));
const UPDATE = /^update balance/i;
const SAVE = /^sav(e|ing)\b/i;
const CANCEL = /^cancel\b/i;

async function open(accounts, { exclusive = null, lang = 'en', on = true } = {}) {
  let page;
  const emit = (name, payload) => { for (const fn of page.handlers[name] || []) fn(payload); };
  const engine = {
    accounts: accounts.map((a, position) => ({ ...a, position })),
    revision: 1,
    answer: null, // replaces what a new balance does: an answer, or a function
    set: (id, fields) => { engine.accounts = engine.accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)); },
    drop: (id) => { engine.accounts = engine.accounts.filter((a) => a.id !== id); },
    // a change saved by another window
    async elsewhere(change) {
      change();
      emit('onAccountsChanged', {});
      await settle(30);
    },
  };
  const saved = { setupDone: true, accountsV2: on, timeZone: 'America/Sao_Paulo' };
  page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => plain({
        ok: true, revision: engine.revision, exclusiveUse: exclusive && { accountId: exclusive }, waiting: [], connectionTypes: [], recordedSince: '2029-12-01T10:00:00.000Z', accounts: engine.accounts,
      }),
      nextRunAccount: async () => ({ ok: true, next: null }),
      approveAccountCall: async (revision, id, model, confirmed) => {
        if (!confirmed) return { ok: false };
        engine.set(id, { unpricedModels: [], approvedModels: [model] });
        return { ok: true, revision };
      },
      updateAccountBalance: async (revision, id, usd) => {
        const answer = typeof engine.answer === 'function' ? await engine.answer() : engine.answer;
        if (answer) return plain(answer);
        if (revision !== engine.revision) return { ok: false, reason: 'stale-revision', message: RAW };
        const { balance: { minUsd }, state } = engine.accounts.find((a) => a.id === id);
        const free = usd > minUsd ? { state: 'connected', available: true, reasons: [] } : held('protected-balance', 'min-balance');
        engine.set(id, { balance: { usd, minUsd, source: 'official', complete: true }, ...(state === 'paused' ? {} : free) });
        emit('onAccountsChanged', {});
        return { ok: true, revision: engine.revision }; // config.json's, which a balance does not change
      },
    },
  });
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const doc = page.document;
  const must = (el, what) => { assert.equal(isShown(el), true, `${what} is shown`); return el; };
  const nameOf = (el) => el.getAttribute('aria-label')
    || (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => textOf(doc.getElementById(id))).join(' ') || textOf(el);
  const buttonIn = (root, name) => Array.from(root.querySelectorAll('button')).filter(isShown).find((b) => name.test(nameOf(b)));
  const rows = () => Array.from(doc.querySelectorAll('[data-testid="accounts-v2-row"]')).filter(isShown);
  const barsOf = (el) => Array.from(el.querySelectorAll('.acv2-bar'));
  const s = {
    engine, page, nameOf,
    ids: () => rows().map((el) => el.dataset.accountId),
    row: (id = 'key') => must(rows().find((el) => el.dataset.accountId === id), `the row of ${id}`),
    line: (id = 'key') => wordsOf(s.row(id)), // the row, its details included when it is open
    toggle: (id = 'key') => must(s.row(id).querySelector('[data-testid="accounts-v2-usage-toggle"]'), `the expander of ${id}`),
    async click(el) { el.click(); await settle(30); },
    expand: (id = 'key') => s.click(s.toggle(id)),
    opened: () => s.ids().filter((id) => s.row(id).querySelector('[data-testid="accounts-v2-usage-toggle"]')?.getAttribute('aria-expanded') === 'true'),
    details(id = 'key') {
      const el = must(doc.getElementById(s.toggle(id).getAttribute('aria-controls')), `the details of ${id}`);
      assert.equal(el.dataset.testid, 'accounts-v2-usage');
      return el;
    },
    text: (id = 'key') => wordsOf(s.details(id)),
    part: (what) => must(s.details().querySelector(`[data-testid="accounts-v2-usage-${what}"]`), `accounts-v2-usage-${what}`),
    said: (what) => wordsOf(s.part(what)),
    periods: () => Array.from(s.details().querySelectorAll('[data-testid="accounts-v2-usage-period"]')),
    period: (name) => must(s.periods().find((el) => el.dataset.period === name), `the period ${name}`),
    models: () => Array.from(s.details().querySelectorAll('[data-testid="accounts-v2-usage-model"]')),
    bars: (el) => barsOf(el).length,
    isFull: (el) => barsOf(el).map((bar) => bar.hasAttribute('data-full')),
    count: () => textOf(must(doc.querySelector('[data-testid="accounts-v2-count"]'), 'the count')),
    state: () => textOf(s.row().querySelector('[data-testid="accounts-v2-state"]')),
    update: () => buttonIn(s.details(), UPDATE) ?? null,
    onUpdate: () => !!s.update() && doc.activeElement === s.update(),
    async openBalance() {
      const button = must(s.update(), 'the button Update balance');
      button.focus();
      await s.click(button);
      const field = must(doc.activeElement, 'the amount field');
      assert.equal(field.localName, 'input', 'the focus is in the amount field');
      const dialog = must(field.closest('[role="dialog"]'), 'the dialog');
      const d = {
        dialog, field,
        isOpen: () => isShown(dialog),
        // a dialog drawn again has a new field
        now: () => dialog.querySelector('input'),
        type: (text) => page.dom.type(d.now(), text),
        press: (name) => s.click(must(buttonIn(dialog, name), `the button ${name}`)),
        text: () => wordsOf(dialog),
        why: () => (d.now().getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((id) => doc.getElementById(id)).filter(isShown).map(textOf).join(' '),
      };
      return d;
    },
    async save(amount) { const d = await s.openBalance(); d.type(amount); await d.press(SAVE); return d; },
    // the requests of a new balance, each argument under the name the contract gives it
    sent() {
      const { params } = CONTRACT.entries.find((c) => c.method === 'updateAccountBalance');
      return page.callsTo('updateAccountBalance').map((args) => plain(Object.fromEntries(args.map((value, i) => [params[i] ?? `extra-${i}`, value]))));
    },
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  return s;
}

// The page with the account "key" expanded
async function expanded(key, { others = [], ...options } = {}) {
  const s = await open([key, ...others], options);
  await s.expand();
  return s;
}

// ---- The expander ---------------------------------------------------------------------------------------------------

test('#923 every API account expands, also paused, expired, with no limits or with no use', async () => {
  const s = await open([
    account('paused', { periods: [DAY], ...held('paused', 'paused') }),
    account('expired', { periods: [DAY], ...held('session-expired', 'sign-in-again') }),
    account('unlimited', held('connected', 'no-limits')),
    account('unused', { periods: [period('day', 0, 90)] }),
  ]);
  for (const id of s.ids()) await s.expand(id);
  assert.deepEqual(s.opened(), ['paused', 'expired', 'unlimited', 'unused']);
  for (const id of s.ids()) assert.notEqual(s.text(id), '');
});

test('#923 API accounts and subscriptions can be open together, and no row moves', async () => {
  const s = await open([subscription('one'), prepaid(), account('two')]);
  for (const id of ['key', 'one', 'two']) await s.expand(id);
  assert.deepEqual([s.ids(), s.opened()], [['one', 'key', 'two'], ['one', 'key', 'two']]);
  await s.expand('key');
  assert.deepEqual(s.opened(), ['one', 'two']);
});

test('#923 a list read again keeps the row open and the focus on its expander, with the new figures', async () => {
  const s = await expanded(postpaid());
  s.toggle().focus();
  await s.engine.elsewhere(() => s.engine.set('key', { periods: [period('day', 33.5, 90)] }));
  assert.deepEqual([s.opened(), s.page.document.activeElement === s.toggle()], [['key'], true]);
  assert.match(wordsOf(s.period('day')), /\$33\.50/);
});

// ---- The periods ------------------------------------------------------------------------------------------------------

test('#923 the caps that are set appear in the order day, week and month, each with its amounts, its bar and its source', async () => {
  const s = await expanded(postpaid());
  assert.deepEqual(s.periods().map((el) => el.dataset.period), ['day', 'week', 'month']);
  for (const [name, spent, cap, left] of [['day', '$32.70', '$90.00', '$57.30'], ['week', '$210.00', '$400.00', '$190.00'], ['month', '$485.00', '$500.00', '$15.00']]) {
    const text = wordsOf(s.period(name));
    for (const amount of [spent, cap, left]) assert.equal(text.includes(amount), true, `${name}: ${amount} in ${text}`);
    assert.match(text, /official/i);
    assert.deepEqual(s.isFull(s.period(name)), [false]);
  }
});

test('#923 a cap that is not set has no period', async () => {
  const s = await expanded(postpaid({ periods: [WEEK] }));
  assert.deepEqual(s.periods().map((el) => el.dataset.period), ['week']);
});

test('#923 each period says when it starts again, in the workspace\'s time zone, whose name is shown', async () => {
  const s = await expanded(postpaid());
  for (const [name, date] of /** @type {[string, RegExp][]} */ ([['day', /\b11\b/], ['week', /\b14\b/], ['month', /\b0?1\b/]])) {
    assert.match(wordsOf(s.period(name)), date);
    assert.match(wordsOf(s.period(name)), /00:00|midnight/i);
  }
  assert.match(s.text(), /America\/Sao_Paulo/);
});

test('#923 only the cap that was reached has the warning bar, and nothing is left of it', async () => {
  const s = await expanded(postpaid({ periods: [period('day', 90, 90), WEEK], ...held('cap-reached', 'daily-cap') }));
  assert.deepEqual([s.isFull(s.period('day')), s.isFull(s.period('week'))], [[true], [false]]);
  assert.match(wordsOf(s.period('day')), /\$0\.00/);
});

test('#923 dollars calculated from tokens say estimate in the period', async () => {
  const s = await expanded(postpaid({ provider: 'codex', periods: [period('day', 12, 90, { source: 'estimate' })] }));
  assert.match(wordsOf(s.period('day')), /estimate/i);
  assert.doesNotMatch(wordsOf(s.period('day')), /official|at least|at most/i);
});

test('#923 incomplete spending says at least for what was spent and at most for what is left', async () => {
  const s = await expanded(postpaid({ periods: [period('day', 12, 90, { source: 'estimate', complete: false })] }));
  assert.match(wordsOf(s.period('day')), /at least\W*\$12\.00/i);
  assert.match(wordsOf(s.period('day')), /at most\W*\$78\.00/i);
});

test('#923 spending that is not known is said in words beside its cap, with no bar', async () => {
  const s = await expanded(postpaid({ periods: [period('day', 0, 90, UNKNOWN_SPENDING)] }));
  const text = wordsOf(s.period('day'));
  assert.match(text, /unknown|not known/i);
  assert.equal(text.includes('$90.00'), true, text);
  assert.doesNotMatch(text, /\$0\.00|\d\s?%/);
  assert.equal(s.bars(s.period('day')), 0);
});

// ---- The balance ------------------------------------------------------------------------------------------------------------

test('#923 a prepaid account shows its balance, as an estimate, and the minimum to keep', async () => {
  const s = await expanded(prepaid());
  for (const word of [/\$42\.00/, /estimate/i, /minimum to keep/i, /\$5\.00/]) assert.match(s.said('balance'), word);
  assert.equal(s.periods().length, 0);
});

test('#923 a balance the engine still calls official reads estimate, in the closed row and in the details', async () => {
  const s = await open([prepaid(balanceOf(42, { source: 'official' }))]);
  assert.match(s.line(), /\$42\.00.*estimate/i);
  assert.doesNotMatch(s.line(), /official/i);
  await s.expand();
  assert.match(s.said('balance'), /estimate/i);
  assert.doesNotMatch(s.said('balance'), /official/i);
});

test('#923 a balance lowered by incomplete spending says at most, in the closed row and in the details', async () => {
  const s = await open([prepaid(balanceOf(42, { complete: false }))]);
  assert.match(s.line(), /at most\W*\$42\.00/i);
  await s.expand();
  assert.match(s.said('balance'), /at most\W*\$42\.00/i);
});

test('#923 an unknown balance is said in words, with the minimum, and that no new call starts until one is given', async () => {
  const s = await expanded(prepaid(UNKNOWN_BALANCE));
  assert.match(s.said('balance'), /unknown|not known/i);
  assert.match(s.said('balance'), /\$5\.00/);
  assert.doesNotMatch(s.said('balance'), /\$0\.00/);
  assert.match(s.text(), /\bno (new )?calls?\b/i);
  assert.equal(!!s.update(), true, 'Update balance is offered');
});

test('#923 a known balance does not say that no new call starts', async () => {
  const s = await expanded(prepaid());
  assert.doesNotMatch(s.text(), /\bno (new )?calls?\b/i);
});

test('#923 an account with a minimum and caps shows the balance, then the periods, then today and its models', async () => {
  const s = await expanded(prepaid({ periods: [DAY, MONTH] }));
  const text = s.text();
  const at = [s.said('balance'), ...s.periods().map(wordsOf), s.said('total'), wordsOf(s.models()[0])].map((part) => text.indexOf(part));
  assert.deepEqual([at.length, at.includes(-1)], [5, false]);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test('#923 an account with no minimum and no cap says that no limits are set and that it cannot be used', async () => {
  const s = await expanded(account('key', held('connected', 'no-limits')));
  assert.match(s.text(), /\bno\b[^.]*\blimits?\b/i);
  assert.match(s.text(), /cannot be used|can't be used|not used/i);
  assert.equal(s.periods().length, 0);
});

// ---- The closed row -------------------------------------------------------------------------------------------------------------

test('#923 the closed row still shows the period with the fewest dollars left, with at least and at most when it is incomplete', async () => {
  const s = await open([postpaid({ periods: [DAY, period('month', 485, 500, { source: 'estimate', complete: false })] })]);
  assert.match(s.line(), /at least\W*\$485\.00/i);
  assert.match(s.line(), /at most\W*\$15\.00/i);
  assert.equal(s.line().includes('$90.00'), false, 'the other period is not shown');
});

test('#923 a list that does not say whether it is complete has neither at least nor at most', async () => {
  const bare = ({ complete: _, ...rest }) => rest;
  const s = await expanded(prepaid({ balance: bare(balanceOf(42).balance), periods: [bare(DAY)] }));
  assert.match(s.text(), /\$32\.70/);
  assert.doesNotMatch(s.line(), /at least|at most/i);
});

// ---- Today -----------------------------------------------------------------------------------------------------------------------

test('#923 today shows the total tokens and dollars, then each model in the order given with its share, tokens and dollars', async () => {
  const s = await expanded(postpaid());
  assert.match(s.said('total'), /1\.2M/);
  assert.match(s.said('total'), /\$4\.20/);
  const models = s.models();
  assert.equal(models.length, 2);
  for (const word of [OPUS, '75%', '900k', '$3.15']) assert.equal(wordsOf(models[0]).includes(word), true, word);
  for (const word of [SONNET, '25%', '300k', '$1.05']) assert.equal(wordsOf(models[1]).includes(word), true, word);
  assert.doesNotMatch(`${s.said('total')} ${models.map(wordsOf).join(' ')}`, /at least|estimate|unknown/i);
});

test('#923 the bar of a model is its share of the tokens, never painted as a limit that was reached', async () => {
  const s = await expanded(postpaid({ today: day(3.15, 900000, [model(OPUS, 3.15, 900000, 1)]) }));
  assert.deepEqual(s.isFull(s.models()[0]), [false]);
});

test('#923 a model\'s name is text, as recorded, and whole on hover', async () => {
  const name = '<img src=x>&"a-model-with-a-very-long-name-that-does-not-fit-in-the-row"';
  const s = await expanded(postpaid({ today: day(1, 10, [model(name, 1, 10, 1)]) }));
  const [line] = s.models();
  assert.equal(textOf(line).includes(name), true);
  assert.equal([line, ...Array.from(line.querySelectorAll('[title]'))].some((el) => el.getAttribute('title') === name), true, 'the whole name is in a title');
  assert.equal(s.details().querySelectorAll('img').length, 0);
});

test('#923 with no call today the details say so in words, never as zero', async () => {
  const s = await expanded(prepaid({ today: NO_USE }));
  assert.match(s.text(), /\bno (use|calls?|spending)\b|not used/i);
  assert.doesNotMatch(s.text(), /\$0\.00|\b0\s?%|\b0 tokens/);
  assert.equal(s.models().length, 0);
});

test('#923 the details say that the figures are what the factory recorded, not the provider\'s bill', async () => {
  const s = await expanded(postpaid());
  assert.match(s.text(), /factory|craftorio|\bapp\b/i);
  assert.match(s.text(), /\bnot\b[^.]*\b(bill|invoice|charges?)/i);
});

test('#923 dollars calculated from tokens say estimate in today\'s total and in the model\'s own line only', async () => {
  const s = await expanded(postpaid({ periods: [MONTH], today: day(4.2, 1200000, [model('gpt-5.5', 3.15, 900000, 0.75, { estimated: true }), model(SONNET, 1.05, 300000, 0.25)], { estimated: true }) }));
  assert.match(s.said('total'), /estimate/i);
  assert.deepEqual(s.models().map((el) => /estimate/i.test(wordsOf(el))), [true, false]);
});

test('#923 incomplete dollars say at least in today\'s total and in the model\'s line, and a complete model does not', async () => {
  const s = await expanded(postpaid({ today: day(4.2, 1200000, [model(OPUS, 3.15, 900000, 0.75, { complete: false }), model(SONNET, 1.05, 300000, 0.25)], { complete: false }) }));
  assert.match(s.said('total'), /at least\W*\$4\.20/i);
  assert.match(wordsOf(s.models()[0]), /at least\W*\$3\.15/i);
  assert.doesNotMatch(wordsOf(s.models()[1]), /at least/i);
});

test('#923 a day whose cost is not known at all says so in words, beside its tokens', async () => {
  const s = await expanded(prepaid({ today: day(0, 900000, [model(OPUS, 0, 900000, 1, { complete: false })], { complete: false }) }));
  assert.match(s.said('total'), /900k/);
  assert.match(s.said('total'), /unknown|not known/i);
  assert.match(wordsOf(s.models()[0]), /cost unknown|unknown cost/i);
  assert.doesNotMatch(s.text(), /\$0\.00/);
});

test('#923 a model that cost nothing, as the provider reported, is not of unknown cost', async () => {
  const s = await expanded(postpaid({ today: day(0, 900000, [model(OPUS, 0, 900000, 1)]) }));
  assert.match(wordsOf(s.models()[0]), /\$0\.00/);
  assert.doesNotMatch(wordsOf(s.models()[0]), /unknown/i);
});

test('#923 tokens that are not all known say at least, and the complete dollars do not', async () => {
  const s = await expanded(postpaid({ today: { ...TODAY, tokensComplete: false } }));
  assert.match(s.said('total'), /at least\W*1\.2M/i);
  assert.doesNotMatch(s.said('total'), /at least\W*\$/i);
});

test('#923 a day with a cost and no tokens reported says the tokens are unknown, never zero or an empty bar', async () => {
  const s = await expanded(prepaid({ today: day(2.5, 0, [model(OPUS, 2.5, 0, 0)], { tokensComplete: false }) }));
  assert.match(s.said('total'), /\$2\.50/);
  assert.match(s.said('total'), /unknown|not known/i);
  assert.match(wordsOf(s.models()[0]), /\$2\.50/);
  assert.doesNotMatch(s.text(), /\b0\s?%|\b0 tokens|\bno use\b/i);
  assert.equal(/width:\s*0/.test(s.details().outerHTML), false, 'no empty bar');
});

// ---- Update balance: where it is ------------------------------------------------------------------------------------------------

test('#923 a postpaid account has no Update balance', async () => {
  const s = await expanded(postpaid());
  assert.equal(s.update() === null, true);
});

for (const [what, fields, options] of /** @type {[string, any, any][]} */ ([
  ['during exclusive use', {}, { exclusive: 'key' }],
  ['while paused', held('paused', 'paused'), {}],
])) {
  test(`#923 the balance can be updated ${what}`, async () => {
    const s = await expanded(prepaid(fields), options);
    await s.save('60');
    assert.deepEqual(s.sent(), [{ revision: 1, accountId: 'key', usd: 60 }]);
    assert.match(s.said('balance'), /\$60\.00/);
  });
}

test('#923 the caps and the minimum have no field in the details, and nothing points to another tab', async () => {
  const s = await expanded(prepaid({ periods: [DAY, WEEK, MONTH] }));
  assert.equal(s.periods().length, 3);
  assert.equal(s.details().querySelectorAll('input, select, textarea, a').length, 0);
  assert.doesNotMatch(s.text(), /distribution/i);
});

// ---- Update balance: the dialog ---------------------------------------------------------------------------------------------------

test('#923 Update balance opens a dialog with one empty amount in US$ and the note that it is an estimate from then on', async () => {
  const s = await expanded(prepaid());
  const d = await s.openBalance();
  assert.deepEqual([d.field.value, d.dialog.querySelectorAll('input').length, d.field.getAttribute('aria-invalid') === 'true'], ['', 1, false]);
  assert.match(d.text(), /US\$|USD/);
  assert.match(d.text(), /estimate/i);
});

test('#923 Save sends the amount once, closes the dialog, shows it as an estimate and gives the focus back to the button', async () => {
  const s = await expanded(prepaid());
  const d = await s.save('60.5');
  assert.deepEqual([s.sent(), d.isOpen(), s.onUpdate()], [[{ revision: 1, accountId: 'key', usd: 60.5 }], false, true]);
  assert.match(s.said('balance'), /\$60\.50/);
  assert.match(s.said('balance'), /estimate/i);
});

test('#923 a second Save while the first is being sent sends nothing more', async () => {
  const s = await expanded(prepaid());
  const pending = deferred();
  s.engine.answer = () => pending.promise;
  const d = await s.save('60');
  await d.press(SAVE);
  assert.deepEqual([s.sent().length, d.isOpen()], [1, true]);
  pending.resolve(null);
  await settle(30);
  assert.deepEqual([s.sent().length, d.isOpen()], [1, false]);
});

for (const [what, leave] of /** @type {[string, (s: any, d: any) => Promise<any>][]} */ ([
  ['Cancel', (_s, d) => d.press(CANCEL)],
  ['Escape', async (s, d) => { s.page.dom.keydown(d.now(), 'Escape'); await settle(30); }],
])) {
  test(`#923 ${what} closes the dialog, sends nothing and gives the focus back to the button`, async () => {
    const s = await expanded(prepaid());
    const d = await s.openBalance();
    d.type('60');
    await leave(s, d);
    assert.deepEqual([d.isOpen(), s.sent().length, s.onUpdate()], [false, 0, true]);
  });
}

test('#923 a larger balance makes an account at its minimum available, and the count follows', async () => {
  const s = await expanded(prepaid(PROTECTED), { others: [account('two')] });
  assert.deepEqual([s.state(), s.count()], ['Protected balance', '1 of 2 available']);
  await s.save('60');
  assert.deepEqual([s.state(), s.count()], ['Connected', '2 of 2 available']);
});

test('#923 a balance equal to the minimum keeps the account at Protected balance', async () => {
  const s = await expanded(prepaid(PROTECTED));
  const d = await s.save('5');
  assert.deepEqual([d.isOpen(), s.state(), s.count()], [false, 'Protected balance', '0 of 1 available']);
});

// ---- Update balance: the amount -----------------------------------------------------------------------------------------------------

for (const [what, amount] of [
  ['an empty amount', ''], ['a negative amount', '-5'], ['a text', 'ten'], ['more than two decimals', '10.555'], ['a comma for the thousands', '1,200'],
]) {
  test(`#923 ${what} is refused beside the field, which keeps its text and gets the focus, and nothing is sent`, async () => {
    const s = await expanded(prepaid());
    const d = await s.save(amount);
    assert.deepEqual([d.isOpen(), d.now().value, d.now().getAttribute('aria-invalid'), s.page.document.activeElement === d.now(), s.sent().length], [true, amount, 'true', true, 0]);
    assert.match(d.why(), /amount/i);
  });
}

for (const [amount, usd] of /** @type {[string, number][]} */ ([['0', 0], ['12,50', 12.5], [' 12.5 ', 12.5]])) {
  test(`#923 the amount "${amount}" is accepted as ${usd}`, async () => {
    const s = await expanded(prepaid());
    const d = await s.save(amount);
    assert.deepEqual([s.sent().map((a) => a.usd), d.isOpen()], [[usd], false]);
  });
}

// ---- Update balance: a refusal, a failure and a list read again ------------------------------------------------------------------------

test('#923 a failure keeps the dialog open with the amount and its reason, and it can be sent again', async () => {
  const s = await expanded(prepaid());
  s.engine.answer = () => { throw new Error('accounts/state.json is damaged'); };
  const d = await s.save('60');
  assert.deepEqual([d.isOpen(), d.now().value], [true, '60']);
  assert.match(d.text(), /accounts\/state\.json is damaged/);
  s.engine.answer = null;
  await d.press(SAVE);
  assert.deepEqual([s.sent().length, d.isOpen()], [2, false]);
});

test('#923 a stale revision reads the list again, says so in the dialog and sends nothing by itself', async () => {
  const s = await expanded(prepaid(), { others: [account('two')] });
  s.engine.revision = 7; // changed in another window, whose event has not arrived
  s.engine.set('two', { name: 'Renamed elsewhere' });
  const d = await s.save('60');
  assert.deepEqual([s.sent().length, d.isOpen(), d.now().value, s.line('two').includes('Renamed elsewhere')], [1, true, '60', true]);
  assert.match(d.text(), /changed/i);
  assert.equal(d.text().includes(RAW), false, 'in the page\'s own words');
  await d.press(SAVE);
  assert.deepEqual([s.sent().map((a) => a.revision), d.isOpen()], [[1, 7], false]);
});

test('#923 the dialog closes when its account leaves the list, and only then', async () => {
  const s = await expanded(prepaid(), { others: [account('two'), account('three')] });
  const d = await s.openBalance();
  await s.engine.elsewhere(() => s.engine.drop('three'));
  assert.equal(d.isOpen(), true, 'another account was removed');
  await s.engine.elsewhere(() => s.engine.drop('key'));
  assert.deepEqual([d.isOpen(), s.ids(), s.sent().length], [false, ['two'], 0]);
});

test('#923 a list read again keeps the typed amount and the focus', async () => {
  const s = await expanded(prepaid());
  const d = await s.openBalance();
  d.type('60');
  await s.engine.elsewhere(() => s.engine.set('key', balanceOf(41)));
  assert.match(s.said('balance'), /\$41\.00/);
  assert.deepEqual([d.isOpen(), d.now().value, s.page.document.activeElement === d.now()], [true, '60', true]);
});

test('#923 another interface language keeps the typed amount, with the dialog translated', async () => {
  const s = await expanded(prepaid());
  const d = await s.openBalance();
  d.type('60');
  s.page.run("I18n.setLanguage('pt-BR'); SettingsAccountsV2.apply();");
  await settle(30);
  assert.deepEqual([d.isOpen(), d.now().value], [true, '60']);
  assert.match(d.text(), /saldo/i);
  assert.doesNotMatch(d.text(), /balance/i);
});

// ---- What stays the same ------------------------------------------------------------------------------------------------------------------

test('#923 guard: with the flag off nothing is drawn and no account is read', async () => {
  const s = await open([prepaid()], { on: false });
  assert.deepEqual([s.ids(), s.page.document.querySelectorAll('[data-testid^="accounts-v2-usage"]').length, s.page.callsTo('listAccounts').length], [[], 0, 0]);
});

// ---- Brazilian Portuguese --------------------------------------------------------------------------------------------------------------------

const ENGLISH = /settings\.accounts|\b(amount|at least|at most|balance|bill|calls?|cancel|cap|changed|close|cost|daily|enter|estimate|factory|known|left|limits?|midnight|minimum|monthly|official|provider|recorded|resets?|save|spent|starts?|the|today|unknown|update|week(ly)?)\b/i;

test('#923 in Brazilian Portuguese every state of the details is translated', async () => {
  const mixed = day(4.2, 1200000, [model(OPUS, 3.15, 900000, 0.75, { complete: false, estimated: true }), model(SONNET, 0, 300000, 0.25, { complete: false })], { complete: false, estimated: true, tokensComplete: false });
  const accounts = [
    prepaid({ ...balanceOf(42, { complete: false }), periods: [period('day', 12, 90, { source: 'estimate', complete: false }), WEEK, period('month', 0, 500, UNKNOWN_SPENDING)], today: mixed }),
    account('unread', UNKNOWN_BALANCE),
    account('unlimited', held('connected', 'no-limits')),
    account('tokenless', { periods: [period('day', 90, 90)], today: day(2.5, 0, [model(OPUS, 2.5, 0, 0)], { tokensComplete: false }), ...held('cap-reached', 'daily-cap') }),
  ].map((a) => ({ ...a, name: 'Equipe' }));
  const s = await open(accounts, { lang: 'pt-BR' });
  const texts = s.ids().map((id) => s.line(id));
  for (const id of s.ids()) {
    await s.expand(id);
    texts.push(s.nameOf(s.toggle(id)), s.text(id));
  }
  assert.match(s.text(), /pelo menos\W*US\$\s?12,00/i);
  assert.match(s.text(), /estimativa/i);
  for (const text of texts) {
    assert.notEqual(text, '');
    assert.doesNotMatch(text, ENGLISH);
  }
});

test('#923 in Brazilian Portuguese the dialog, an invalid amount and a refusal are translated', async () => {
  const s = await expanded(prepaid({ name: 'Equipe' }), { lang: 'pt-BR' });
  const button = Array.from(s.details().querySelectorAll('button')).find((b) => /saldo/i.test(s.nameOf(b)));
  assert.equal(!!button, true, 'the button to update the balance');
  await s.click(button);
  const field = s.page.document.activeElement;
  const dialog = field.closest('[role="dialog"]');
  const save = async () => { await s.click(Array.from(dialog.querySelectorAll('button')).find((b) => /^salvar/i.test(s.nameOf(b)))); return wordsOf(dialog); };
  s.page.dom.type(field, '-5');
  const texts = [await save()];
  s.page.dom.type(dialog.querySelector('input'), '60');
  s.engine.answer = { ok: false, reason: 'stale-revision', message: RAW };
  texts.push(await save());
  assert.equal(s.sent().length, 1);
  for (const text of texts) assert.doesNotMatch(text, ENGLISH);
});

test('a prepaid account missing its balance offers the amount dialog directly on its collapsed row', async () => {
  const s = await open([prepaid(UNKNOWN_BALANCE)]);
  assert.deepEqual(s.opened(), []);
  const action = s.row().querySelector('[data-testid=accounts-v2-balance-update]');
  assert.ok(action);
  await s.click(action);
  assert.equal(s.row().ownerDocument.activeElement.dataset.testid, 'accounts-v2-balance-amount');
  assert.deepEqual(s.opened(), []);
});

test('Claude prepaid zero displays insufficient credits and a billing link', async () => {
  const s = await open([prepaid({ ...PROTECTED, ...balanceOf(0) })]);
  assert.match(s.row().querySelector('a[href="https://platform.claude.com/spending/billing"]').textContent, /Insufficient credits/);
  assert.ok(s.row().querySelector('a[href="https://platform.claude.com/spending/billing"]'));
});

test('prepaid consumption uses the last entered amount, independent of the switching threshold', async () => {
  for (const [usd, percent] of [[200, 0], [150, 25], [0, 100]]) {
    const s = await open([prepaid(balanceOf(usd, { initialUsd: 200, minUsd: 1 }))]);
    assert.doesNotMatch(s.line(), /of \$200\.00/);
    assert.match(s.row().querySelector('.acv2-prepaid .acv2-figure-head').textContent, new RegExp(percent + '%'));
    assert.match(s.row().querySelector('.acv2-threshold').textContent, /\$1\.00/);
    assert.match(s.line(), new RegExp(percent + '%'));
    assert.equal(s.row().querySelector('.acv2-bar i').getAttribute('style'), 'width:' + percent + '%');
  }
});

test('API lists models without prices separately from its connection status and balance', async () => {
  const s = await open([prepaid({ unpricedModels: ['claude-opus-5-5'] }), subscription('one')]);
  const notice = s.row().querySelector('[data-testid="accounts-v2-unpriced"]');
  assert.equal(notice.open, false);
  // mini-dom dispatches clicks without the native summary default action.
  assert.equal(notice.tagName.toLowerCase(), 'details');
  assert.match(wordsOf(notice.querySelector('summary')), /Models without prices \(1\)/);
  assert.match(wordsOf(notice), /claude-opus-5-5/);
  assert.equal(s.row('one').querySelector('[data-testid="accounts-v2-unpriced"]'), null);
  const request = () => s.click(s.row().querySelector('[data-testid="accounts-v2-approve-call"]'));
  await request();
  await s.click(s.page.$('#btn-confirm-no'));
  assert.equal(s.page.callsTo('approveAccountCall').length, 0);
  await request();
  await s.click(s.page.$('#btn-confirm-yes'));
  assert.deepEqual(plain(s.page.callsTo('approveAccountCall')), [[s.engine.revision, 'key', 'claude-opus-5-5', true]]);
  assert.match(s.line(), /One call approved/);
});
