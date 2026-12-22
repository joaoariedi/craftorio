// #920 what the acceptance tests (settings-accounts-add-920.test.js) leave out of settings-accounts-add.js: the form drawn
// again in another language, the amounts that could be read two ways, a type the new provider does not have, why a
// choice is disabled, and the focus after a type is confirmed. Same seam: the page in a small DOM, fake answers.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { textOf } = require('../mini-dom');
const { loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false };
const UNTYPED = {
  id: 'old', name: 'Old import', provider: 'codex', type: null, dir: null, state: 'connected', available: false,
  reasons: ['type-to-confirm'], limits: {}, today: NO_USE, position: 0,
};
const choice = (provider, type, reason = null) => ({ provider, type, offered: !reason, reason });
const LIST = {
  ok: true, revision: 1, exclusiveUse: null, waiting: [], accounts: [UNTYPED],
  connectionTypes: [
    choice('claude', 'subscription'), choice('claude', 'api', 'type-not-proved'),
    choice('codex', 'subscription'), choice('codex', 'api'),
    choice('grok', 'subscription', 'one-account-only'), choice('grok', 'api', 'type-not-proved'),
  ],
};

async function open() {
  const saved = { setupDone: true, accountsV2: true, timeZone: 'UTC' };
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => structuredClone(LIST),
      nextRunAccount: async () => ({ ok: true, next: null }),
      confirmAccountType: async () => ({ ok: true, revision: 2 }),
    },
  });
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  const get = (id) => page.document.querySelector(`[data-testid="accounts-v2-${id}"]`);
  const pick = (id, value) => {
    get(`form-${id}`).value = value;
    get(`form-${id}`).dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  };
  const click = async (id) => { get(id).click(); await settle(30); };
  return { page, get, pick, click, type: (id, value) => page.dom.type(get(`form-${id}`), value) };
}

async function openPostpaid() {
  const s = await open();
  await s.click('add');
  s.pick('provider', 'codex');
  s.pick('type', 'api');
  s.pick('billing', 'postpaid');
  s.type('name', 'Company');
  return s;
}

test('#920 another interface language draws the open form again with the same values, errors and focus', async () => {
  const s = await openPostpaid();
  s.type('daily', '0');
  await s.click('form-submit');
  const before = textOf(s.get('form'));
  s.page.run("I18n.setLanguage('pt-BR'); SettingsAccountsV2.apply();");
  assert.notEqual(textOf(s.get('form')), before);
  assert.deepEqual(['provider', 'type', 'billing', 'name', 'daily'].map((id) => s.get(`form-${id}`).value), ['codex', 'api', 'postpaid', 'Company', '0']);
  assert.equal(s.get('form-daily').getAttribute('aria-invalid'), 'true');
  assert.equal(s.page.document.activeElement.dataset.testid, 'accounts-v2-form-daily');
});

for (const amount of ['1,200', '1.200,50', '10k', '1e3', '5.555']) {
  test(`#920 the amount ${amount} is refused, never read as another one`, async () => {
    const s = await openPostpaid();
    s.type('daily', amount);
    await s.click('form-submit');
    assert.equal(s.get('form-daily').getAttribute('aria-invalid'), 'true');
    assert.equal(s.page.callsTo('addAccount').length, 0);
  });
}

test('#920 a provider without the chosen type gets its first one, and what is not offered says why', async () => {
  const s = await openPostpaid();
  s.pick('provider', 'claude');
  assert.equal(s.get('form-type').value, 'subscription');
  assert.match(textOf(s.get('form')), /API is not available yet/);
  assert.match(textOf(s.get('form')), /Grok.* has one account only/);
});

test('#920 a confirmed type leaves the focus on the row of the account', async () => {
  const s = await open();
  await s.click('confirm-type');
  await s.click('form-submit');
  assert.equal(s.get('form'), null);
  const { testid, accountId } = s.page.document.activeElement.dataset;
  assert.deepEqual([testid, accountId], ['accounts-v2-row', 'old']);
});
