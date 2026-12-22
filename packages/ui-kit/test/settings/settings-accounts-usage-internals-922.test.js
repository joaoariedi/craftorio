// #922 the insides of the details of a row (packages/ui-kit/views/settings/settings-accounts-usage.js) that the acceptance
// test leaves open: how a window that is all in today, or has one end in it, is written.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { textOf } = require('../mini-dom');
const { loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

const DAY = 864e5;
const at = (hour, days = 0) => `${new Date(Date.now() + days * DAY).toISOString().slice(0, 10)}T${hour}:00.000Z`;
const dayIn = (lang, days = 0) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.now() + days * DAY)).replace('.', '');
const figure = (start, end) => ({
  usedPercent: 20, leftPercent: 80, source: 'official', tokens: 0, readAt: start, start, end, noLimit: false, models: [], complete: true, outdated: false,
});

async function spanOf(start, end, lang = 'en') {
  const saved = { setupDone: true, accountsV2: true, timeZone: 'UTC' };
  const none = { ...figure(null, null), noLimit: true };
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => ({
        ok: true, revision: 1, exclusiveUse: null, waiting: [], connectionTypes: [], recordedSince: null,
        accounts: [{
          id: 'a', name: 'a', provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, position: 0,
          today: { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false }, windows: { 'five-hour': figure(start, end), weekly: none },
        }],
      }),
      nextRunAccount: async () => ({ ok: true, next: null }),
    },
  });
  page.sandbox.__lang = lang;
  page.run('I18n.setLanguage(__lang)');
  page.sandbox.Settings.open('agents');
  await settle(30);
  page.$('[data-testid="accounts-v2-usage-toggle"]').click();
  await settle(30);
  return textOf(page.$('.acv2-usage-span'));
}

test('#922 a window that starts and ends today says so', async () => {
  assert.equal(await spanOf(at('10:10'), at('15:10')), 'Today, 10:10 to 15:10');
  assert.equal(await spanOf(at('10:10'), at('15:10'), 'pt-BR'), 'Hoje, das 10:10 às 15:10');
});

test('#922 a window that began yesterday is not said to be of today', async () => {
  const text = await spanOf(at('22:00', -1), at('03:00'));
  assert.doesNotMatch(text, /today/i);
  assert.equal(text, `${dayIn('en', -1)} · 22:00 to ${dayIn('en')} · 03:00`);
});

test('#922 a week that ends today has the day of both ends', async () => {
  assert.equal(await spanOf(at('09:00', -7), at('09:00')), `${dayIn('en', -7)} · 09:00 to ${dayIn('en')} · 09:00`);
  assert.equal(await spanOf(at('09:00', -7), at('09:00'), 'pt-BR'), `${dayIn('pt-BR', -7)} · 09:00 até ${dayIn('pt-BR')} · 09:00`);
});

test('#922 a week that started today has the day of both ends', async () => {
  assert.equal(await spanOf(at('09:00'), at('09:00', 7)), `${dayIn('en')} · 09:00 to ${dayIn('en', 7)} · 09:00`);
});

test('#922 an end of today beside one that is not known has its day', async () => {
  assert.equal(await spanOf(null, at('09:00')), `unknown to ${dayIn('en')} · 09:00`);
});
