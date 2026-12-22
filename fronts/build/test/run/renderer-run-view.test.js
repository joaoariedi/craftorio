// packages/ui-kit/app.js: the remembered Chat / Details run view (#80) and the friendly error for a
// channel the running main process doesn't have (#83). It runs only inside the Electron renderer
// (document, window.api), so these pure helpers are pulled out of the source and evaluated in a
// sandbox, the way test/renderer-run-summary.test.js checks app.js as a seam.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
// a page file by its page-relative name, in whichever layer holds it (the UI kit, a front, the page folder)
const pageFileOf = (rel) => require('../../../../scripts/source-tree').pageFile(path.join(__dirname, '..', '..', '..', '..'), rel);
const vm = require('vm');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox.js');

const src = ['dom.js', 'page-state.js', 'view-registry.js', 'app.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'packages', 'ui-kit', f), 'utf8')).join('\n');
const runSrc = fs.readFileSync(pageFileOf('views/run/run.js'), 'utf8');

function loadHelpers({ runs = new Map(), runView = 'details' } = {}) {
  const runViewKey = /const RUN_VIEW_KEY = [^\n]+;/.exec(src)[0];
  const needsRestart = /const NEEDS_RESTART = [^\n]+;/.exec(src)[0];
  const missingChannel = /const missingChannel = [^\n]+;/.exec(src)[0];
  const errMsg = /const errMsg = \(e\) => \{[\s\S]*?\n\};/.exec(src)[0];
  const isRunLive = /const isRunLive = [^\n]+;/.exec(src)[0];
  const selectRun = /function selectRun\(runId, \{ open = true \} = \{\}\) \{[\s\S]*?\n\}/.exec(src)[0];
  const openGateOf = /function openGateOf\(runId\) \{[\s\S]*?\n\}/.exec(src)[0];
  const setRunView = /function setRunView\(view\) \{[\s\S]*?\n\}/.exec(src)[0];
  const showRun = /function showRun\([\s\S]*?\n\}/.exec(src)[0];
  for (const [name, code] of Object.entries({ runViewKey, needsRestart, missingChannel, errMsg, isRunLive, selectRun, setRunView, showRun })) {
    assert.ok(code, `${name} not found in app.js: the source moved`);
  }

  const calls = { showView: [], showRunInList: [], openRunChat: [], openPastRun: [], showCodeBanner: 0, gateFocus: [] };
  const storage = new Map();
  const sandbox = {
    state: { runs, runId: null, runView },
    localStorage: {
      setItem: (k, v) => storage.set(k, v),
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    },
    showView: (v) => calls.showView.push(v),
    showRunInList: (id) => calls.showRunInList.push(id),
    openPastRun: (id) => calls.openPastRun.push(id),
    scheduleRender: () => {},
  };
  sandbox.window = sandbox;
  sandbox.window.focusRunGate = () => calls.gateFocus.push(sandbox.state.runId);
  sandbox.window.openRunChat = (arg) => calls.openRunChat.push(arg);
  sandbox.window.showCodeBanner = () => { calls.showCodeBanner += 1; };
  vm.createContext(withI18n(sandbox));
  vm.runInContext(
    `${runViewKey}\n${needsRestart}\n${missingChannel}\n${errMsg}\n${isRunLive}\n${selectRun}\n${openGateOf}\n${setRunView}\n${showRun}\n`
    + 'this.helpers = { NEEDS_RESTART, missingChannel, errMsg, selectRun, openGateOf, setRunView, showRun };',
    sandbox,
  );
  return { helpers: sandbox.helpers, calls, state: sandbox.state, storage };
}

test('missingChannel: recognizes the IPC, HTTP and undefined-method shapes of "this channel does not exist"', () => {
  const { helpers } = loadHelpers();
  assert.equal(helpers.missingChannel("No handler registered for 'app:codeVersion'"), true);
  assert.equal(helpers.missingChannel('Unknown channel: app:codeVersion'), true);
  assert.equal(helpers.missingChannel('api.codeVersion is not a function'), true);
  assert.equal(helpers.missingChannel('Workflow file not found'), false);
});

test('errMsg: a missing channel becomes the friendly restart message and shows the code banner', () => {
  const { helpers, calls } = loadHelpers();
  const msg = helpers.errMsg(new Error("Error invoking remote method 'run:start': Error: No handler registered for 'run:start'"));
  assert.equal(msg, helpers.NEEDS_RESTART);
  assert.equal(calls.showCodeBanner, 1);
});

test('errMsg: an ordinary error drops the IPC "Error invoking remote method" wrapper, and never shows the banner', () => {
  const { helpers, calls } = loadHelpers();
  const msg = helpers.errMsg(new Error("Error invoking remote method 'run:start': Error: Workflow file not found"));
  assert.equal(msg, 'Workflow file not found');
  assert.equal(calls.showCodeBanner, 0);
});

test('setRunView: remembers the choice on state and in localStorage; an invalid value falls back to details', () => {
  const { helpers, state, storage } = loadHelpers();
  helpers.setRunView('chat');
  assert.equal(state.runView, 'chat');
  assert.equal(storage.get('craftorio.runView'), 'chat');
  helpers.setRunView('nonsense');
  assert.equal(state.runView, 'details');
});

test('showRun: with Details remembered, a run the window is following opens the Run screen', () => {
  const runs = new Map([['r1', { run: { status: 'success', workflow: 'w' } }]]);
  const { helpers, calls, state } = loadHelpers({ runs, runView: 'details' });
  helpers.showRun('r1');
  assert.deepEqual(calls.showView, ['run']);
  assert.equal(state.runId, 'r1');
});

test('showRun: with Chat remembered, it opens the run chat instead of the Run screen', () => {
  const runs = new Map([['r1', { run: { status: 'running', workflow: 'sd' } }]]);
  const { helpers, calls } = loadHelpers({ runs, runView: 'chat' });
  helpers.showRun('r1', { workflow: 'override' });
  assert.deepEqual(calls.showView, []);
  assert.equal(calls.openRunChat.length, 1);
  // spread into a plain object: the sandbox's Object is a different realm than assert's
  assert.deepEqual({ ...calls.openRunChat[0] }, { runId: 'r1', workflow: 'override', running: true });
});

test('showRun: a past run this window is not tracking opens in Details, rebuilt from its recorded events (openPastRun)', () => {
  const { helpers, calls } = loadHelpers({ runs: new Map(), runView: 'details' });
  helpers.showRun('old-run');
  assert.deepEqual(calls.openPastRun, ['old-run']);
  assert.deepEqual(calls.showRunInList, []);
  assert.deepEqual(calls.showView, []);
});

// #154: render() draws the Run screen (renderRunScreen, views/run/run.js) only while it shows;
// every other screen renders itself from its own events/state, not from app.js's render().
test('render(): calls renderRunScreen() only while state.view is "run"', () => {
  const render = /function render\(\) \{[\s\S]*?\n\}/.exec(src)[0];
  assert.match(render, /renderHeader\(\);/);
  assert.match(render, /if \(state\.view === 'run'\) window\.renderRunScreen\?\.\(\);/, 'when the Run screen is shipped (#579)');
});

// #154: scheduling the Run screen's render used to be app.js's showView special-casing
// `view === 'run'`; now it is views/run/run.js's own registerView show() hook, called the same
// way every other screen's is (viewRegistry.get(view)?.show?.()).
test("views/run/run.js: registerView's show() schedules a render", () => {
  let registered = null;
  let calls = 0;
  const sandbox = { registerView: (def) => { registered = def; }, scheduleRender: () => { calls += 1; }, window: {}, document: {} };
  vm.createContext(withI18n(sandbox));
  vm.runInContext(runSrc, sandbox);
  assert.equal(registered?.id, 'run');
  assert.equal(typeof registered.show, 'function');
  registered.show();
  assert.equal(calls, 1);
});

// #160: the Events/Details view's renderItem() labels a sub-agent (Agent/Task) tool call with its
// type and description; an ordinary tool call keeps the plain "tool · <name>" label.
function renderToolCall(item) {
  const subagentLabel = /function subagentLabel\(item\) \{[\s\S]*?\n\}/.exec(runSrc)[0];
  const renderItem = /function renderItem\(sid, turn, item, i\) \{[\s\S]*?\n\}/.exec(runSrc)[0];
  assert.ok(subagentLabel && renderItem, 'subagentLabel/renderItem not found in run.js: the source moved');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sandbox = { esc };
  vm.createContext(withI18n(sandbox));
  vm.runInContext(`${subagentLabel}\n${renderItem}\nthis.renderItem = renderItem;`, sandbox);
  return sandbox.renderItem('s1', 1, item, 0);
}

test('run view renderItem: a Task/Agent tool call is labelled with its sub-agent type and description', () => {
  const html = renderToolCall({ kind: 'tool_call', name: 'Task', input: { subagent_type: 'Explore', description: 'Map the login flow' } });
  assert.match(html, /tool · Task · sub-agent Explore: Map the login flow/);
});

test('run view renderItem: a Task/Agent call with no subagent_type falls back to "general-purpose"', () => {
  const html = renderToolCall({ kind: 'tool_call', name: 'Agent', input: { description: 'Summarize the failing suite' } });
  assert.match(html, /tool · Agent · sub-agent general-purpose: Summarize the failing suite/);
});

test('run view renderItem: an ordinary tool call keeps the plain "tool · <name>" label, no sub-agent suffix', () => {
  const html = renderToolCall({ kind: 'tool_call', name: 'Bash', input: { command: 'npm test' } });
  assert.match(html, /tool · Bash<\/div>/);
  assert.doesNotMatch(html, /sub-agent/);
});

test('selectRun: opening honours the remembered view; not opening only updates the top bar', () => {
  const runs = new Map([['r1', { run: { status: 'running', workflow: 'w' } }]]);
  const { helpers, calls, state } = loadHelpers({ runs, runView: 'chat' });
  helpers.selectRun('r1', { open: false });
  assert.equal(state.runId, 'r1');
  assert.deepEqual(calls.openRunChat, []);
  helpers.selectRun('r1');
  assert.equal(calls.openRunChat.length, 1);
  assert.deepEqual({ ...calls.openRunChat[0] }, { runId: 'r1', workflow: 'w', running: true });
});

test('A saved chat preference migrates to Overview and opening a gate focuses the right run', () => {
  const store = new Map([['craftorio.runView', 'chat']]);
  const pageState = fs.readFileSync(path.join(__dirname, '../../../../packages/ui-kit/page-state.js'), 'utf8');
  const initial = vm.runInNewContext(pageState + '\nstate.runView', {
    localStorage: { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) },
  });
  assert.equal(initial, 'details');
  assert.equal(store.get('craftorio.runView'), 'details');
  const runs = new Map([['r1', { run: { status: 'running' } }]]);
  const { helpers, calls, state } = loadHelpers({ runs, runView: initial });
  helpers.showRun('r1');
  assert.equal(state.tab, 'summary');
  state.runView = 'chat';
  helpers.openGateOf('r1');
  assert.deepEqual(calls.openRunChat, []);
  assert.deepEqual(calls.gateFocus, ['r1']);
  assert.deepEqual(calls.showView, ['run', 'run']);
});
