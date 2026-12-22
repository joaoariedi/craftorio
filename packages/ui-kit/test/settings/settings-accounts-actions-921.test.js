// #921 acceptance (written before the code): Pause, Resume, Rename and Remove on the rows of Settings › Agents and accounts.
// Seam: the whole page in a small real DOM (agent-chat-page-harness.js), used as a person does, on a fake engine that keeps
// the accounts, refuses an old revision and tells every saved change (accounts:changed), as the real one does.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - Controls are found by role and accessible name, so their test ids are free: in a row the buttons "Pause" or "Resume" and
//   the ⋯ button, aria-haspopup="menu", whose name includes the account's; a role="menu" with "Rename" and "Remove"; a
//   role="dialog" that opens with the focus in its name field, with "Save" and "Cancel"; the shared #confirm-modal.
// - data-testid accounts-v2-notice: the notice of a refused or failed action, hidden or absent when there is none. A refused
//   or failed rename may be said in its dialog instead.
// - An invalid name has aria-invalid="true" and its reason in the elements of aria-describedby, as in the form of #920.
// - A busy button has `disabled` or aria-disabled="true".
// - A refusal is said in the page's own words, never as the service wrote it. Texts are matched by their key words.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const CONTRACT = require('@craftorio/contract/contract.json');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

// ---- The accounts -------------------------------------------------------------------------------------------

const UNKNOWN = { usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false };
const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false };
const account = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, today: NO_USE,
  windows: { 'five-hour': UNKNOWN, weekly: UNKNOWN }, ...fields,
});
const held = (state, ...reasons) => ({ state, available: false, reasons });
const API = { type: 'api', windows: undefined, balance: { usd: 1, minUsd: 0, source: 'estimate' }, periods: [] };
const PAUSED = held('paused', 'paused');
const SIGNED_OUT = held('paused', 'paused', 'sign-in-again');
const TYPES = [{ provider: 'claude', type: 'subscription', offered: true, reason: null }];

// the service's own words, which the page never shows for a refusal it knows
const RAW = 'Raw words of the service.';
const refusal = (reason, more = {}) => ({ ok: false, reason, message: RAW, ...more });

// ---- The page -----------------------------------------------------------------------------------------------

class FakeTerminal {
  constructor(options) { this.options = { ...options }; this.cols = 80; this.rows = 24; }
  loadAddon() {} open() {} onData() {} onResize() {} attachCustomKeyEventHandler() {} focus() {} write() {} dispose() {}
  hasSelection() { return false; }
}

const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');
const isOff = (el) => el.disabled || el.getAttribute('aria-disabled') === 'true';
const plain = (value) => JSON.parse(JSON.stringify(value));
const METHODS = { pause: 'pauseAccount', resume: 'resumeAccount', rename: 'renameAccount', remove: 'removeAccount' };

// The page on these accounts, the last one first in the owner's priority. s.engine.answers[<action>] replaces what the
// engine does with it: an answer, or a function
async function open(accounts = [account('one'), account('two')], { exclusive = null, lang = 'en', on = true, term = () => ({ id: 'pty-1' }) } = {}) {
  let page;
  const emit = (name, payload) => { for (const fn of page.handlers[name] || []) fn(payload); };
  const engine = {
    accounts: accounts.map((a, position) => ({ ...a, position })),
    revision: 1,
    answers: {},
    term,
    find: (id) => engine.accounts.find((a) => a.id === id),
    set: (id, fields) => { engine.accounts = engine.accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)); },
    drop: (id) => { engine.accounts = engine.accounts.filter((a) => a.id !== id).map((a, position) => ({ ...a, position })); },
    // a change saved by another window
    async elsewhere(change) {
      change();
      engine.revision += 1;
      emit('onAccountsChanged', {});
      await settle(30);
    },
  };
  const changes = {
    pause: (id) => engine.set(id, PAUSED),
    resume: (id) => engine.set(id, { state: 'connected', available: true, reasons: [] }),
    rename: (id, name) => engine.set(id, { name }),
    remove: (id) => engine.drop(id),
  };
  const act = (action) => async (revision, id, ...rest) => {
    const own = engine.answers[action];
    const answer = typeof own === 'function' ? await own() : own;
    if (answer) return plain(answer);
    if (revision !== engine.revision) return refusal('stale-revision');
    changes[action](id, ...rest);
    engine.revision += 1;
    emit('onAccountsChanged', {});
    return { ok: true, revision: engine.revision };
  };
  const saved = { setupDone: true, accountsV2: on, timeZone: 'UTC' };
  page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => plain({
        ok: true, revision: engine.revision, exclusiveUse: exclusive && { accountId: exclusive }, waiting: [], connectionTypes: TYPES, accounts: [...engine.accounts].reverse(),
      }),
      nextRunAccount: async () => ({ ok: true, next: null }),
      termOpen: async () => engine.term(),
      termKill: async () => true,
      ...Object.fromEntries(Object.entries(METHODS).map(([action, method]) => [method, act(action)])),
    },
  });
  page.sandbox.Terminal = FakeTerminal;
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const doc = page.document;
  const nameOf = (el) => el.getAttribute('aria-label')
    || (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => textOf(doc.getElementById(id))).join(' ')
    || textOf(el);
  const buttonsIn = (root) => Array.from(root.querySelectorAll('button')).filter(isShown);
  const buttonIn = (root, name) => buttonsIn(root).find((b) => name.test(nameOf(b)));
  const must = (el, what) => { assert.equal(!!el, true, `${what} is shown`); return el; };
  const rows = () => Array.from(doc.querySelectorAll('[data-testid="accounts-v2-row"]')).filter(isShown);
  const active = () => (doc.activeElement?.isConnected && !isOff(doc.activeElement) ? doc.activeElement : null);
  const s = {
    engine, page, nameOf, buttonIn,
    ids: () => rows().map((el) => el.dataset.accountId),
    row: (id) => must(rows().find((el) => el.dataset.accountId === id), `the row of ${id}`),
    part: (id, what) => textOf(s.row(id).querySelector(`[data-testid="accounts-v2-${what}"]`)),
    said: (id) => { const el = doc.querySelector(`[data-testid="accounts-v2-${id}"]`); return isShown(el) ? textOf(el) : ''; },
    has: (id, name) => !!buttonIn(s.row(id), name),
    button: (id, name) => must(buttonIn(s.row(id), name), `the button ${name} of ${id}`),
    more: (id) => must(buttonsIn(s.row(id)).find((b) => b.getAttribute('aria-haspopup') === 'menu'), `the menu button of ${id}`),
    async click(el) { el.click(); await settle(30); },
    press: (id, name) => s.click(s.button(id, name)),
    // a key on what has the focus; Enter and Space click a button, as a browser does
    async key(key) {
      const el = must(active(), 'the focused control');
      const event = page.dom.keydown(el, key);
      if (!event.defaultPrevented && el.localName === 'button' && ['Enter', ' '].includes(key)) el.click();
      await settle(30);
    },
    menu: () => Array.from(doc.querySelectorAll('[role="menu"]')).find(isShown) ?? null,
    entries: () => Array.from(must(s.menu(), 'the menu').querySelectorAll('[role="menuitem"]')),
    openMenu: async (id) => { s.more(id).focus(); await s.click(s.more(id)); return must(s.menu(), 'the menu'); },
    // Rename is the entry before Remove, which is the last, in any language (#927 put "Use only this account" first)
    async openRename(id) {
      await s.openMenu(id);
      await s.click(s.entries().at(-2));
      const field = must(active(), 'the name field');
      assert.equal(field.localName, 'input', 'the focus is in the name field');
      const dialog = must(field.closest('[role="dialog"]'), 'the rename dialog');
      return { dialog, field, isOpen: () => isShown(dialog), type: (text) => page.dom.type(field, text), press: (name) => s.click(must(buttonIn(dialog, name), `${name}`)) };
    },
    confirming: () => isShown(page.$('#confirm-modal')),
    async askRemove(id) {
      await s.openMenu(id);
      await s.click(s.entries().at(-1));
      assert.equal(s.confirming(), true, 'the removal asks first');
    },
    answer: (yes) => s.click(page.$(yes ? '#btn-confirm-yes' : '#btn-confirm-no')),
    remove: async (id) => { await s.askRemove(id); await s.answer(true); },
    // where the focus is: the control's name, and the row it is in
    focus: () => { const el = active(); return { name: el ? nameOf(el) : '', row: el?.closest('[data-testid="accounts-v2-row"]')?.dataset.accountId ?? null, el }; },
    onMore: (id) => s.focus().el === s.more(id),
    // the requests of an action, each argument under the name the contract gives it
    sent(action) {
      const { params } = CONTRACT.entries.find((c) => c.method === METHODS[action]);
      return page.callsTo(METHODS[action]).map((args) => plain(Object.fromEntries(args.map((value, i) => [params[i] ?? `extra-${i}`, value]))));
    },
    async closeTerminal() {
      page.$('#term-tabs .term-close').click();
      emit('onTermExit', { id: 'pty-1', exitCode: 0 });
      await settle(30);
    },
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  return s;
}

const PAUSE = /^pause\b/i;
const RESUME = /^resume\b/i;
const SIGN_IN = /^sign in\b/i;
const SAVE = /^sav(e|ing)\b/i;
const CANCEL = /^cancel\b/i;

// Each action from its first click to its request, on the account "one"
const ACTIONS = {
  pause: { start: account('one'), run: (s) => s.press('one', PAUSE) },
  resume: { start: account('one', PAUSED), run: (s) => s.press('one', RESUME) },
  rename: {
    start: account('one'),
    async run(s) { const r = await s.openRename('one'); r.type('Studio'); await r.press(SAVE); return r; },
  },
  remove: { start: account('one'), run: (s) => s.remove('one') },
};
const onAction = (action, options) => open([ACTIONS[action].start, account('two')], options);
// what the page says about an action: its notice, and the rename dialog when it stays open
const told = (s, dialog) => `${s.said('notice')} ${dialog?.isOpen() ? textOf(dialog.dialog) : ''}`.trim();

// ---- The row's actions -----------------------------------------------------------------------------------------

const ROWS = /** @type {[string, any, string[]][]} */ ([
  ['connected', {}, ['Pause']],
  ['connected API', API, ['Pause']],
  ['limit', held('limit-reached', 'quota'), ['Pause']],
  ['balance', { ...API, ...held('protected-balance', 'min-balance') }, ['Pause']],
  ['cap', { ...API, ...held('cap-reached', 'daily-cap') }, ['Pause']],
  ['unavailable', held('provider-unavailable', 'unavailable'), ['Pause']],
  ['untyped', { type: null, ...held('connected', 'type-to-confirm') }, ['Pause', 'Confirm type']],
  ['paused', PAUSED, ['Resume']],
  ['paused signed out', SIGNED_OUT, ['Resume']],
  ['paused at its quota', held('paused', 'paused', 'quota'), ['Resume']],
  ['paused untyped', { type: null, ...held('paused', 'paused', 'type-to-confirm') }, ['Resume', 'Confirm type']],
  ['expired', held('session-expired', 'sign-in-again'), ['Sign in']],
  ['expired untyped', { type: null, ...held('session-expired', 'sign-in-again', 'type-to-confirm') }, ['Sign in', 'Confirm type']],
  ['expired API', { ...API, provider: 'claude', ...held('session-expired', 'sign-in-again') }, ['Sign in']],
  ['expired Codex API', { ...API, provider: 'codex', ...held('session-expired', 'sign-in-again') }, ['Pause']],
]);

test('#921 each row has the button of its state, never both Pause and Resume', async () => {
  const s = await open(ROWS.map(([id, fields]) => account(id, fields)));
  const shown = (id) => ['Pause', 'Resume', 'Sign in', 'Confirm type'].filter((name) => s.has(id, new RegExp(`^${name}\\b`, 'i')));
  assert.deepEqual(Object.fromEntries(ROWS.map(([id]) => [id, shown(id)])), Object.fromEntries(ROWS.map(([id, , buttons]) => [id, buttons])));
});

test('#921 an account in exclusive use has Pause, and every account keeps its actions meanwhile', async () => {
  const s = await open([account('one'), account('two'), account('three', PAUSED)], { exclusive: 'one' });
  assert.deepEqual([s.button('one', PAUSE), s.button('two', PAUSE), s.button('three', RESUME)].map(isOff), [false, false, false]);
  for (const id of ['one', 'two', 'three']) {
    await s.openMenu(id);
    // Rename and Remove; the first entry, "Use only this account" (#927), follows the account's state
    assert.deepEqual(s.entries().slice(-2).map(isOff), [false, false], id);
    await s.key('Escape');
  }
});

test('#921 every row has a menu button that names its account, with Rename and Remove', async () => {
  const s = await open(ROWS.map(([id, fields]) => account(id, fields)));
  for (const [id] of ROWS) {
    assert.equal(s.nameOf(s.more(id)).includes(`Account ${id}`), true, `the menu button names ${id}`);
    await s.openMenu(id);
    assert.deepEqual(s.entries().map(s.nameOf), ['Use only this account', 'Rename', 'Remove'], id); // the first one is #927's
    await s.key('Escape');
  }
});

test('#921 Pause and Resume are small neutral buttons, and Remove is the only danger entry, after a divider', async () => {
  const s = await open([account('one'), account('two', PAUSED)]);
  for (const button of [s.button('one', PAUSE), s.button('two', RESUME)]) {
    assert.deepEqual(['btn', 'sm', 'primary', 'danger', 'danger-solid'].filter((c) => button.classList.contains(c)), ['btn', 'sm']);
  }
  const menu = await s.openMenu('one');
  const look = Array.from(menu.children).map((el) => (el.getAttribute('role') === 'separator' ? 'divider' : `${textOf(el)}${el.classList.contains('ui-menu-danger') ? ' (danger)' : ''}`));
  // #927's "Use only this account" comes first, a divider beside it or not
  assert.deepEqual([menu.classList.contains('ui-menu'), look.filter((x) => x !== 'divider'), look.slice(-3)], [true, ['Use only this account', 'Rename', 'Remove (danger)'], ['Rename', 'divider', 'Remove (danger)']]);
});

// ---- Pause and Resume -------------------------------------------------------------------------------------------

test('#921 Pause is one click with no confirmation, and the row reads Paused with Resume', async () => {
  const s = await open();
  await s.press('one', PAUSE);
  assert.deepEqual(s.sent('pause'), [{ revision: 1, accountId: 'one' }]);
  assert.deepEqual([s.confirming(), s.part('one', 'state'), s.has('one', RESUME), s.has('one', PAUSE), s.said('notice')], [false, 'Paused', true, false, '']);
  assert.equal(s.part('two', 'state'), 'Connected');
});

test('#921 Resume says that the sign-in is being checked, then the row leaves Paused', async () => {
  const s = await onAction('resume');
  const checked = deferred();
  s.engine.answers.resume = () => checked.promise;
  await s.press('one', RESUME);
  assert.match(textOf(s.row('one')), /check/i);
  checked.resolve(null); // the engine goes on and saves it
  await settle(30);
  assert.deepEqual(s.sent('resume'), [{ revision: 1, accountId: 'one' }]);
  assert.deepEqual([s.part('one', 'state'), s.has('one', PAUSE), s.said('notice')], ['Connected', true, '']);
  assert.doesNotMatch(textOf(s.row('one')), /checking/i);
});

const REASONS = /** @type {[string, RegExp][]} */ ([
  ['sign-in-again', /signed out|sign(ed)?[- ]in|session/i],
  ['unavailable', /provider/i],
  ['quota', /quota|usage limit/i],
  ['min-balance', /minimum/i],
  ['unknown-balance', /balance.*(unknown|not known)|unknown balance/i],
  ['daily-cap', /daily|today/i],
  ['weekly-cap', /week/i],
  ['monthly-cap', /month/i],
  ['no-limits', /limit/i],
]);

for (const [reason, words] of REASONS) {
  test(`#921 a resume refused for ${reason} leaves the row Paused and says it in words`, async () => {
    const s = await onAction('resume');
    s.engine.answers.resume = refusal('cannot-resume', { reasons: [reason] });
    await s.press('one', RESUME);
    const notice = s.said('notice').replace('Account one', '<name>');
    assert.match(notice, /<name>/);
    assert.match(notice, words);
    assert.deepEqual([notice.includes(RAW), notice.includes('-cap'), s.part('one', 'state'), isOff(s.button('one', RESUME))], [false, false, 'Paused', false]);
  });
}

test('#921 a refused resume says every reason, in the page\'s alert', async () => {
  const s = await onAction('resume');
  s.engine.answers.resume = refusal('cannot-resume', { reasons: REASONS.map(([reason]) => reason) });
  await s.press('one', RESUME);
  for (const [reason, words] of REASONS) assert.match(s.said('notice'), words, reason);
  const notice = s.page.$('[data-testid="accounts-v2-notice"]');
  assert.equal(!!(notice.closest('.alert') || notice.querySelector('.alert')), true, 'the alert style of the page');
});

// ---- Resume while signed out --------------------------------------------------------------------------------------

const noticeButton = (s, name) => s.buttonIn(s.page.$('[data-testid="accounts-v2-notice"]'), name);

async function refusedSignedOut(fields = {}, options = {}) {
  const s = await open([account('one', { ...fields, ...SIGNED_OUT }), account('two')], options);
  s.engine.answers.resume = refusal('cannot-resume', { reasons: ['sign-in-again'] });
  await s.press('one', RESUME);
  assert.notEqual(s.said('notice'), '', 'the refusal is said');
  return s;
}

test('#921 the notice of a signed-out account offers Sign in, after which Resume works', async () => {
  const s = await refusedSignedOut();
  await s.click(noticeButton(s, SIGN_IN));
  assert.deepEqual(s.page.callsTo('termOpen').map(plain), [[{ kind: 'account-sign-in', accountId: 'one', cols: 80, rows: 24 }]]);
  assert.match(s.said('signing-in'), /Account one/);
  await s.closeTerminal();
  await s.engine.elsewhere(() => s.engine.set('one', PAUSED));
  s.engine.answers.resume = null;
  await s.press('one', RESUME);
  assert.deepEqual([s.part('one', 'state'), s.said('notice')], ['Connected', '']);
});

test('#921 the notice offers Claude Console sign-in only for supported API accounts with expired login', async () => {
  const claude = await refusedSignedOut({ ...API, provider: 'claude' });
  assert.ok(noticeButton(claude, SIGN_IN));
  const api = await refusedSignedOut({ ...API, provider: 'codex' });
  assert.equal(!!noticeButton(api, SIGN_IN), false);
  const s = await onAction('resume');
  s.engine.answers.resume = refusal('cannot-resume', { reasons: ['quota'] });
  await s.press('one', RESUME);
  assert.deepEqual([s.said('notice') !== '', !!noticeButton(s, SIGN_IN)], [true, false]);
});

// the engine's answer for a signed-out account on the CLI's default folder whose provider had failed before
test('#921 signed out and provider unavailable together are both said, and Sign in is still offered', async () => {
  const s = await open([account('one', held('paused', 'paused', 'unavailable')), account('two')]);
  s.engine.answers.resume = refusal('cannot-resume', { reasons: ['sign-in-again', 'unavailable'] });
  await s.press('one', RESUME);
  assert.match(s.said('notice'), /signed out/i);
  assert.match(s.said('notice'), /provider is unavailable/i);
  await s.click(noticeButton(s, SIGN_IN));
  assert.deepEqual(s.page.callsTo('termOpen').map(plain), [[{ kind: 'account-sign-in', accountId: 'one', cols: 80, rows: 24 }]]);
});

test('#921 a sign-in terminal that does not open says why for a paused account too', async () => {
  const s = await refusedSignedOut({}, { term: () => { throw new Error('The profile folder cannot be created.'); } });
  await s.click(noticeButton(s, SIGN_IN));
  assert.match(s.said('sign-in-error'), /The profile folder cannot be created\./);
  assert.equal(s.part('one', 'state'), 'Paused');
});

// ---- Rename ----------------------------------------------------------------------------------------------------------

test('#921 Rename opens a dialog with the current name, and Save puts the new one in the list', async () => {
  const s = await open();
  const r = await s.openRename('one');
  assert.equal(r.field.value, 'Account one');
  r.type('Studio');
  await r.press(SAVE);
  assert.deepEqual(s.sent('rename'), [{ revision: 1, accountId: 'one', name: 'Studio' }]);
  assert.deepEqual([r.isOpen(), s.part('one', 'name'), s.onMore('one')], [false, 'Studio', true]);
});

for (const [what, name] of [['an empty name', ''], ['a name with only spaces', '   ']]) {
  test(`#921 ${what} shows its reason beside the field and sends nothing`, async () => {
    const s = await open();
    const r = await s.openRename('one');
    r.type(name);
    await r.press(SAVE);
    const reason = (r.field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((id) => s.page.document.getElementById(id)).filter(isShown).map(textOf).join(' ');
    assert.deepEqual([r.field.getAttribute('aria-invalid'), /name/i.test(reason), r.isOpen(), s.sent('rename').length], ['true', true, true, 0]);
  });
}

test('#921 a name has at most 200 characters', async () => {
  const s = await open();
  const r = await s.openRename('one');
  if (r.field.getAttribute('maxlength') !== '200') { // a field that does not stop the typing refuses the name
    r.type('x'.repeat(201));
    await r.press(SAVE);
    assert.deepEqual([r.field.getAttribute('aria-invalid'), s.sent('rename').length], ['true', 0]);
  }
  r.type('x'.repeat(200));
  await r.press(SAVE);
  assert.deepEqual(s.sent('rename').map((a) => a.name.length), [200]);
});

for (const [what, leave] of /** @type {[string, (s: any, r: any) => Promise<any>][]} */ ([
  ['Save with the name unchanged', (_s, r) => r.press(SAVE)],
  ['Cancel', (_s, r) => { r.type('Studio'); return r.press(CANCEL); }],
  ['Escape', (s, r) => { r.type('Studio'); return s.key('Escape'); }],
])) {
  test(`#921 ${what} closes the rename dialog, sends nothing and gives the focus back to the menu button`, async () => {
    const s = await open();
    const r = await s.openRename('one');
    await leave(s, r);
    assert.deepEqual([r.isOpen(), s.sent('rename').length, s.part('one', 'name'), s.onMore('one')], [false, 0, 'Account one', true]);
  });
}

// ---- Remove ----------------------------------------------------------------------------------------------------------

test('#921 Remove asks first, naming the account and saying that its folder and history stay', async () => {
  const s = await open();
  await s.askRemove('one');
  const asked = textOf(s.page.$('#confirm-modal'));
  for (const word of [/Account one/, /folder/i, /history/i]) assert.match(asked, word);
  assert.equal(s.sent('remove').length, 0);
});

for (const [what, leave] of /** @type {[string, (s: any) => Promise<any>][]} */ ([
  ['Cancel', (s) => s.answer(false)],
  ['Escape', (s) => s.key('Escape')],
])) {
  test(`#921 ${what} on the confirmation sends nothing and gives the focus back to the menu button`, async () => {
    const s = await open();
    await s.askRemove('one');
    await leave(s);
    assert.deepEqual([s.confirming(), s.sent('remove').length, s.ids(), s.onMore('one')], [false, 0, ['one', 'two'], true]);
  });
}

for (const [what, id, left, count, focused] of /** @type {[string, string, string[], string, string][]} */ ([
  ['the first row goes to the next one', 'one', ['two', 'three'], '2 of 2 available', 'two'],
  ['the last row goes to the previous one', 'three', ['one', 'two'], '2 of 2 available', 'two'],
])) {
  test(`#921 a confirmed removal takes the row away, updates the count, and the focus of ${what}`, async () => {
    const s = await open([account('one'), account('two'), account('three')]);
    await s.remove(id);
    assert.deepEqual(s.sent('remove'), [{ revision: 1, accountId: id }]);
    assert.deepEqual([s.ids(), s.said('count'), s.focus().row], [left, count, focused]);
  });
}

test('#921 after the only account is removed the focus goes to Add account', async () => {
  const s = await open([account('one')]);
  await s.remove('one');
  assert.deepEqual([s.ids(), s.focus().name], [[], 'Add account']);
});

for (const [reason, words] of /** @type {[string, RegExp][]} */ ([['live-run', /\brun\b/i], ['exclusive-use', /exclusive use/i]])) {
  test(`#921 a removal refused for ${reason} says why and what to wait for, and changes nothing`, async () => {
    const s = await open();
    s.engine.answers.remove = refusal(reason);
    await s.remove('one');
    const notice = s.said('notice');
    for (const word of [/Account one/, words, /\b(wait|ends?|finish(es)?|expires?|over|until)\b/i]) assert.match(notice, word);
    assert.deepEqual([notice.includes(RAW), /limits/i.test(notice)], [false, false]);
    assert.deepEqual([s.ids(), s.part('one', 'state'), s.onMore('one'), isOff(s.more('one'))], [['one', 'two'], 'Connected', true, false]);
  });
}

// ---- A save in progress -----------------------------------------------------------------------------------------------

for (const action of /** @type {(keyof typeof ACTIONS)[]} */ (['pause', 'resume', 'rename', 'remove'])) {
  test(`#921 while a ${action} is saved its row's buttons are disabled and a second click sends nothing`, async () => {
    const s = await onAction(action);
    const pending = deferred();
    s.engine.answers[action] = () => pending.promise;
    const dialog = await ACTIONS[action].run(s);
    const main = s.button('one', action === 'resume' ? RESUME : PAUSE);
    assert.deepEqual([main, s.more('one')].map(isOff), [true, true]);
    await s.click(main);
    if (dialog?.isOpen()) await dialog.press(SAVE);
    assert.deepEqual(Object.keys(METHODS).map((a) => s.sent(a).length), Object.keys(METHODS).map((a) => (a === action ? 1 : 0)));
    pending.resolve(null);
    await settle(30);
    if (action !== 'remove') assert.deepEqual([s.button('one', action === 'pause' ? RESUME : PAUSE), s.more('one')].map(isOff), [false, false]);
  });

  test(`#921 a ${action} that fails shows the error and can be tried again`, async () => {
    const s = await onAction(action);
    s.engine.answers[action] = () => { throw new Error('accounts/config.json is damaged'); };
    const dialog = await ACTIONS[action].run(s);
    assert.match(told(s, dialog), /accounts\/config\.json is damaged/);
    assert.deepEqual([s.button('one', action === 'resume' ? RESUME : PAUSE), s.more('one')].map(isOff), [false, false]);
    if (dialog?.isOpen()) await dialog.press(CANCEL);
    s.engine.answers[action] = null;
    await ACTIONS[action].run(s);
    assert.deepEqual([s.sent(action).length, s.said('notice')], [2, '']);
  });

  test(`#921 a ${action} on a stale revision reads the list again, says so and is not repeated by itself`, async () => {
    const s = await onAction(action);
    s.engine.revision = 7; // changed in another window, whose event has not arrived
    s.engine.set('two', { name: 'Renamed elsewhere' });
    const dialog = await ACTIONS[action].run(s);
    assert.deepEqual([s.sent(action).length, s.part('two', 'name')], [1, 'Renamed elsewhere']);
    assert.match(told(s, dialog), /changed/i);
    assert.doesNotMatch(told(s, dialog), /\bform\b/i);
    if (dialog?.isOpen()) await dialog.press(CANCEL);
    await ACTIONS[action].run(s);
    assert.deepEqual(s.sent(action).map((a) => a.revision), [1, 7]);
  });
}

// ---- Two windows and a list drawn again ----------------------------------------------------------------------------------

test('#921 what another window changes appears without a reload, with the right button', async () => {
  const s = await open([account('one'), account('two', PAUSED), account('three'), account('four')]);
  await s.engine.elsewhere(() => s.engine.set('one', PAUSED));
  await s.engine.elsewhere(() => s.engine.set('two', account('two')));
  await s.engine.elsewhere(() => s.engine.set('three', { name: 'Studio' }));
  await s.engine.elsewhere(() => s.engine.drop('four'));
  assert.deepEqual([s.ids(), s.has('one', RESUME), s.has('two', PAUSE), s.nameOf(s.more('three')).includes('Studio')], [['one', 'two', 'three'], true, true, true]);
});

test('#921 a list drawn again keeps the open menu, which still acts on its account and gives the focus back', async () => {
  const s = await open();
  await s.openMenu('one');
  await s.engine.elsewhere(() => s.engine.set('two', PAUSED));
  assert.deepEqual([s.part('two', 'state'), !!s.menu()], ['Paused', true]);
  await s.key('Escape');
  assert.deepEqual([!!s.menu(), s.onMore('one')], [false, true]);
  await s.openMenu('one');
  await s.engine.elsewhere(() => s.engine.set('two', account('two')));
  await s.click(s.entries().at(-2)); // Rename (#927)
  assert.equal(s.focus().el?.value, 'Account one');
});

test('#921 a list drawn again keeps the rename dialog, its text and its focus, and the name is saved on the new revision', async () => {
  const s = await open();
  const r = await s.openRename('one');
  r.type('Studio');
  await s.engine.elsewhere(() => s.engine.set('two', PAUSED));
  assert.deepEqual([r.isOpen(), r.field.value, s.focus().el === r.field], [true, 'Studio', true]);
  await r.press(SAVE);
  assert.deepEqual([s.sent('rename').at(-1), s.part('one', 'name')], [{ revision: 2, accountId: 'one', name: 'Studio' }, 'Studio']);
});

for (const [what, show] of /** @type {[string, (s: any) => Promise<() => boolean>][]} */ ([
  ['menu', async (s) => { await s.openMenu('one'); return () => !!s.menu(); }],
  ['rename dialog', async (s) => (await s.openRename('one')).isOpen],
  ['removal confirmation', async (s) => { await s.askRemove('one'); return s.confirming; }],
])) {
  test(`#921 the open ${what} closes when its account is removed in another window, and only then`, async () => {
    const s = await open([account('one'), account('two'), account('three')]);
    const isOpen = await show(s);
    await s.engine.elsewhere(() => s.engine.drop('three'));
    assert.equal(isOpen(), true, 'another account was removed');
    await s.engine.elsewhere(() => s.engine.drop('one'));
    assert.deepEqual([isOpen(), s.ids(), s.sent('rename').length + s.sent('remove').length], [false, ['two'], 0]);
  });
}

// ---- Keyboard and focus ------------------------------------------------------------------------------------------------------

for (const [what, key] of [['Enter', 'Enter'], ['Space', ' ']]) {
  test(`#921 ${what} opens the menu on its first entry, the arrows, Home and End move, and Escape gives the focus back`, async () => {
    const s = await open();
    s.more('one').focus();
    await s.key(key);
    const visited = [s.focus().name];
    for (const move of ['ArrowDown', 'ArrowUp', 'End', 'Home']) { await s.key(move); visited.push(s.focus().name); }
    const ONLY = 'Use only this account'; // #927's entry, the first one
    assert.deepEqual(visited, [ONLY, 'Rename', ONLY, 'Remove', ONLY]);
    await s.key('Escape');
    assert.deepEqual([!!s.menu(), s.onMore('one')], [false, true]);
  });
}

test('#921 after Pause, Resume and a refused Resume the focus stays on the row\'s button', async () => {
  const s = await open();
  s.button('one', PAUSE).focus();
  await s.press('one', PAUSE);
  assert.equal(s.focus().el === s.button('one', RESUME), true, 'after Pause');
  await s.press('one', RESUME);
  assert.equal(s.focus().el === s.button('one', PAUSE), true, 'after Resume');
  await s.press('one', PAUSE);
  s.engine.answers.resume = refusal('cannot-resume', { reasons: ['quota'] });
  await s.press('one', RESUME);
  assert.equal(s.focus().el === s.button('one', RESUME), true, 'after a refused Resume');
});

// ---- What stays the same -------------------------------------------------------------------------------------------------------

test('#921 no action but the removal moves a row', async () => {
  const s = await open([account('one'), account('two'), account('three')]);
  const orders = [];
  await s.press('two', PAUSE);
  orders.push(s.ids());
  await s.press('two', RESUME);
  orders.push(s.ids());
  const r = await s.openRename('two');
  r.type('A name that sorts first');
  await r.press(SAVE);
  orders.push(s.ids());
  await s.remove('two');
  orders.push(s.ids());
  const same = ['one', 'two', 'three'];
  assert.deepEqual(orders, [same, same, same, ['one', 'three']]);
});

test('#921 guard: with the flag off no action is drawn and no accounts channel is called', async () => {
  const s = await open(undefined, { on: false });
  const called = ['listAccounts', 'nextRunAccount', ...Object.values(METHODS)].filter((method) => s.page.callsTo(method).length);
  assert.deepEqual([s.ids(), s.said('notice'), called], [[], '', []]);
});

// ---- Brazilian Portuguese --------------------------------------------------------------------------------------------------------

const ENGLISH = /settings\.accounts|\b(accounts?|balance|cancel|cap|changed|check(ing)?|daily|enter|exclusive|folder|history|limits?|minimum|monthly|more|name|pause|provider|quota|remove|rename|resume|save|session|sign|the|unavailable|unknown|wait|weekly)\b/i;

test('#921 in Brazilian Portuguese the actions, the menu, the dialogs and the notices are translated', async () => {
  const s = await open([account('one', { name: 'Equipe', ...PAUSED }), account('two', { name: 'Pessoal' })], { lang: 'pt-BR' });
  const texts = [];
  for (const id of ['one', 'two']) for (const b of Array.from(s.row(id).querySelectorAll('button'))) texts.push(s.nameOf(b));
  assert.equal(texts.length >= 4, true, 'at least two buttons in each row'); // the expander of #922 is one more
  await s.openMenu('two');
  texts.push(...s.entries().map(s.nameOf));
  await s.click(s.entries().at(-2)); // Rename (#927)
  const { el: field } = s.focus();
  s.page.dom.type(field, ' ');
  const dialog = field.closest('[role="dialog"]');
  const form = field.closest('form');
  if (form) form.requestSubmit();
  else await s.click(s.buttonIn(dialog, /^salvar/i));
  await settle(30);
  texts.push(textOf(dialog));
  await s.key('Escape');
  await s.askRemove('two');
  // the shared modal's own Cancel is translated with the page's static markup, which this harness does not draw again
  for (const part of ['#confirm-title', '#confirm-message', '#btn-confirm-yes']) texts.push(textOf(s.page.$(part)));
  const refusals = /** @type {[string, any][]} */ ([['remove', refusal('live-run')], ['remove', refusal('exclusive-use')], ['remove', refusal('stale-revision')]]);
  for (const [i, [action, answer]] of refusals.entries()) {
    if (i) await s.askRemove('two');
    s.engine.answers[action] = answer;
    await s.answer(true);
    texts.push(s.said('notice'));
  }
  const checked = deferred();
  s.engine.answers.resume = () => checked.promise;
  const resume = Array.from(s.row('one').querySelectorAll('button')).find((b) => b.getAttribute('aria-haspopup') !== 'menu' && b.getAttribute('aria-expanded') === null);
  await s.click(resume);
  texts.push(textOf(s.row('one')));
  checked.resolve(refusal('cannot-resume', { reasons: REASONS.map(([reason]) => reason) }));
  await settle(30);
  texts.push(s.said('notice'));
  for (const text of texts) {
    assert.notEqual(text, '');
    assert.doesNotMatch(text, ENGLISH);
  }
});
