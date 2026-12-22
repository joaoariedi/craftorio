// #607: the full-screen project import is everybody's, so the switch that #606 kept in Settings › Advanced (Developer mode
// only) is gone. On the whole page (agent-chat-page-harness.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('../agent-chat-page-harness');

test('#607 Settings has no switch for the new import, also in Developer mode', { timeout: 30000 }, async () => {
  const page = await loadPage({ api: { getSettings: async () => ({ setupDone: true, developerMode: true, language: { interface: 'en' } }) } });
  page.run("showView('settings')");
  await settle(20);
  assert.equal(!!page.$('[data-testid="settings-developer-mode"]'), true, 'Settings is drawn');
  assert.equal(page.document.querySelectorAll('[data-testid="settings-new-project-import-row"], [data-setting="newProjectImport"]').length, 0);
});
