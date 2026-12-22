// #627 (internals): saving the project's settings never writes back a command a probe, or its Undo, changed after the
// form was drawn (fronts/analyser/views/project/project-settings.js defaultsNow); a command edited in the form wins.
// Harness: packages/ui-kit/test/renderer-app-harness.js (as project-settings-checks-50.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');

const project = (runDefaults) => ({ id: 'p1', name: 'Shop', description: '', repo: '', folder: 'C:/p/shop', exists: true, isGit: true, runDefaults });

// opens the settings with `opened`, the engine's record becomes `now`, then Save with what the form holds
async function saved(opened, now, { checks = opened.check_command, listed = null } = {}) {
  const updates = [];
  let record = project(opened);
  let list = async () => [record];
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      getSettings: async () => ({ setupDone: true }),
      listProjects: () => list(),
      updateProject: async (id, patch) => { updates.push(JSON.parse(JSON.stringify(patch))); return { ...record, ...patch }; },
    },
  });
  await app.boot();
  app.run("showView('projects')");
  await app.settle(10);
  app.run("window.Actions.call('openProject', 'p1', { settings: true })");
  await app.settle(20);
  record = project(now);
  if (listed) list = listed;
  Object.assign(app.el('#ps-name'), { value: 'Shop' });
  Object.assign(app.el('#ps-folder'), { value: 'C:/p/shop' });
  Object.assign(app.el('#ps-description'), { value: 'A new description' });
  app.el('#ps-checks-on').checked = true;
  app.el('#ps-checks').value = checks;
  await app.el('#ps-form').onsubmit({ preventDefault() {} });
  await app.settle(20);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].description, 'A new description');
  return updates[0].runDefaults;
}

const SAID = { test_command: 'npm test', check_command: 'npm run lint', e2e_command: 'npm run e2e' };
const SEEN = { test_command: 'make test', check_command: 'make lint', e2e_command: 'npm run e2e' };
const commands = ({ test_command, check_command, e2e_command }) => ({ test_command, check_command, e2e_command });

test('#627 a probe that ended while the settings were open: Save keeps both commands it adjusted', async () => {
  assert.deepEqual(commands(await saved(SAID, SEEN)), SEEN);
});

test('#627 an adjustment undone while the settings were open: Save keeps the command restored', async () => {
  assert.deepEqual(commands(await saved(SEEN, SAID)), SAID);
});

test('#627 the checks edited in the form win over the adjusted ones', async () => {
  assert.deepEqual(commands(await saved(SAID, SEEN, { checks: 'npm run mine' })), { ...SEEN, check_command: 'npm run mine' });
});

test('#627 a list that cannot be read: Save goes on from the record the page holds', async () => {
  const listed = async () => { throw new Error('offline'); };
  assert.deepEqual(commands(await saved(SAID, SEEN, { listed })), SAID);
});
