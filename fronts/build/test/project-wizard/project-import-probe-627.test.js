// #627 (internals): Activate starts from the project's record as saved now: a probe of a project of today that adjusts its
// test command while the import's questions are open is not written over (project-import-summary.js activate).
// Seam: the import on the whole page (project-import-607-page.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('./project-import-607-page');

test('#627 a command a probe adjusted while the questions were open stays after Activate', async () => {
  const page = await I.toSummary({ project: { runDefaults: { test_command: 'npm test', check_command: 'npm run lint' } } });
  page.record.project.runDefaults = { ...page.record.project.runDefaults, test_command: 'make test' };
  await I.activate(page);
  const { test_command, check_command } = I.savedPatch(page).runDefaults;
  assert.deepEqual([test_command, check_command], ['make test', 'npm run lint']);
});
