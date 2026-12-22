// #923 inside the details of an API account and its balance dialog, beside the acceptance tests
// (settings-accounts-api-usage-923.test.js): a damaged ledger on a day with no call, a day with tokens reported in part, an
// amount typed wrong and then corrected, the dialog opened again, and a balance refused once the page was left.
const test = require('node:test');
const assert = require('node:assert/strict');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false, models: [], tokensComplete: true };

async function open({ today = NO_USE, update = async () => ({ ok: true, revision: 1 }) } = {}) {
  const key = {
    id: 'key', name: 'Account key', provider: 'claude', type: 'api', dir: null, position: 0, state: 'connected', available: true, reasons: [], limits: {}, periods: [], today,
    balance: { usd: 42, minUsd: 5, source: 'estimate', complete: true },
  };
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true, accountsV2: true, timeZone: 'America/Sao_Paulo' }),
      listAccounts: async () => ({ ok: true, revision: 1, exclusiveUse: null, waiting: [], connectionTypes: [], recordedSince: null, accounts: [key] }),
      nextRunAccount: async () => ({ ok: true, next: null }),
      updateAccountBalance: update,
    },
  });
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  const find = (id) => page.document.querySelector(`[data-testid="accounts-v2-${id}"]`);
  const click = async (id) => { find(id).click(); await settle(30); };
  await click('usage-toggle');
  return { page, find, click };
}

test('#923 a damaged line on a day with no call leaves the day unknown, not unused', async () => {
  const { find } = await open({ today: { ...NO_USE, complete: false, tokensComplete: false } });
  assert.match(textOf(find('usage-total')), /cost unknown.*tokens unknown/);
});

test('#923 typing again takes away the reason of an invalid amount', async () => {
  const { page, find, click } = await open();
  await click('balance-update');
  page.dom.type(find('balance-amount'), 'ten');
  await click('balance-save');
  assert.equal(find('balance-amount').getAttribute('aria-invalid'), 'true');
  page.dom.type(find('balance-amount'), '10');
  assert.equal(find('balance-amount').getAttribute('aria-invalid'), null);
  assert.equal(page.document.getElementById('acv2-balance-error').classList.contains('hidden'), true);
});

test('#923 on a day with tokens reported in part, only the model with none has unknown tokens and no bar', async () => {
  const use = (model, usd, tokens, share) => ({ model, usd, tokens, share, complete: true, estimated: false });
  const { page } = await open({
    today: { ...NO_USE, usd: 5, tokens: { input: 900000, output: 0, cache: 0, total: 900000 }, models: [use('with-tokens', 3, 900000, 1), use('without-tokens', 2, 0, 0)], tokensComplete: false },
  });
  const lines = Array.from(page.document.querySelectorAll('[data-testid="accounts-v2-usage-model"]'));
  assert.deepEqual(lines.map((el) => el.querySelectorAll('.acv2-bar').length), [1, 0]);
  assert.match(textOf(lines[0]), /100%.*900k.*\$3\.00/);
  assert.match(textOf(lines[1]), /tokens unknown.*\$2\.00/);
  assert.doesNotMatch(textOf(lines[1]), /%/);
});

test('#923 the dialog opened again is empty and valid, whatever was typed and refused before', async () => {
  const { page, find, click } = await open();
  await click('balance-update');
  page.dom.type(find('balance-amount'), 'ten');
  await click('balance-save');
  await click('balance-cancel');
  await click('balance-update');
  assert.deepEqual([find('balance-amount').value, find('balance-amount').getAttribute('aria-invalid')], ['', null]);
});

test('#923 a balance refused after the dialog was closed is said in the notice, which gives the focus back to its button', async () => {
  const pending = deferred();
  const { page, find, click } = await open({ update: () => pending.promise });
  await click('balance-update');
  page.dom.type(find('balance-amount'), '60');
  await click('balance-save');
  page.run('SettingsAccountsActions.close()');
  pending.resolve({ ok: false, reason: 'stale-revision', message: 'raw' });
  await settle(30);
  assert.match(textOf(find('notice')), /balance of Account key was not updated/);
  await click('notice-close');
  assert.equal(page.document.activeElement === find('balance-update'), true);
});
