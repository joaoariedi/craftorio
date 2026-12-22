// #576: in doubt, `route: auto` takes the full path. Acceptance tests written before the code, for an
// issue of complexity 1 in the bundled Feature workflow:
// - with no UI folder known the run starts on the full path and says so;
// - a change to a page made on the server, or to a script that pages load, goes back to the full path;
// - a script no page loads, and this repository's engine, keep the light path;
// - a .php file that outputs no markup does not ask for screenshots.
// Seams: the run's decision at its start and after develop (engine/run/setup.js, on a run whose
// checkout is the fixture's folder), read through the `light_path` filter and develop's own `when:`.
require('../../domains/run').useRunComposition(); // #499: the run's methods come with its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { WorkflowRun, evalExpr, loadWorkflow } = require('../../engine/workflow');
const { runDefaultsWith } = require('../../domains/project/project-run-defaults');
const {
  EJS_APP,
  GLOBAL_SCRIPTS_SITE,
  PAGES_FOLDER_SITE,
  PHP_LIBRARY,
  PHP_SITE,
  project,
} = require('../helpers/site-fixtures-576');

const REPO = path.join(__dirname, '..', '..', '..', '..');
const FEATURE = path.join(REPO, 'workflows', 'feature.yaml');
const develop = loadWorkflow(FEATURE).steps.find((s) => s.id === 'develop');
const toScreenshots = develop.transitions.filter((tr) => tr.goto === 'developer_screenshots' && /ui_files/.test(tr.when || ''));

// a Feature run of complexity 1 in `dir`, with the project's own defaults, before its first step
function startRun(dir, inputs = {}) {
  const { screenshots, ui_folders: folders } = runDefaultsWith({ project: { folder: dir } });
  const run = Object.create(WorkflowRun.prototype);
  Object.assign(run, { wf: loadWorkflow(FEATURE), machine: { simulated: true }, notices: [], emitEvent: () => {} });
  run.inputs = run.resolveInputs({ task: 'Small change', repo_path: dir, complexity: 1, screenshots, ui_folders: folders, ...inputs });
  run.ctx = { inputs: run.inputs, worktree_dir: dir, vars: {}, steps: {} };
  return run;
}

const onLightPath = (run) => Boolean(evalExpr('inputs | light_path(vars)', run.ctx));

// the run after develop committed these files, and where develop's transitions then lead
function afterDevelop(run, files) {
  const output = { committed: true, screenshots: [], files_changed: files, issues: [] };
  run.ctx.steps = { develop: { output } };
  run.decideAfterStep('develop', output);
  const scope = { ...run.ctx, output, previous_step: 'develop' };
  return { light: onLightPath(run), screenshots: toScreenshots.some((tr) => Boolean(evalExpr(tr.when, scope))) };
}

// ---- no UI folder known ---------------------------------------------------------------------------

test('#576 with no UI folder known the run starts on the full path, and says so', (t) => {
  const run = startRun(project(t, { 'README.md': '# New\n' }));
  assert.deepEqual(run.inputs.ui_folders, []);
  assert.equal(onLightPath(run), false);
  assert.match(run.notices.map((n) => n.message).join('\n'), /^full path.*UI folder/im);
});

test('#576 with no UI folder known, route: light still forces the light path', (t) => {
  assert.equal(onLightPath(startRun(project(t, { 'README.md': '# New\n' }), { route: 'light' })), true);
});

// ---- pages made on the server, scripts that pages load ----------------------------------------------

test('#576 a PHP site: a change to admin/users.php takes the full path, with its screenshots', (t) => {
  assert.deepEqual(afterDevelop(startRun(project(t, PHP_SITE)), ['admin/users.php']), { light: false, screenshots: true });
});

test('#576 a site with global scripts: a change to js/cart.js takes the full path, with its screenshots', (t) => {
  assert.deepEqual(afterDevelop(startRun(project(t, GLOBAL_SCRIPTS_SITE)), ['js/cart.js']), { light: false, screenshots: true });
});

test('#576 pages in a folder of their own: a script outside it that they load takes the full path', (t) => {
  assert.equal(afterDevelop(startRun(project(t, PAGES_FOLDER_SITE)), ['js/shop.js']).light, false);
});

test('#576 Express with EJS: a script the views load from public/ takes the full path', (t) => {
  assert.equal(afterDevelop(startRun(project(t, EJS_APP)), ['public/js/app.js']).light, false);
});

// ---- what must not change ---------------------------------------------------------------------------

test('#576 a script that no page loads keeps the light path', (t) => {
  assert.equal(afterDevelop(startRun(project(t, PAGES_FOLDER_SITE)), ['tools/seed.js']).light, true);
});

test('#576 a PHP site: a change to a library that outputs no markup asks for no screenshots', (t) => {
  const run = startRun(project(t, PHP_SITE), { route: 'full' });
  assert.equal(afterDevelop(run, ['lib/db.php']).screenshots, false);
});

test('#576 this repository: an engine change keeps the light path, a screen change takes the full one', () => {
  const { kinds } = yaml.load(fs.readFileSync(path.join(REPO, '.craftorio', 'project.yaml'), 'utf8'));
  const inputs = { ui_folders: kinds.feature.ui_folders, screenshots: 'changed' };
  assert.deepEqual(afterDevelop(startRun(REPO, inputs), ['packages/engine/engine/light-path.js', 'docs/agents/engine/light-path.md']), { light: true, screenshots: false });
  assert.deepEqual(afterDevelop(startRun(REPO, inputs), ['packages/ui-kit/start-drawer.js']), { light: false, screenshots: true });
});

// the app's own page (apps/desktop/renderer/index.html) loads scripts of packages/shared by <script src>
test('#576 this repository: a shared script the app\'s page loads takes the full path, one it does not load stays light', () => {
  const inputs = { ui_folders: ['apps/desktop/renderer/'], screenshots: 'changed' };
  assert.deepEqual(afterDevelop(startRun(REPO, inputs), ['packages/shared/ui-files.js']), { light: false, screenshots: true });
  assert.deepEqual(afterDevelop(startRun(REPO, inputs), ['packages/engine/engine/project-pages.js']), { light: true, screenshots: false });
});

// no UI folder is known in a back end either: the issue makes no exception, and the screenshots stay off
test('#576 a real back end of complexity 1 takes the full path, and still asks for no screenshots', (t) => {
  const run = startRun(project(t, PHP_LIBRARY));
  assert.equal(run.inputs.screenshots, 'off');
  assert.deepEqual(afterDevelop(run, ['src/Db.php']), { light: false, screenshots: false });
});
