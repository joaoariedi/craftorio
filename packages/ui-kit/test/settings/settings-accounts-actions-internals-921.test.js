// #921 internals of settings-accounts-actions.js, beside its acceptance tests (settings-accounts-actions-921.test.js): how long
// the notice of a refusal lasts, the app's confirm dialog when another screen took it, and the focus the owner moved.
const test = require('node:test');
const assert = require('node:assert/strict');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

const account = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', state: 'connected', available: true, reasons: [], limits: {},
  today: { usd: 0, tokens: { total: 0 }, complete: true, estimated: false }, windows: {}, ...fields,
});
const PAUSED = { state: 'paused', available: false, reasons: ['paused'] };

async function open(accounts, api = {}) {
  const engine = { accounts, revision: 1 };
  const settings = { setupDone: true, accountsV2: true, timeZone: 'UTC' };
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(settings),
      listAccounts: async () => ({ ok: true, revision: engine.revision, exclusiveUse: null, waiting: [], connectionTypes: [], accounts: engine.accounts.map((a, position) => ({ ...a, position })) }),
      nextRunAccount: async () => ({ ok: true, next: null }),
      ...api,
    },
  });
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  const find = (testid, id) => page.$(`[data-testid="accounts-v2-${testid}"]${id ? `[data-account-id="${id}"]` : ''}`);
  return {
    page,
    find,
    click: async (testid, id) => { find(testid, id).click(); await settle(30); },
    async elsewhere(next) {
      engine.accounts = next;
      engine.revision += 1;
      for (const fn of page.handlers.onAccountsChanged || []) fn({});
      await settle(30);
    },
  };
}

const quota = { resumeAccount: async () => ({ ok: false, reason: 'cannot-resume', reasons: ['quota'], message: 'raw' }) };

test('#921 Close takes the notice away and gives the focus back to the row\'s button', async () => {
  const s = await open([account('one', PAUSED)], quota);
  await s.click('pause-resume', 'one');
  assert.match(textOf(s.find('notice')), /Account one is still paused/);
  await s.click('notice-close');
  assert.equal(!!s.find('notice'), false);
  assert.equal(s.page.document.activeElement === s.find('pause-resume', 'one'), true);
});

test('#921 the notice of a refusal is brought into view, since the row may be far below it', async () => {
  const s = await open([account('one', PAUSED)], quota);
  await s.click('pause-resume', 'one');
  assert.equal(s.find('notice').scrolledIntoView, true);
});

test('#921 a refused resume is no longer said once the account is resumed in another window', async () => {
  const s = await open([account('one', PAUSED), account('two')], quota);
  await s.click('pause-resume', 'one');
  await s.elsewhere([account('one', PAUSED), account('two', PAUSED)]);
  assert.equal(!!s.find('notice'), true, 'another account changed');
  await s.elsewhere([account('one'), account('two', PAUSED)]);
  assert.equal(!!s.find('notice'), false);
});

test('#921 a reason this page does not know is said as the service wrote it', async () => {
  const s = await open([account('one')], { pauseAccount: async () => ({ ok: false, reason: 'new-reason', message: 'Words of the service.' }) });
  await s.click('pause-resume', 'one');
  assert.match(textOf(s.find('notice')), /Account one was not paused\.\s*Words of the service\./);
});

test('#921 an account removed in another window does not answer the question another screen asks', async () => {
  const s = await open([account('one'), account('two')]);
  await s.click('more', 'one');
  await s.click('menu-remove');
  s.page.run('window.__other = confirmDialog("Another question", "")');
  await s.elsewhere([account('two')]);
  assert.equal(s.page.$('#confirm-modal').classList.contains('hidden'), false);
  assert.equal(textOf(s.page.$('#confirm-title')), 'Another question');
});

test('#921 a removal does not take the focus the owner moved meanwhile', async () => {
  const pending = deferred();
  const s = await open([account('one'), account('two'), account('three')], { removeAccount: () => pending.promise });
  await s.click('more', 'one');
  await s.click('menu-remove');
  s.page.$('#btn-confirm-yes').click();
  await settle(30);
  s.find('more', 'three').focus();
  await s.elsewhere([account('two'), account('three')]);
  pending.resolve({ ok: true, revision: 2 });
  await settle(30);
  assert.equal(s.page.document.activeElement === s.find('more', 'three'), true);
});
