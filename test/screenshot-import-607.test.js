// #607: the screenshot view of the project import (scripts/screenshot/views/onboarding.js). Each mode named after a question
// needs a repository whose import asks it: what its readings say (packages/engine/domains/project/import-readings.js) goes
// through the import's rules, as the app does. The controls the view drives exist in the import's files. Plain Node: no
// Electron window is opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');

const ROOT = path.join(__dirname, '..');
const view = require('../scripts/screenshot/views/onboarding');
const { READINGS, read } = require('@craftorio/engine/domains/project/import-readings');
const ImportRules = require('@craftorio/shared/import-rules');

async function asked(t, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-view-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const folder = fileURLToPath(view.repositoryFor(mode, dir));
  const facts = {};
  for (const id of READINGS) for (const f of (await read(id, { folder })).facts) facts[f.key] = f.value;
  const recs = ImportRules.recommend({ ...facts, remote: 'platform' }, {});
  return Object.keys(recs).filter((id) => recs[id].asked);
}

const QUESTIONS = ['ai_merge', 'ask_first', 'changes', 'delivery', 'test_environment', 'when_release'];
for (const mode of QUESTIONS) {
  test(`--view onboarding --mode ${mode}: its repository is asked that question`, async (t) => {
    assert.equal((await asked(t, mode)).includes(mode), true);
  });
}

test('the import\'s screens are modes of the view', () => {
  const { IMPORT_STEPS } = require('@craftorio/shared/onboarding-model');
  // source is asked only of a folder with an address of its own; push only with a remote server's address (a file://
  // import has none)
  const unreachable = ['push', 'source'];
  assert.deepEqual(IMPORT_STEPS.filter((step) => !unreachable.includes(step) && !view.modes.includes(step)), []);
});

test('the onboarding views drive controls the app has, none of the dialog before the import', () => {
  const app = fs.readFileSync(path.join(ROOT, 'apps/web/renderer/index.html'), 'utf8') + '\n' + ['fronts/build/views/projects', 'packages/ui-kit', 'packages/ui-kit/views/dashboard']
    .flatMap((dir) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(ROOT, dir, f), 'utf8'))).join('\n');
  const missing = ['onboarding', 'onboarding-finish'].flatMap((name) => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'screenshot', 'views', `${name}.js`), 'utf8');
    const ids = [...src.matchAll(/data-testid="([\w-]+)"/g), ...src.matchAll(/(?:\bat|enabled)\('([\w-]+)'\)/g), ...src.matchAll(/pressOn\(page, '([\w-]+)'/g)].map((m) => m[1]);
    // project-wizard: the dialog of an app captured with --ref
    return ids.filter((id) => id !== 'project-wizard' && !app.includes(id));
  });
  assert.deepEqual(missing, []);
});
