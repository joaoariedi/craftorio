// How a page test loads the page (#242): what renderer-app-harness.js's pageScripts / scriptFile / loadApp give.
// The page's own lists (scripts, stylesheets, owners) are generated and checked by npm run check, not here (#661).

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { loadApp, pageScripts, scriptFile } = require('../renderer-app-harness');
const ROOT = path.join(__dirname, '..', '..', '..', '..');

// #661: the page's lists (scripts, stylesheets, module order, web page = desktop page + api-http.js) are generated: the
// `generated` rule of npm run check (scripts/generated-files.js, docs --check) rewrites both pages and refuses a
// difference; which module owns each script is the `front-modules` rule's (scripts/front-modules.js). Counts of them
// are not a test.

test('#242 pageScripts lists the own scripts in page order, layer prefixes dropped, vendor files and api-http.js left out', () => {
  const names = pageScripts();
  assert.equal(names.length, new Set(names).size, 'no script twice');
  assert.ok(names.length > 0);
  assert.equal(names.includes('toast.js'), true);
  assert.equal(names.includes('app.js'), true);
  assert.equal(names.includes('views/backlog/backlog.js'), true);
  assert.equal(names.includes('api-http.js'), false);
  assert.equal(names.some((n) => n.includes('node_modules/')), false);
});

test('#242 scriptFile resolves a page-relative name to the file of its package or front', () => {
  const rel = (name) => path.relative(ROOT, scriptFile(name)).split(path.sep).join('/');
  assert.equal(rel('toast.js'), 'packages/ui-kit/toast.js');
  assert.equal(rel('views/backlog/backlog.js'), 'fronts/build/views/backlog/backlog.js');
  assert.equal(rel('views/discovery/discovery.js'), 'fronts/plan/views/discovery/discovery.js');
  assert.equal(scriptFile('no-such-script.js'), undefined);
});

test('#242 loadApp with no options runs the whole page without errors and registers the views', () => {
  const app = loadApp();
  assert.equal(app.errors.length, 0, app.errors.map((e) => `${e.script}: ${e.message}`).join('\n'));
  const views = [...app.defs.keys()];
  for (const view of ['setup', 'settings', 'run', 'backlog', 'docs', 'mockups']) assert.ok(views.includes(view), `${view} is registered`);
  assert.equal(app.run('typeof showToast'), 'function');
});

test('#242 loadApp({ fronts }) keeps the scripts outside the fronts and only the named fronts\' views', () => {
  const app = loadApp({ fronts: ['build'] });
  assert.equal(app.errors.length, 0, app.errors.map((e) => `${e.script}: ${e.message}`).join('\n'));
  const views = [...app.defs.keys()];
  assert.ok(views.includes('backlog') && views.includes('setup'), 'the build front\'s views and the shell\'s');
  assert.equal(views.includes('discovery'), false, 'no view of a front that was not named');
});

test('#242 loadApp({ only }) runs only the scripts the filter keeps: no screen scripts leaves the setup view and the kit', () => {
  const app = loadApp({ only: (name) => !name.startsWith('views/') });
  assert.equal(app.errors.length, 0, app.errors.map((e) => `${e.script}: ${e.message}`).join('\n'));
  assert.deepEqual([...app.defs.keys()], ['setup']);
  assert.equal(app.run('typeof showToast'), 'function');
});
