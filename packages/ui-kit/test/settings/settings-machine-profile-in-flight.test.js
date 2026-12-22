// #1033 Settings › Execution › Concurrent runs (packages/ui-kit/views/settings/settings.js): one settings:machineProfile
// request open at a time in a window. Settings opened again meanwhile shares it; a save meanwhile asks once more when it
// ends, so the screen ends with the saved values; a failed request does not stop the next one.
// As in renderer-settings-memory-guard-129.test.js, the functions are pulled out of the source and run in a vm sandbox
// against a minimal fake DOM; api.machineProfile answers when the test says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { setImmediate: turn } = require('node:timers/promises');

const { settingsSource, t: text } = require('../settings-source-329');

function fakeEl() {
  return { textContent: '', value: '', checked: false, dataset: {}, className: '', classList: { toggle() {} } };
}

function settingsScreen() {
  const src = settingsSource();
  const pick = (re) => { const found = re.exec(src)?.[0]; assert.ok(found, `${re} not found in settings.js`); return found; };
  const code = [
    pick(/let machineProfileOpen = null;/),
    pick(/let machineProfileNext = null;/),
    pick(/let machineProfileSaves = 0;/),
    ...['readMachineProfile', 'machineLineText', 'renderConcurrency', 'saveMachineProfile'].map((name) => pick(new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))),
  ].join('\n');
  const els = new Map();
  const asked = []; // the requests, in order: { answer(runs), fail() }
  const state = { settings: { concurrentRuns: { enabled: true, max: 2 } } };
  let open = 0;
  let most = 0;
  const sandbox = {
    state,
    t: text,
    I18n: require('@craftorio/shared/i18n'),
    $: (sel) => els.get(sel) || els.set(sel, fakeEl()).get(sel),
    document: { querySelectorAll: () => [] },
    renderHeader() {},
    api: {
      setSettings: async (patch) => ({ ...state.settings, ...patch }),
      machineProfile: () => new Promise((resolve, reject) => {
        most = Math.max(most, ++open);
        asked.push({
          answer: (concurrentRuns) => { open--; resolve({ state: 'manual', concurrentRuns, testWorkers: 1, line: '', suggestion: null }); },
          fail: () => { open--; reject(new Error('the engine went away')); },
        });
      }),
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return {
    asked,
    most: () => most,
    shown: () => sandbox.$('#set-cr-max').value,
    open: () => sandbox.renderConcurrency(),
    save: (max) => sandbox.saveMachineProfile({ concurrentRuns: { enabled: true, max } }),
  };
}

test('#1033 Settings opened again during a request shares it; opened after it, asks again', async () => {
  const screen = settingsScreen();
  const visits = [screen.open(), screen.open(), screen.open()];
  assert.equal(screen.asked.length, 1);
  screen.asked[0].answer(3);
  await Promise.all(visits);
  assert.equal(screen.shown(), 3);

  const later = screen.open();
  assert.equal(screen.asked.length, 2);
  screen.asked[1].answer(4);
  await later;
  assert.equal(screen.shown(), 4);
});

test('#1033 saves during a request cause one new request after it, and the screen ends with the saved values', async () => {
  const screen = settingsScreen();
  const visit = screen.open();
  const saves = [screen.save(5), screen.save(6)];
  await turn();
  assert.equal(screen.asked.length, 1, 'not asked while one is open');
  const reopened = screen.open();
  screen.asked[0].answer(2); // read before the saves
  await visit;
  await turn();
  assert.equal(screen.asked.length, 2, 'one for both saves and the visit after them');
  assert.notEqual(screen.shown(), 2, 'the values from before the saves are not drawn');
  screen.asked[1].answer(6);
  await Promise.all([...saves, reopened]);
  assert.equal(screen.shown(), 6);
  assert.deepEqual([screen.asked.length, screen.most()], [2, 1]);
});

test('#1033 a save during the request another save caused asks once more', async () => {
  const screen = settingsScreen();
  const first = screen.save(5);
  await turn();
  const second = screen.save(7);
  await turn();
  screen.asked[0].answer(5);
  await turn();
  screen.asked[1].answer(7);
  await Promise.all([first, second]);
  assert.equal(screen.shown(), 7);
  assert.deepEqual([screen.asked.length, screen.most()], [2, 1]);
});

test('#1033 a failed request does not block the next one, opened or saved', async () => {
  const screen = settingsScreen();
  const visit = screen.open();
  const save = screen.save(5);
  await turn();
  screen.asked[0].fail();
  await visit;
  await turn();
  screen.asked[1].fail();
  await save;
  const again = screen.open();
  assert.equal(screen.asked.length, 3);
  screen.asked[2].answer(5);
  await again;
  assert.equal(screen.shown(), 5);
});
