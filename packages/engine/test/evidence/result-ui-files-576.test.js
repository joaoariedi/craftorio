// #576: "Screen not reviewed" in result.md and at the gates reads the change in the run's worktree: a PHP library
// is no screen, a script that a page loads is one, and a worktree that is gone never stops the result from being
// written. Seams: the run's developUiFiles (engine/run/setup.js) given to renderResultSummary as the engine does at
// the end of a run, and the `screen_not_reviewed` filter.
require('../../domains/run').useRunComposition(); // #499: the run's methods come with its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fixture, git } = require('../worktree-helpers');
const { tempWorkflow } = require('../engine-helpers');
const { WorkflowRun, render } = require('../../engine/workflow');
const { renderResultSummary } = require('../../domains/evidence/result-summary');
const { PAGES_FOLDER_SITE, PHP_SITE, project } = require('../helpers/site-fixtures-576');

// a finished run in `dir` whose develop changed `files` and whose screenshots were not taken
function finishedRun(dir, folders, files, screenshots = 'changed') {
  const run = Object.create(WorkflowRun.prototype);
  run.inputs = { screenshots, ui_folders: folders };
  run.ctx = { inputs: run.inputs, worktree_dir: dir, vars: {}, steps: { develop: { output: { committed: true, files_changed: files } } } };
  return run;
}

function resultMd(t, run) {
  const summary = { workflow: 'feature', status: 'success', run_id: 'r-576', inputs: run.inputs, steps: run.ctx.steps };
  return renderResultSummary(project(t), { ...summary, ui_files: run.developUiFiles() });
}

const atTheGate = (run) => render('{{ steps.develop.output | screen_not_reviewed(inputs) }}', run.ctx);

test('#576 result.md of a PHP site: a library is no unreviewed screen, a page is', (t) => {
  const dir = project(t, PHP_SITE);
  assert.doesNotMatch(resultMd(t, finishedRun(dir, ['./'], ['lib/db.php'])), /Screen not reviewed/);
  assert.match(resultMd(t, finishedRun(dir, ['./'], ['admin/users.php'])), /Screen not reviewed: no screenshots were taken/);
});

test('#576 result.md: a script outside the UI folders that a page loads is an unreviewed screen', (t) => {
  const dir = project(t, PAGES_FOLDER_SITE);
  assert.match(resultMd(t, finishedRun(dir, ['pages/'], ['js/shop.js'])), /Screen not reviewed: no screenshots were taken/);
  assert.doesNotMatch(resultMd(t, finishedRun(dir, ['pages/'], ['tools/seed.js'])), /Screen not reviewed/);
});

test('#576 the gates say the same as result.md when the screenshots are off', (t) => {
  const dir = project(t, PHP_SITE);
  assert.equal(atTheGate(finishedRun(dir, ['./'], ['lib/db.php'], 'off')), '');
  assert.match(atTheGate(finishedRun(dir, ['./'], ['admin/users.php'], 'off')), /^screenshots are off/);
});

// ---- the whole end of a run, in its own worktree ---------------------------------------------------------

const YAML = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-result-576 }
inputs:
  repo_path: { type: string, required: true }
  ui_folders: { type: array, default: [] }
  screenshots: { type: string, default: changed }
orchestrator:
  worktree: { repo: "{{ inputs.repo_path }}", base: main }
defaults: { working_dir: "{{ worktree_dir }}" }
agents:
  developer: { provider: claude, model: m, session: ephemeral }
steps:
  - id: develop
    agent: developer
    prompt: "Change it"
    output_schema: { type: object, required: [committed, files_changed], properties: { committed: { type: boolean }, files_changed: { type: array, items: { type: string } } } }
`;

// result.md of a simulated run whose developer commits a change to `file` on a branch of the run's worktree
async function resultOfRun(t, files, folders, file) {
  const f = fixture(t, 'canonical');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(f.repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(f.repo, rel), text);
  }
  git(f.repo, 'add', '-A');
  git(f.repo, 'commit', '-q', '-m', 'the site');
  git(f.repo, 'push', '-q', 'origin', 'main');
  const run = new WorkflowRun({
    file: tempWorkflow(t, YAML).file, inputs: { repo_path: f.repo, ui_folders: folders }, mock: true,
    runsDir: path.join(f.tmp, 'runs'), worktreesDir: f.worktrees, skillsDirs: [],
  });
  run.sendToAgent = async () => {
    const dir = run.ctx.worktree_dir;
    git(dir, 'checkout', '-q', '-b', 'change-576');
    fs.appendFileSync(path.join(dir, file), '\n');
    git(dir, 'commit', '-q', '-am', 'change');
    return { text: `\`\`\`json\n${JSON.stringify({ committed: true, files_changed: [file] })}\n\`\`\`` };
  };
  let finished = null;
  run.on('event', (ev) => { if (ev.type === 'workflow.finished') finished = ev; });
  await run.start();
  assert.equal(finished?.status, 'success', String(finished?.error));
  return fs.readFileSync(path.join(run.runDir, 'result.md'), 'utf8');
}

test('#576 a finished run: result.md does not call a PHP library an unreviewed screen', { timeout: 60000 }, async (t) => {
  assert.doesNotMatch(await resultOfRun(t, PHP_SITE, ['./'], 'lib/db.php'), /Screen not reviewed/);
});

test('#576 a finished run: result.md says a script that a page loads was not reviewed', { timeout: 60000 }, async (t) => {
  assert.match(await resultOfRun(t, PAGES_FOLDER_SITE, ['pages/'], 'js/shop.js'), /Screen not reviewed: no screenshots were taken/);
});

test('#576 result.md is written when the worktree is gone or develop never ran', (t) => {
  const gone = path.join(project(t), 'removed');
  assert.match(resultMd(t, finishedRun(gone, ['pages/'], ['pages/about.html', 'js/shop.js'])), /Screen not reviewed: no screenshots were taken/);
  const early = finishedRun(gone, ['pages/'], []);
  early.ctx.steps = {};
  assert.doesNotMatch(resultMd(t, early), /Screen not reviewed/);
});
