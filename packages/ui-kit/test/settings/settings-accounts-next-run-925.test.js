// #925 acceptance (written before the code): the strategies and the next run's card of Settings › Agents and accounts ›
// Distribution (packages/ui-kit/views/settings/settings-accounts-distribution.js). Seam: the whole page in a small real DOM
// (agent-chat-page-harness.js), used as a person does, on a fake engine that keeps the distribution, follows the strategy
// flags and answers accounts:nextRun with what a test gives it.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - data-testid, all of them accounts-v2-dist-…:
//   strategy-alternating, strategy-smart   the radios beside strategy-priority (#924), in the same group, only with their flags on
//   next                                   the card, between the strategies and the threshold. Absent with nothing queued
//   next-run, next-account                 the run's title and the expected account; the title of each is the whole text
//   next-model, next-reason                the model and the reason in words
// - A forecast that could not be made uses the same card, with neither next-run nor next-account.
// - Texts are matched by their key words, names, figures and times; the translation keys are the developer's choice.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const CONTRACT = require('@craftorio/contract/contract.json');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

// ---- What the engine answers ----------------------------------------------------------------------------------

const FLAGS = { alternating: 'accountsAlternating', smart: 'accountsSmart' };
const BOTH = { accountsAlternating: true, accountsSmart: true };
const RAW = 'Raw words of the service.'; // never shown: the page says it in its own words
const refuse = (reason) => ({ ok: false, reason, message: RAW });

const used = (usedPercent, end) => ({ usedPercent, leftPercent: 100 - usedPercent, source: 'official', tokens: 1000, readAt: null, start: null, end, noLimit: false, models: null, complete: true, outdated: false });
const account = (id, name) => ({
  id, name, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {},
  today: { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false, models: [], tokensComplete: true },
  windows: { 'five-hour': used(38, '2030-01-10T17:20:00.000Z'), weekly: used(61, '2030-01-12T12:00:00.000Z') },
});
const PESSOAL = account('pessoal', 'Pessoal');
const TRABALHO = account('trabalho', 'Trabalho');
const EQUIPE = account('equipe', 'Equipe');
const ACCOUNTS = [PESSOAL, TRABALHO, EQUIPE];

const RUN = { title: 'Login no Windows', issue: null, projectId: 'demo', itemId: 'i1', parentRunId: null };
const MODEL = { provider: 'claude', model: 'claude-opus-5-5' };
const queued = (more, run = RUN) => ({ ok: true, next: { run, ...more } });
const pick = ({ id, name }, reason = 'below-threshold', more = {}, run = RUN) => queued({ ...MODEL, account: { id, name }, reason, ...more }, run);
const wait = (reason, nextAttempt) => queued({ ...MODEL, wait: { reason, nextAttempt } });
const unavailable = (reason) => queued({ unavailable: { reason, message: RAW } });
const NOTHING = { ok: true, next: null };

// the example of domains/accounts/smart.js, with a 90% limit
const SUBSCRIPTIONS = [
  { accountId: 'pessoal', window: 'weekly', pointsLeft: 52, hoursLeft: 3 + 1 / 6, perHour: 16.4 },
  { accountId: 'trabalho', window: 'weekly', pointsLeft: 20, hoursLeft: 0.25, perHour: 80 },
];

// ---- The page ---------------------------------------------------------------------------------------------------

const plain = (value) => JSON.parse(JSON.stringify(value));
const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');
// the text with a space between two elements, which a person sees apart
const wordsOf = (el) => (el.childNodes.length ? Array.from(el.childNodes).map(wordsOf).join(' ') : el.textContent || '').replace(/\s+/g, ' ').trim();

// Distribution open. next: what accounts:nextRun answers, changed as a test goes (a function is called);
// settings: the saved ones, the strategy flags among them; every: gets the delay of each interval the page sets
async function open({ accounts = ACCOUNTS, strategy = 'priority', next = NOTHING, settings = {}, lang = 'en', every = [], on = true } = {}) {
  let page;
  const emit = (name, value = {}) => { for (const fn of page.handlers[name] || []) fn(value); };
  const engine = { accounts, next, strategy, revision: 1, answer: /** @type {any} */ (null), settings: { setupDone: true, accountsV2: on, timeZone: 'America/Sao_Paulo', ...settings } };
  const isOffered = (name) => name === 'priority' || engine.settings[FLAGS[name]] === true;
  const list = () => ({
    ok: true, revision: engine.revision, exclusiveUse: null, waiting: [], connectionTypes: [], recordedSince: '2029-12-01T10:00:00.000Z',
    distribution: { strategy: engine.strategy, strategyInForce: isOffered(engine.strategy) ? engine.strategy : 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only', order: engine.accounts.map((a) => a.id) },
    accounts: engine.accounts.map((a, position) => ({ ...a, position })),
  });
  let hooked = false;
  page = await loadPage({
    api: {
      getSettings: async () => structuredClone(engine.settings),
      setSettings: async () => structuredClone(engine.settings),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => plain(list()),
      nextRunAccount: async () => plain(typeof engine.next === 'function' ? await engine.next() : engine.next),
      saveAccountDistribution: async (...args) => {
        if (engine.answer) return plain(engine.answer);
        const { params } = CONTRACT.entries.find((c) => c.method === 'saveAccountDistribution');
        const given = plain(Object.fromEntries(args.map((value, i) => [params[i], value])));
        if (given.revision !== engine.revision) return refuse('stale-revision');
        if (given.strategy && !isOffered(given.strategy)) return refuse('strategy-off');
        engine.strategy = given.strategy ?? engine.strategy;
        engine.revision += 1;
        emit('onAccountsChanged');
        return { ok: true, revision: engine.revision };
      },
    },
    afterScript: (_src, { run }) => {
      if (hooked) return;
      hooked = true;
      run('window.__every = []; window.setInterval = (fn, ms) => { window.__every.push(ms); return 0; };');
    },
  });
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const doc = page.document;
  const find = (id) => Array.from(doc.querySelectorAll(`[data-testid="accounts-v2-dist-${id}"]`)).find(isShown);
  const s = {
    engine, page,
    has: (id) => !!find(id),
    part(id) { const el = find(id); assert.equal(!!el, true, `accounts-v2-dist-${id} is shown`); return el; },
    said: (id) => wordsOf(s.part(id)),
    card: () => s.said('next'),
    panel: () => doc.getElementById(doc.querySelectorAll('[data-spage="agents"] [role="tablist"] [role="tab"]')[1].getAttribute('aria-controls')),
    radios: () => Array.from(s.part('strategy').querySelectorAll('input[type="radio"]')),
    options: () => s.radios().map((r) => [r.value, r.checked]),
    async choose(strategy) { s.part(`strategy-${strategy}`).click(); await settle(30); },
    // every row's Move up and Move down, and whether a row can be dragged
    order: () => ({
      off: ['up', 'down'].flatMap((way) => Array.from(doc.querySelectorAll(`[data-testid="accounts-v2-dist-${way}"]`)).map((el) => el.getAttribute('aria-disabled') === 'true')),
      dragged: Array.from(doc.querySelectorAll('[data-testid="accounts-v2-dist-row"]')).map((el) => el.getAttribute('draggable') === 'true'),
    }),
    async changed() { emit('onAccountsChanged'); await settle(30); },
    async answers(value) { engine.next = value; await s.changed(); },
    async set(patch) { Object.assign(engine.settings, patch); emit('onSettingsChanged', structuredClone(engine.settings)); await settle(30); },
    emit,
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  if (on) {
    doc.querySelectorAll('[data-spage="agents"] [role="tablist"] [role="tab"]')[1].click();
    await settle(20);
  }
  every.push(...page.sandbox.__every);
  return s;
}

// the accessible name of a radio: aria-labelledby, aria-label, else its label
function nameOf(radio) {
  const doc = radio.ownerDocument;
  const by = (radio.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
  if (by.length) return by.map((id) => textOf(doc.getElementById(id))).join(' ');
  return radio.getAttribute('aria-label') || wordsOf(radio.closest('label'));
}

// every text of an element that a person sees or hears
const heardIn = (el) => [wordsOf(el), ...[el, ...Array.from(el.querySelectorAll('*'))].flatMap((x) => [x.getAttribute('aria-label'), x.getAttribute('title')])].filter(Boolean);
// not "data" and "workflow", which are also Portuguese here
const ENGLISH = /settings\.accounts|\b(accounts?|again|and|another|because|could|decided|expected|first|forecast|has|hours|in progress|left|limits?|missing|next|not known|order|priority|quota|renews?|reserve|runs?|sooner|starts?|strategy|subscriptions?|the|until|usage|waits?|with)\b/i;

// ---- The strategies ------------------------------------------------------------------------------------------------

for (const [what, settings, offered] of /** @type {[string, any, string[]][]} */ ([
  ['Alternating', { accountsAlternating: true }, ['priority', 'alternating']],
  ['Smart', { accountsSmart: true }, ['priority', 'smart']],
  ['both', BOTH, ['priority', 'alternating', 'smart']],
])) {
  test(`#925 with the flag of ${what} on, only Priority and what is on are offered, each with a line on what it does`, async () => {
    const s = await open({ settings });
    assert.deepEqual(s.options(), offered.map((value) => [value, value === 'priority']));
    for (const radio of s.radios()) {
      const line = s.page.document.getElementById(radio.getAttribute('aria-describedby') || '');
      const said = `${wordsOf(radio.closest('label'))} ${line ? wordsOf(line) : ''}`;
      assert.equal(said.split(' ').length >= 5, true, `more than a name and a badge: ${said}`);
    }
  });
}

test('#925 Alternating and Smart are named with Beta, Priority is not, and nothing is recommended', async () => {
  const s = await open({ settings: BOTH });
  assert.match(nameOf(s.part('strategy-alternating')), /alternating.*\bbeta\b/i);
  assert.match(nameOf(s.part('strategy-smart')), /smart.*\bbeta\b/i);
  assert.doesNotMatch(nameOf(s.part('strategy-priority')), /\bbeta\b/i);
  assert.doesNotMatch(wordsOf(s.panel()), /recommended/i);
});

for (const strategy of ['alternating', 'smart']) {
  test(`#925 choosing ${strategy} saves it at once and locks the order, and Priority unlocks it`, async () => {
    const s = await open({ settings: BOTH });
    await s.choose(strategy);
    assert.deepEqual([s.engine.strategy, s.page.callsTo('saveAccountDistribution').length], [strategy, 1]);
    assert.deepEqual(s.options().filter(([, checked]) => checked), [[strategy, true]]);
    assert.deepEqual(s.order(), { off: Array(6).fill(true), dragged: Array(3).fill(false) });
    assert.match(wordsOf(s.panel()), /Choose Priority to change the order/);
    await s.choose('priority');
    assert.equal(s.engine.strategy, 'priority');
    assert.deepEqual(s.order(), { off: [true, false, false, false, false, true], dragged: Array(3).fill(true) });
    assert.doesNotMatch(wordsOf(s.panel()), /Choose Priority to change the order/);
  });
}

test('#925 a saved strategy whose flag is off is not offered, and Priority is the one in force', async () => {
  const s = await open({ strategy: 'smart', settings: { accountsAlternating: true } });
  assert.deepEqual(s.options(), [['priority', true], ['alternating', false]]);
  assert.deepEqual(s.order().dragged, [true, true, true]);
});

test('#925 a flag changed with the tab open updates the options and the strategy in force', async () => {
  const s = await open({ strategy: 'alternating' });
  assert.deepEqual(s.options(), [['priority', true]]);
  await s.set({ accountsAlternating: true });
  assert.deepEqual(s.options(), [['priority', false], ['alternating', true]]);
  assert.deepEqual(s.order().dragged, [false, false, false]);
  await s.set({ accountsAlternating: false });
  assert.deepEqual(s.options(), [['priority', true]]);
  assert.deepEqual(s.order().dragged, [true, true, true]);
});

for (const [lang, word] of /** @type {[string, RegExp][]} */ ([['en', /strategy/i], ['pt-BR', /estratégia/i]])) {
  test(`#925 a strategy refused as off is explained in ${lang}, and the page goes back to the saved one`, async () => {
    const s = await open({ settings: BOTH, lang });
    s.engine.answer = refuse('strategy-off');
    await s.choose('smart');
    assert.deepEqual(s.options(), [['priority', true], ['alternating', false], ['smart', false]]);
    assert.match(s.said('refusal'), word);
    assert.doesNotMatch(s.said('refusal'), /Raw words|strategy-off/);
    if (lang !== 'en') assert.doesNotMatch(s.said('refusal'), ENGLISH);
  });
}

// ---- The card --------------------------------------------------------------------------------------------------------

test('#925 with a queue the card has the run, the model, the expected account and the reason, after the strategies', async () => {
  const s = await open({ next: pick(TRABALHO) });
  assert.match(s.said('next-run'), /Login no Windows/);
  assert.match(s.said('next-model'), /opus.5.5/i);
  assert.match(s.said('next-account'), /Trabalho/);
  assert.notEqual(s.said('next-reason'), '');
  const card = s.part('next');
  for (const id of ['next-run', 'next-model', 'next-account', 'next-reason']) assert.equal(card.contains(s.part(id)), true, `${id} is in the card`);
  const inOrder = Array.from(s.panel().querySelectorAll('*'));
  const at = ['strategy', 'next', 'threshold'].map((id) => inOrder.indexOf(s.part(id)));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test('#925 the card says that the start checks again and may use another account', async () => {
  const s = await open({ next: pick(TRABALHO) });
  assert.match(s.card(), /\b(again|re-?check\w*)\b/i);
  assert.match(s.card(), /\b(another|different|other)\b/i);
});

test('#925 a long title and a long account name are whole on hover, and shown as text', async () => {
  const title = `${'A very long title of a run '.repeat(8)}<b>end</b>`;
  const name = `${'A very long account name '.repeat(8)}<i>end</i>`;
  const s = await open({ accounts: [{ ...TRABALHO, name }], next: pick({ ...TRABALHO, name }, 'below-threshold', {}, { ...RUN, title }) });
  const hover = (id) => [s.part(id), ...Array.from(s.part(id).querySelectorAll('*'))].map((el) => el.getAttribute('title'));
  assert.equal(hover('next-run').includes(title), true, 'the title of the run');
  assert.equal(hover('next-account').includes(name), true, 'the name of the account');
  assert.deepEqual([s.said('next-run').includes('<b>end</b>'), s.said('next-account').includes('<i>end</i>')], [true, true]);
});

test('#925 the card leaves when the queue empties', async () => {
  const s = await open({ next: pick(TRABALHO) });
  assert.equal(s.has('next'), true);
  await s.answers(NOTHING);
  assert.deepEqual([s.has('next'), s.page.document.querySelector('[data-testid="accounts-v2-dist-next"]') === null], [false, true]);
});

test('#925 with no account registered there is only the empty state, also with a queue', async () => {
  const s = await open({ next: pick(TRABALHO) });
  assert.equal(s.has('next'), true);
  s.engine.accounts = [];
  await s.answers(wait('no-accounts', null));
  assert.deepEqual([s.has('empty'), s.has('next')], [true, false]);
});

// ---- The reasons -------------------------------------------------------------------------------------------------------

test('#925 Smart names Trabalho because its quota renews sooner, with the points left and the time of both', async () => {
  const s = await open({ strategy: 'smart', settings: BOTH, next: pick(TRABALHO, 'below-threshold', { comparison: { subscriptions: SUBSCRIPTIONS } }) });
  assert.match(s.said('next-account'), /Trabalho/);
  const reason = s.said('next-reason');
  for (const figure of [/Trabalho/, /Pessoal/, /\b20\b/, /\b52\b/, /\b15\s?min/i, /\b3\s?h\w*\W+(and )?10\s?min/i]) assert.match(reason, figure);
  assert.match(reason, /\b(sooner|earlier|before|first)\b/i);
});

test('#925 with prepaid accounts the reason also says that the runs in progress decided', async () => {
  const key = { ...account('key', 'Chave'), type: 'api', windows: undefined, limits: { minBalanceUsd: 5 }, balance: { usd: 20, minUsd: 5, source: 'estimate', complete: true }, periods: [] };
  const runs = [{ accountId: 'trabalho', runs: 1 }, { accountId: 'key', runs: 0 }];
  const s = await open({ accounts: [...ACCOUNTS, key], strategy: 'smart', settings: BOTH, next: pick(key, 'within-limits', { comparison: { subscriptions: SUBSCRIPTIONS, runs } }) });
  assert.match(s.said('next-account'), /Chave/);
  assert.match(s.said('next-reason'), /in progress/i);
  assert.match(s.said('next-reason'), /prepaid/i);
});

test('#925 when data is missing the card says that Priority decided and names the accounts that lack it', async () => {
  const s = await open({ strategy: 'smart', settings: BOTH, next: pick(TRABALHO, 'below-threshold', { comparison: { subscriptions: [], missing: ['pessoal', 'equipe'] } }) });
  assert.match(s.said('next-account'), /Trabalho/);
  assert.match(s.card(), /priority/i);
  assert.match(s.card(), /Pessoal/);
  assert.match(s.card(), /Equipe/);
  assert.doesNotMatch(s.card(), /\b(pessoal|equipe)\b/, 'the names, not the ids');
});

test('#925 an expected wait says why and the next attempt in the workspace\'s time zone, or that its time is not known', async () => {
  const s = await open({ next: wait('none-eligible', '2030-01-10T18:45:00.000Z') });
  assert.match(s.said('next-run'), /Login no Windows/);
  assert.match(s.said('next-model'), /opus.5.5/i);
  assert.match(s.card(), /no account can be used now/i);
  assert.match(s.card(), /15:45/);
  assert.doesNotMatch(s.card(), /Trabalho|Pessoal|Equipe/);
  await s.answers(wait('none-eligible', null));
  assert.match(s.card(), /unknown|not known/i);
  assert.doesNotMatch(s.card(), /\d\d:\d\d|1970|null|invalid/i);
});

const CODES = /** @type {[string, string[], (code: string) => any][]} */ ([
  ['pick', ['below-threshold', 'unknown-quota', 'reserve', 'within-limits', 'next-in-turn', 'exclusive-use', 'a-new-code'], (code) => pick(TRABALHO, code)],
  ['wait', ['none-eligible', 'no-accounts', 'a-new-code'], (code) => wait(code, null)],
  ['unavailable', ['parent-accounts-v2-off', 'resumed-run', 'workflow-not-loaded', 'cannot-start', 'no-agent', 'no-account-provider', 'a-new-code'], unavailable],
]);

for (const [kind, codes, answer] of CODES) {
  test(`#925 every ${kind} code, and an unknown one, has its own words in English and Brazilian Portuguese`, async () => {
    const told = {};
    for (const lang of ['en', 'pt-BR']) {
      const s = await open({ settings: BOTH, lang });
      told[lang] = [];
      for (const code of codes) {
        await s.answers(answer(code));
        assert.match(s.said('next-run'), /Login no Windows/, code);
        const text = s.card();
        assert.doesNotMatch(text, /Raw words|undefined|null|settings\.accounts/, code);
        if (code !== 'reserve') assert.equal(text.includes(code), false, `the code ${code} is not a text`); // reserve is also a word
        if (lang !== 'en') for (const heard of heardIn(s.part('next'))) assert.doesNotMatch(heard, ENGLISH, code);
        told[lang].push(text);
      }
      assert.equal(new Set(told[lang]).size, codes.length, `${lang}: one text each`);
    }
    codes.forEach((code, i) => assert.notEqual(told.en[i], told['pt-BR'][i], code));
  });
}

test('#925 in Brazilian Portuguese the strategies, the Smart reasons and a failed forecast have no English word', async () => {
  const s = await open({ strategy: 'smart', settings: BOTH, lang: 'pt-BR' });
  for (const text of heardIn(s.part('strategy'))) assert.doesNotMatch(text, ENGLISH);
  const runs = [{ accountId: 'trabalho', runs: 0 }, { accountId: 'equipe', runs: 2 }];
  for (const next of [
    pick(TRABALHO, 'below-threshold', { comparison: { subscriptions: SUBSCRIPTIONS } }),
    pick(TRABALHO, 'below-threshold', { comparison: { subscriptions: SUBSCRIPTIONS, runs } }),
    pick(TRABALHO, 'below-threshold', { comparison: { subscriptions: [], missing: ['pessoal'] } }),
    refuse('accounts-v2-off'),
  ]) {
    await s.answers(next);
    for (const text of heardIn(s.part('next'))) assert.doesNotMatch(text, ENGLISH);
  }
});

// ---- A forecast that could not be made -----------------------------------------------------------------------------------

for (const [what, failure] of /** @type {[string, any][]} */ ([
  ['an error', () => { throw new Error(RAW); }],
  ['a refusal', refuse('a-new-code')],
])) {
  test(`#925 ${what} of the channel says that the forecast could not be made, unlike an empty queue`, async () => {
    const s = await open({ next: failure });
    assert.match(s.card(), /could not|cannot|couldn.t|failed|unable/i);
    assert.doesNotMatch(s.card(), /Raw words|a-new-code|undefined|null/);
    assert.deepEqual([s.has('next-run'), s.has('next-account')], [false, false]);
    await s.answers(NOTHING);
    assert.equal(s.has('next'), false);
  });
}

test('#925 a failed forecast is no waiting notice in the Accounts tab, and an expected wait still is', async () => {
  const s = await open({ next: refuse('a-new-code') });
  s.page.document.querySelectorAll('[data-spage="agents"] [role="tablist"] [role="tab"]')[0].click();
  await settle(20);
  const notice = () => Array.from(s.page.document.querySelectorAll('[data-testid="accounts-v2-waiting"]')).filter(isShown).map(wordsOf);
  assert.deepEqual(notice(), []);
  await s.answers(wait('none-eligible', null));
  assert.equal(notice().length, 1);
  assert.match(notice()[0], /Login no Windows/);
});

// ---- Beside the card ---------------------------------------------------------------------------------------------------------

test('#925 account names with markup are text in every reason of Smart', async () => {
  const name = 'Pessoal <img src=x> & "co"';
  const accounts = [{ ...PESSOAL, name }, TRABALHO, EQUIPE];
  const s = await open({ accounts, strategy: 'smart', settings: BOTH });
  for (const comparison of [
    { subscriptions: SUBSCRIPTIONS },
    { subscriptions: [], missing: ['pessoal'] },
    { subscriptions: [], runs: [{ accountId: 'trabalho', runs: 0 }, { accountId: 'pessoal', runs: 1 }] },
  ]) {
    await s.answers(pick(TRABALHO, 'below-threshold', { comparison }));
    assert.equal(s.said('next-reason').includes(name), true, s.said('next-reason'));
    assert.equal(s.part('next').querySelectorAll('img').length, 0);
  }
});

test('#925 the row of the expected account is marked, and no row is in a wait, after a failure or with nothing queued', async () => {
  const s = await open({ next: pick(TRABALHO) });
  const marked = () => Array.from(s.page.document.querySelectorAll('[data-testid="accounts-v2-dist-row"][data-next]')).map((row) => row.getAttribute('data-account-id'));
  for (const [next, expected] of /** @type {[any, string[]][]} */ ([
    [pick(PESSOAL), ['pessoal']], [wait('none-eligible', null), []],
    [pick(TRABALHO), ['trabalho']], [refuse('a-new-code'), []],
    [pick(EQUIPE), ['equipe']], [NOTHING, []],
  ])) {
    await s.answers(next);
    assert.deepEqual(marked(), expected);
  }
});

// ---- When it asks ----------------------------------------------------------------------------------------------------------

test('#925 when the accounts change the card follows to the new expected account', async () => {
  const s = await open({ next: pick(TRABALHO) });
  assert.match(s.said('next-account'), /Trabalho/);
  s.engine.accounts = ACCOUNTS.map((a) => (a.id === 'trabalho' ? { ...a, state: 'paused', available: false, reasons: ['paused'] } : a));
  await s.answers(pick(PESSOAL));
  assert.match(s.said('next-account'), /Pessoal/);
  assert.doesNotMatch(s.said('next-account'), /Trabalho/);
});

test('#925 a saved strategy asks for the forecast again', async () => {
  const s = await open({ settings: BOTH, next: pick(PESSOAL) });
  assert.match(s.said('next-account'), /Pessoal/);
  s.engine.next = () => (s.engine.strategy === 'alternating' ? pick(EQUIPE, 'next-in-turn') : pick(PESSOAL));
  await s.choose('alternating');
  assert.match(s.said('next-account'), /Equipe/);
});

test('#925 a change of the queue brings the card', async () => {
  const s = await open();
  assert.equal(s.has('next'), false);
  s.engine.next = pick(TRABALHO);
  s.emit('onRunQueueChanged');
  const deadline = Date.now() + 5000; // the page waits a moment, for several changes at once
  while (!s.has('next') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  assert.match(s.said('next-account'), /Trabalho/);
});

test('#925 the card keeps the previous forecast while a new one is read, and a failure then replaces it', async () => {
  const s = await open({ next: pick(TRABALHO) });
  const reading = deferred();
  await s.answers(() => reading.promise);
  assert.match(s.said('next-account'), /Trabalho/);
  reading.reject(new Error(RAW));
  await settle(30);
  assert.deepEqual([s.has('next'), s.has('next-account')], [true, false]);
});

for (const [what, finish] of /** @type {[string, (d: any) => void][]} */ ([
  ['answer', (d) => d.resolve(pick(PESSOAL))],
  ['failure', (d) => d.reject(new Error(RAW))],
])) {
  test(`#925 an older ${what} never replaces a newer forecast`, async () => {
    const s = await open({ next: pick(EQUIPE) });
    const older = deferred();
    await s.answers(() => older.promise);
    await s.answers(pick(TRABALHO));
    assert.match(s.said('next-account'), /Trabalho/);
    finish(older);
    await settle(30);
    assert.match(s.said('next-account'), /Trabalho/);
  });
}

test('#925 guard: the page keeps one timer of its own, the refresh of every minute', async () => {
  const without = [];
  const withIt = [];
  await open({ on: false, every: without });
  await open({ settings: BOTH, next: pick(TRABALHO), every: withIt });
  for (const ms of without) withIt.splice(withIt.indexOf(ms), 1);
  assert.deepEqual(withIt, [60000]);
});
