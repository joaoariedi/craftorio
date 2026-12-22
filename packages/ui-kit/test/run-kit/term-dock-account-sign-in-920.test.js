// #920 acceptance (written before the code): an account's sign-in in the terminal dock (packages/ui-kit/term-dock.js).
// Seam: the page's openTerminal action and the dock's own tabs and buttons, in the whole page (agent-chat-page-harness.js)
// with a fake xterm and fake answers of the engine.
// The contract this file pins (assumption): the screen opens it with
//   { kind: 'account-sign-in', sessionId: <account id>, label: <account name>, open(cols, rows) }.
// One tab per account, whatever the current run; the pop-out button is disabled on it, as for the supervisor.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('../agent-chat-page-harness');

class FakeTerminal {
  constructor(options) { this.options = { ...options }; this.cols = 80; this.rows = 24; }
  loadAddon() {} open() {} onData() {} onResize() {} attachCustomKeyEventHandler() {} focus() {} write() {} dispose() {}
  hasSelection() { return false; }
}

async function openDock() {
  const page = await loadPage({ api: { termKill: async () => true, termOpen: async () => ({ id: 'live-1' }) } });
  page.sandbox.Terminal = FakeTerminal;
  const opened = []; // the account of each terminal started
  const run = async (request) => { await page.sandbox.Actions.call('openTerminal', request); await settle(); };
  return {
    opened,
    run,
    signIn: (id) => run({ kind: 'account-sign-in', sessionId: id, label: `Account ${id}`, open: async () => { opened.push(id); return { id: `pty-${opened.length}` }; } }),
    showRun: (id) => page.run(`state.runs.set('${id}', Object.assign(newRunView(), { run: { id: '${id}' } })); state.runId = '${id}';`),
    exits: async (id) => { for (const fn of page.handlers.onTermExit || []) fn({ id, exitCode: 0 }); await settle(); },
    tabs: () => page.document.querySelectorAll('#term-tabs .term-tab').length,
    active: () => page.$('#term-tabs .term-tab.active .term-title')?.textContent ?? '',
    popOutDisabled: () => page.$('#btn-term-popout').disabled === true,
  };
}

test('#920 the sign-in of an account reuses its open tab, also after another run is selected', async () => {
  const dock = await openDock();
  await dock.signIn('work');
  await dock.signIn('home');
  dock.showRun('r-2');
  await dock.signIn('work');
  assert.deepEqual([dock.opened, dock.tabs()], [['work', 'home'], 2]);
  assert.match(dock.active(), /Account work/);
});

test('#920 the tab of a sign-in keeps the account\'s name when the engine answers the command as the title', async () => {
  const dock = await openDock();
  await dock.run({ kind: 'account-sign-in', sessionId: 'work', label: 'Account work', open: async () => ({ id: 'pty-1', title: 'codex login' }) });
  assert.match(dock.active(), /Account work/);
});

test('#920 a sign-in whose terminal ended starts again in one tab, also after another run is selected', async () => {
  const dock = await openDock();
  await dock.signIn('work');
  await dock.exits('pty-1');
  dock.showRun('r-2');
  await dock.signIn('work');
  assert.deepEqual([dock.opened, dock.tabs()], [['work', 'work'], 1]);
});

test('#920 the pop-out button is disabled on a sign-in tab only', async () => {
  const dock = await openDock();
  await dock.signIn('work');
  assert.equal(dock.popOutDisabled(), true);
  await dock.run({ kind: 'live', sessionId: 'writer', runId: 'r-1', label: 'writer' });
  assert.equal(dock.popOutDisabled(), false);
});
