// #922 acceptance (written before the code): a subscription's row of Settings › Agents and accounts expands on its week and
// its 5 hours, model by model. Seam: the whole page in a small real DOM (agent-chat-page-harness.js), used as a person
// does, with fake answers of the engine.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - accounts-v2-usage-toggle: the expander, a button in the row with data-account-id, aria-expanded, aria-controls and a
//   name (aria-label, aria-labelledby or text) that includes the account's.
// - accounts-v2-usage: the details, the element whose id aria-controls gives; shown only while the row is open. Inside it
//   accounts-v2-usage-left (the quota left, or that it is unknown), accounts-v2-usage-total (the total tokens) and one
//   accounts-v2-usage-model per model (its name, tokens and share; the whole name in a title, on it or inside it).
// - the control: input type="radio" inside a .seg, with the value weekly or five-hour, data-testid and data-account-id
//   (test ids free); the group's name is different in each row.
// - Texts are matched by their key words.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { textOf } = require('../mini-dom');
const { loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

// ---- What the engine answers ----------------------------------------------------------------------------------

const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false };
// a window that was never read
const UNREAD = {
  usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false, models: null, complete: true, outdated: false,
};
const NO_LIMIT = { ...UNREAD, noLimit: true };
const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
// in São Paulo: the week from Jan 5, 09:05 to Jan 12, 09:05, the 5 hours from 13:20 to 18:20 of Jan 10
const WEEK = {
  ...UNREAD, usedPercent: 61, leftPercent: 39, source: 'official', tokens: 1200000, readAt: '2030-01-10T17:00:00.000Z', start: '2030-01-05T12:05:00.000Z', end: '2030-01-12T12:05:00.000Z',
  models: [{ model: OPUS, tokens: 900000, share: 0.75 }, { model: SONNET, tokens: 300000, share: 0.25 }],
};
const FIVE = {
  ...UNREAD, usedPercent: 27, leftPercent: 73, source: 'official', tokens: 45000, readAt: '2030-01-10T17:00:00.000Z', start: '2030-01-10T16:20:00.000Z', end: '2030-01-10T21:20:00.000Z',
  models: [{ model: SONNET, tokens: 45000, share: 1 }],
};
const windows = (weekly = WEEK, fiveHour = FIVE) => ({ windows: { 'five-hour': fiveHour, weekly } });
const account = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, today: NO_USE, ...windows(), ...fields,
});
const API = { type: 'api', windows: undefined, balance: { usd: 1, minUsd: 0, source: 'estimate' }, periods: [] };
const listOf = (accounts, more = {}) => ({
  ok: true, revision: 1, exclusiveUse: null, waiting: [], connectionTypes: [], recordedSince: '2029-12-01T10:00:00.000Z', accounts: accounts.map((a, position) => ({ ...a, position })), ...more,
});

// ---- The page ---------------------------------------------------------------------------------------------------

// the text with a space between two elements, which a person sees apart
const wordsOf = (el) => (el.childNodes.length ? Array.from(el.childNodes).map(wordsOf).join(' ') : el.textContent || '').replace(/\s+/g, ' ').trim();
const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');

async function open(accounts = [account('one'), account('two')], { lang = 'en', on = true, more = {} } = {}) {
  const folder = (root) => ({ root, runs: '/r', repos: '/p', projects: '/pr', skills: '/s', agents: '/a', workflows: '/w', registry: 'reg' });
  let current = folder('/one');
  let answer = listOf(accounts, more);
  const saved = { setupDone: true, accountsV2: on, timeZone: 'America/Sao_Paulo' };
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      getWorkspace: async () => current,
      changeWorkspace: async () => { current = folder('/two'); return current; },
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => {
        if (answer instanceof Error) throw answer;
        return structuredClone(answer);
      },
      nextRunAccount: async () => ({ ok: true, next: null }),
    },
  });
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const doc = page.document;
  const must = (el, what) => { assert.equal(isShown(el), true, `${what} is shown`); return el; };
  const rows = () => Array.from(doc.querySelectorAll('[data-testid="accounts-v2-row"]')).filter(isShown);
  const s = {
    page,
    ids: () => rows().map((el) => el.dataset.accountId),
    row: (id) => must(rows().find((el) => el.dataset.accountId === id), `the row of ${id}`),
    has: (id) => isShown(s.row(id).querySelector('[data-testid="accounts-v2-usage-toggle"]')),
    toggle: (id) => must(s.row(id).querySelector('[data-testid="accounts-v2-usage-toggle"]'), `the expander of ${id}`),
    nameOf: (el) => el.getAttribute('aria-label')
      || (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => textOf(doc.getElementById(id))).join(' ') || textOf(el),
    async press(id) { s.toggle(id).click(); await settle(); },
    isOpen: (id) => s.toggle(id).getAttribute('aria-expanded') === 'true' && isShown(doc.getElementById(s.toggle(id).getAttribute('aria-controls'))),
    opened: () => s.ids().filter((id) => s.has(id) && s.isOpen(id)),
    details(id = 'one') {
      const el = must(doc.getElementById(s.toggle(id).getAttribute('aria-controls')), `the details of ${id}`);
      assert.equal(el.dataset.testid, 'accounts-v2-usage');
      return el;
    },
    text: (id = 'one') => wordsOf(s.details(id)),
    said: (what, id = 'one') => textOf(must(s.details(id).querySelector(`[data-testid="accounts-v2-usage-${what}"]`), `accounts-v2-usage-${what}`)),
    models: (id = 'one') => Array.from(s.details(id).querySelectorAll('[data-testid="accounts-v2-usage-model"]')),
    bars: () => s.details().querySelectorAll('.acv2-bar').length,
    options: (id = 'one') => Array.from(s.details(id).querySelectorAll('.seg input[type="radio"]')),
    option: (value, id = 'one') => { const el = s.options(id).find((o) => o.value === value); assert.equal(!!el, true, `the option ${value}`); return el; },
    chosen: (id = 'one') => s.options(id).filter((o) => o.checked).map((o) => o.value),
    async choose(value, id = 'one') { s.option(value, id).focus(); s.option(value, id).click(); await settle(); },
    async answers(next) {
      answer = next;
      for (const fn of page.handlers.onAccountsChanged || []) fn({});
      await settle(30);
    },
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  return s;
}

// The page with the first account expanded, its week and 5 hours as given
async function expanded(weekly = WEEK, fiveHour = FIVE, options = {}) {
  const s = await open([account('one', windows(weekly, fiveHour)), account('two')], options);
  await s.press('one');
  return s;
}

// ---- The expander ---------------------------------------------------------------------------------------------------

// the expander of an API account is of #923: settings-accounts-api-usage-923.test.js
test('#922 each subscription, each account of no confirmed type and each API account has an expander that names it', async () => {
  const s = await open([
    account('one'), account('untyped', { type: null, available: false, reasons: ['type-to-confirm'] }), account('expired', { state: 'session-expired', available: false, reasons: ['sign-in-again'] }),
    account('grok', { provider: 'grok', ...windows(UNREAD, UNREAD) }), account('key', API),
  ]);
  assert.deepEqual(s.ids().filter(s.has), ['one', 'untyped', 'expired', 'grok', 'key']);
  for (const id of ['one', 'untyped', 'expired', 'grok', 'key']) {
    const toggle = s.toggle(id);
    assert.deepEqual([toggle.localName, toggle.dataset.accountId, toggle.getAttribute('aria-expanded'), !!toggle.getAttribute('aria-controls')], ['button', id, 'false', true]);
    assert.equal(s.nameOf(toggle).includes(`Account ${id}`), true, `the expander names ${id}`);
  }
});

test('#922 the expander opens and closes its own row, and several rows can be open at once', async () => {
  const s = await open([account('one'), account('two'), account('three')]);
  const seen = [s.opened()];
  for (const id of ['one', 'three', 'one']) { await s.press(id); seen.push(s.opened()); }
  assert.deepEqual(seen, [[], ['one'], ['one', 'three'], ['three']]);
});

test('#922 the details of a subscription whose session expired can be read too', async () => {
  const s = await open([account('one', { state: 'session-expired', available: false, reasons: ['sign-in-again'] })]);
  await s.press('one');
  assert.match(s.said('total'), /1\.2M/);
});

test('#922 expanding a row moves no row and keeps Pause and the menu beside the expander', async () => {
  const s = await open([account('one'), account('two'), account('three')]);
  await s.press('two');
  assert.deepEqual(s.ids(), ['one', 'two', 'three']);
  const buttons = Array.from(s.toggle('two').parentElement.querySelectorAll('button'));
  assert.deepEqual([buttons.length, buttons.some((b) => /^pause/i.test(s.nameOf(b))), buttons.some((b) => b.getAttribute('aria-haspopup') === 'menu')], [3, true, true]);
});

test('#922 Enter and Space expand and collapse the row, with the focus kept on its button', async () => {
  const s = await open();
  const seen = [];
  s.toggle('one').focus();
  for (const key of ['Enter', ' ']) {
    const el = s.page.document.activeElement;
    // a button is clicked by these keys, as in a browser, unless the page handled them
    if (!s.page.dom.keydown(el, key).defaultPrevented && el.localName === 'button') el.click();
    await settle();
    seen.push([s.isOpen('one'), s.page.document.activeElement === s.toggle('one')]);
  }
  assert.deepEqual(seen, [[true, true], [false, true]]);
});

// ---- The week and the 5 hours ---------------------------------------------------------------------------------------------

test('#922 a row opens on the week, with the quota left, the total and the models in the order given', async () => {
  const s = await expanded();
  assert.deepEqual(s.chosen(), ['weekly']);
  assert.match(s.said('left'), /39\s?%/);
  assert.match(s.said('total'), /1\.2M/);
  const models = s.models().map(textOf);
  assert.equal(models.length, 2);
  for (const word of [OPUS, '900k', '75%']) assert.equal(models[0].includes(word), true, word);
  for (const word of [SONNET, '300k', '25%']) assert.equal(models[1].includes(word), true, word);
});

test('#922 the quota left comes first, then the start and the end, the total and the models', async () => {
  const s = await expanded();
  const text = textOf(s.details());
  const at = [s.said('left'), '09:05', s.said('total'), textOf(s.models()[0])].map((part) => text.indexOf(part));
  assert.equal(at.includes(-1), false, text);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test('#922 the control switches to the 5 hours and back', async () => {
  const s = await expanded();
  await s.choose('five-hour');
  assert.deepEqual([s.chosen(), s.models().length], [['five-hour'], 1]);
  assert.match(s.said('left'), /73\s?%/);
  assert.match(s.said('total'), /45k/);
  await s.choose('weekly');
  assert.deepEqual([s.chosen(), s.models().length], [['weekly'], 2]);
});

test('#922 a row closed on the 5 hours opens on the week again', async () => {
  const s = await expanded();
  await s.choose('five-hour');
  await s.press('one');
  await s.press('one');
  assert.deepEqual(s.chosen(), ['weekly']);
});

test('#922 each row has its own window, in a radio group of its own', async () => {
  const s = await expanded();
  await s.press('two');
  await s.choose('five-hour', 'two');
  assert.deepEqual([s.chosen('one'), s.chosen('two')], [['weekly'], ['five-hour']]);
  const names = ['one', 'two'].map((id) => [...new Set(s.options(id).map((o) => o.getAttribute('name')))]);
  assert.deepEqual([names.map((n) => n.length), names[0][0] === names[1][0], names.flat().every(Boolean)], [[1, 1], false, true]);
  for (const option of s.options('one')) assert.deepEqual([option.dataset.accountId, !!option.dataset.testid], ['one', true]);
});

test('#922 the start and the end are in the workspace\'s time zone, whose name is shown', async () => {
  const s = await expanded();
  assert.match(s.text(), /America\/Sao_Paulo/);
  assert.equal(s.text().split('09:05').length - 1 >= 2, true, 'the week starts and ends at 09:05');
  await s.choose('five-hour');
  for (const time of [/13:20/, /18:20/]) assert.match(s.text(), time);
});

test('#922 a start or an end that is not known is said in words', async () => {
  const s = await expanded({ ...UNREAD, usedPercent: 20, leftPercent: 80, source: 'official' });
  assert.match(s.said('left'), /80\s?%/);
  assert.match(s.text(), /(start|end|window|renew)[^.]*(not known|unknown)|(not known|unknown)[^.]*(start|end|window|renew)/i);
  assert.doesNotMatch(s.text(), /invalid|null|undefined|NaN|1969|1970/i);
});

// ---- No limit -----------------------------------------------------------------------------------------------------------------

test('#922 with no weekly limit only the 5 hours appear, with no control', async () => {
  const s = await expanded(NO_LIMIT);
  assert.equal(s.options().length, 0);
  assert.match(s.said('total'), /45k/);
});

test('#922 with no 5-hour limit only the week appears, with no control', async () => {
  const s = await expanded(WEEK, NO_LIMIT);
  assert.equal(s.options().length, 0);
  assert.match(s.said('total'), /1\.2M/);
});

test('#922 with no limit in both windows the details say so', async () => {
  const s = await expanded(NO_LIMIT, NO_LIMIT);
  assert.deepEqual([s.options().length, s.models().length], [0, 0]);
  assert.match(s.text(), /\bno\b[^.]*\blimit/i);
});

test('#922 a missing window leaves only the measured one in details', async () => {
  const s = await expanded(UNREAD);
  assert.equal(s.options().length, 0);
  assert.match(s.said('total'), /45k/);
  const weekly = await expanded(WEEK, UNREAD);
  assert.equal(weekly.options().length, 0);
  assert.match(weekly.said('total'), /1\.2M/);
});

// ---- Where a figure comes from ------------------------------------------------------------------------------------------------------

test('#922 an official and an estimated figure say which they are', async () => {
  const s = await expanded(WEEK, { ...FIVE, source: 'estimate' });
  assert.deepEqual([/official/i.test(s.text()), /estimate/i.test(s.text())], [true, false]);
  await s.choose('five-hour');
  assert.match(s.text(), /estimate/i);
});

test('#922 an unknown percentage shows the tokens alone, never 0%, a bar or no limit', async () => {
  const s = await expanded({ ...WEEK, usedPercent: null, leftPercent: null, source: 'unknown' });
  assert.match(s.said('left'), /unknown|not known/i);
  assert.doesNotMatch(s.said('left'), /\d\s?%/);
  assert.match(s.said('total'), /1\.2M/);
  assert.equal(s.models().length, 2);
  assert.equal(s.bars() <= 2, true, 'no bar but the models\' own');
  assert.doesNotMatch(s.text(), /\bno (weekly |5-hour )?limit\b/i);
});

for (const [what, fields, words] of /** @type {[string, any, RegExp][]} */ ([
  ['an estimate', { usedPercent: 40, leftPercent: 60, source: 'estimate' }, /estimate/i],
  ['unknown', { usedPercent: null, leftPercent: null, source: 'unknown' }, /unknown|not known/i],
])) {
  test(`#922 an outdated reading says so and when it was taken, beside ${what}`, async () => {
    const s = await expanded({ ...WEEK, ...fields, outdated: true, readAt: '2030-01-04T14:41:00.000Z' });
    for (const expected of [/outdated/i, /11:41/, words]) assert.match(s.text(), expected);
  });
}

test('#922 a reading in force is not said to be outdated', async () => {
  const s = await expanded();
  assert.doesNotMatch(s.text(), /outdated/i);
});

// ---- The tokens ---------------------------------------------------------------------------------------------------------------------

test('#922 a total that is not complete says at least, and a complete one does not', async () => {
  const s = await expanded({ ...WEEK, complete: false });
  assert.match(s.said('total'), /at least\D*1\.2M/i);
  await s.choose('five-hour');
  assert.doesNotMatch(s.said('total'), /at least/i);
});

test('#922 a known window with no call says there is no use yet', async () => {
  const s = await expanded({ ...WEEK, usedPercent: 0, leftPercent: 100, tokens: 0, models: [] });
  assert.match(s.text(), /\bno use\b|not used|no tokens/i);
  assert.equal(s.models().length, 0);
});

test('#922 a window with no model listed but use that may be missing does not say there is no use', async () => {
  const s = await expanded({ ...WEEK, tokens: 0, models: [], complete: false });
  assert.match(s.said('total'), /at least/i);
  assert.doesNotMatch(s.text(), /\bno use\b|not used|no tokens/i);
});

test('#922 the bar of the only model of a window is not painted as a limit that was reached', async () => {
  const s = await expanded();
  await s.choose('five-hour');
  const bars = s.models()[0].querySelectorAll('.acv2-bar');
  assert.deepEqual([bars.length, bars[0].hasAttribute('data-full')], [1, false]);
});

test('#922 a window whose start is not known has an unknown total, not zero and not no use', async () => {
  const s = await expanded({ ...UNREAD, usedPercent: 20, leftPercent: 80, source: 'official' });
  assert.match(s.said('total'), /unknown|not known/i);
  assert.doesNotMatch(s.said('total'), /\d/);
  assert.doesNotMatch(s.text(), /\bno use\b|not used/i);
});

test('#922 the details say that the tokens are the factory\'s own use, not the provider\'s quota', async () => {
  const s = await expanded();
  assert.match(s.text(), /factory|craftorio|\bapp\b/i);
  assert.match(s.text(), /\bnot\b[^.]*(quota|provider)/i);
});

// 2030-01-08 in São Paulo: after the week started, before the 5 hours did
test('#922 the date from which use is recorded is shown only for a window that started before it', async () => {
  const day = /\b0?8\b/;
  const s = await expanded(WEEK, FIVE, { more: { recordedSince: '2030-01-08T15:00:00.000Z' } });
  assert.match(s.text(), day);
  await s.choose('five-hour');
  assert.doesNotMatch(s.text(), day);
});

test('#922 with no date of the first record the details are drawn and show no date of it', async () => {
  const s = await expanded(WEEK, FIVE, { more: { recordedSince: null } });
  assert.match(s.said('total'), /1\.2M/);
  assert.doesNotMatch(s.text(), /null|invalid|1969|1970/i);
});

test('#922 a model\'s name is text, as recorded, and whole on hover', async () => {
  const name = '<img src=x>&"a-model-with-a-very-long-name-that-does-not-fit-in-the-row"';
  const s = await expanded({ ...WEEK, models: [{ model: name, tokens: 1200000, share: 1 }] });
  const [model] = s.models();
  assert.equal(textOf(model).includes(name), true);
  assert.equal([model, ...Array.from(model.querySelectorAll('[title]'))].some((el) => el.getAttribute('title') === name), true, 'the whole name is in a title');
  assert.equal(s.details().querySelectorAll('img').length, 0);
});

// ---- A list read again ------------------------------------------------------------------------------------------------------------------

const NEWER = { ...FIVE, usedPercent: 30, leftPercent: 70, tokens: 51000 };

test('#922 a list read again keeps the open rows and the chosen window, with the new figures', async () => {
  const s = await open([account('one'), account('two'), account('three')]);
  await s.press('one');
  await s.press('three');
  await s.choose('five-hour');
  await s.answers(listOf([account('one', windows(WEEK, NEWER)), account('two'), account('three')]));
  assert.deepEqual([s.opened(), s.chosen('one'), s.chosen('three')], [['one', 'three'], ['five-hour'], ['weekly']]);
  assert.match(s.said('left'), /70\s?%/);
  assert.match(s.said('total'), /51k/);
});

test('#922 a chosen window that turns out to have no limit gives way to the other one, and the row stays open', async () => {
  const s = await expanded();
  await s.choose('five-hour');
  await s.answers(listOf([account('one', windows(WEEK, NO_LIMIT)), account('two')]));
  assert.deepEqual([s.opened(), s.options().length], [['one'], 0]);
  assert.match(s.said('total'), /1\.2M/);
});

test('#922 a list read again gives the focus back to the expander and to the option of the control', async () => {
  const s = await expanded();
  s.toggle('one').focus();
  await s.answers(listOf([account('one', windows(WEEK, NEWER)), account('two', { name: 'Renamed' })]));
  assert.equal(s.page.document.activeElement === s.toggle('one'), true, 'the expander');
  await s.choose('five-hour');
  assert.equal(s.page.document.activeElement === s.option('five-hour'), true, 'the option, once chosen');
  await s.answers(listOf([account('one'), account('two')]));
  assert.equal(s.page.document.activeElement === s.option('five-hour'), true, 'the option, after the list was read');
});

test('#922 a refresh that fails keeps the open row with its last figures, under the error', async () => {
  const s = await expanded();
  await s.choose('five-hour');
  await s.answers(new Error('accounts/config.json is damaged'));
  assert.match(textOf(s.page.$('[data-testid="accounts-v2-error"]')), /accounts\/config\.json is damaged/);
  assert.deepEqual([s.opened(), s.chosen()], [['one'], ['five-hour']]);
  assert.match(s.said('total'), /45k/);
});

test('#922 an account that was removed leaves nothing open behind', async () => {
  const s = await expanded();
  await s.answers(listOf([account('two')]));
  assert.deepEqual(s.opened(), []);
  await s.answers(listOf([account('one'), account('two')]));
  assert.deepEqual([s.ids(), s.opened()], [['one', 'two'], []]);
});

test('#922 another workspace with an account of the same id starts with no row open', async () => {
  const s = await expanded();
  s.page.$('#btn-ws-change').click();
  await settle(30);
  assert.equal(textOf(s.page.$('#set-ws-path')), '/two', 'fixture: the workspace changed');
  s.page.sandbox.Settings.open('agents', {});
  await settle(30);
  assert.deepEqual([s.ids(), s.opened()], [['one', 'two'], []]);
});

test('#922 guard: with the flag off nothing is drawn and no account is read', async () => {
  const s = await open(undefined, { on: false });
  assert.deepEqual([s.ids(), s.page.document.querySelectorAll('[data-testid^="accounts-v2-usage"]').length, s.page.callsTo('listAccounts').length], [[], 0, 0]);
});

// ---- Brazilian Portuguese --------------------------------------------------------------------------------------------------------------------

const ENGLISH = /settings\.accounts|\b(at least|ends?|estimate|factory|hours?|known|left|limit|models?|official|outdated|provider|quota|read|recorded|share|since|starts?|the|unknown|used|week(ly)?|window)\b/i;

test('#922 in Brazilian Portuguese the expander, the control and every state are translated', async () => {
  const outdated = { ...WEEK, usedPercent: null, leftPercent: null, source: 'unknown', complete: false, outdated: true, readAt: '2030-01-04T14:41:00.000Z' };
  const none = { ...FIVE, source: 'estimate', tokens: 0, models: [] };
  const s = await open([account('one', windows(outdated, none)), account('two', windows(WEEK, NO_LIMIT)), account('three', windows(UNREAD, UNREAD)), account('four', windows(NO_LIMIT, NO_LIMIT))].map((a) => ({ ...a, name: 'Equipe' })), {
    lang: 'pt-BR', more: { recordedSince: '2030-01-08T15:00:00.000Z' },
  });
  const texts = [];
  for (const id of s.ids()) {
    texts.push(s.nameOf(s.toggle(id)));
    await s.press(id);
    texts.push(s.nameOf(s.toggle(id)), s.text(id));
  }
  assert.match(s.text('one'), /semana/i);
  assert.match(s.text('one'), /pelo menos\D*1,2M/i);
  assert.match(s.text('two'), /oficial/i);
  await s.choose('five-hour');
  texts.push(s.text('one'));
  assert.match(s.text('one'), /estimativa/i);
  for (const text of texts) {
    assert.notEqual(text, '');
    assert.doesNotMatch(text, ENGLISH);
  }
});
