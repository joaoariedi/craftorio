// #427 the project's Craftorio PR footer (.craftorio/project.yaml `pr_footer`) reaches the run's PR steps: the start
// (service/seed-runs.js overlayParams) adds `pr_footer` to the run's inputs when the repository turns the footer off or
// adds its own line, the run keeps it as a run setting (run/setup.js resolveRunSettings → ctx.pr_footer, recorded in
// workflow.started run_settings for a resume) and the `ci` / `pr_open` prompts (fragments/pr-pipeline.yaml) follow it.
// Seams: overlayParams over a project whose folder holds the manifest; a WorkflowRun built on workflows/feature.yaml
// (mock, not started) with those inputs; its prompts rendered with the run's own scope; recordStart's event;
// supervisor.resumeSpec over a recorded workflow.started.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun, loadWorkflow, render } = require('../../engine/workflow');
const { overlayParams } = require('../../service/seed-runs');
const supervisor = require('../../domains/supervisor/supervisor');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const FILE = 'feature.yaml';
const ISSUE = 'https://github.com/acme/demo/issues/12';

const tmp = (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pr-footer-427-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
};

// the run's inputs as a start gives them for a repository whose manifest is `manifest` (null: none) → { inputs, notices }
function startInputs(dir, manifest) {
  if (manifest != null) {
    fs.mkdirSync(path.join(dir, '.craftorio'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.craftorio', 'project.yaml'), manifest);
  }
  const project = { id: 'demo', name: 'demo', folder: dir };
  const own = { task: 'Add a dark theme toggle', repo_path: dir, project_path: dir, mode: 'remote', base_branch: 'main', issue: ISSUE };
  const notices = [];
  const inputs = overlayParams({ project, wf: loadWorkflow(path.join(ROOT, 'workflows', FILE)) }, { file: FILE, inputs: { ...own }, typed: own, detected: {}, notices });
  return { inputs, notices };
}

function runFor(t, manifest) {
  const dir = tmp(t);
  const { inputs, notices } = startInputs(dir, manifest);
  const run = new WorkflowRun({ file: path.join(ROOT, 'workflows', FILE), inputs, mock: true, runsDir: dir, skillsDirs: [] });
  return { run, inputs, notices };
}

// the prompt of a PR step, rendered with the run's own scope
function promptOf(run, stepId, ci) {
  const step = run.wf.steps.find((s) => s.id === stepId);
  assert.ok(step, `step "${stepId}" in workflows/${FILE}`);
  const scope = { ...run.ctx, inputs: { ...run.ctx.inputs, ci }, run_branch: 'feat/dark-theme' };
  return render(String(step.prompt), scope);
}
const PR_STEPS = [['ci', 'pr+release'], ['pr_open', 'none']];
const hasFooter = (prompt) => /Opened by Craftorio/.test(prompt);

// ---- the start: overlayParams ---------------------------------------------------------------------

test('#427 a repository with no pr_footer adds nothing to the run\'s inputs and no notice', (t) => {
  const { inputs, notices } = startInputs(tmp(t), 'version: 1\n');
  assert.equal(inputs.pr_footer, undefined);
  assert.deepEqual(notices.filter((n) => /footer/i.test(n.message)).length, 0);
});

test('#427 a repository with `pr_footer: false` gives the run pr_footer off and says so in a notice', (t) => {
  const { inputs, notices } = startInputs(tmp(t), 'pr_footer: false\n');
  assert.deepEqual(inputs.pr_footer, { enabled: false });
  assert.equal(notices.filter((n) => /footer/i.test(n.message)).length, 1);
});

test('#427 a repository\'s own footer line reaches the run\'s inputs, with no notice (the footer stays on)', (t) => {
  const { inputs, notices } = startInputs(tmp(t), 'pr_footer:\n  text: "Built at Acme"\n');
  assert.deepEqual(inputs.pr_footer, { enabled: true, text: 'Built at Acme' });
  assert.equal(notices.filter((n) => /footer/i.test(n.message)).length, 0);
});

// ---- the run's prompts -------------------------------------------------------------------------------

for (const manifest of ['pr_footer: false\n', 'pr_footer:\n  enabled: false\n']) {
  for (const [stepId, ci] of PR_STEPS) {
    test(`#427 ${stepId}: a repository with ${JSON.stringify(manifest.trim())} gets no Craftorio footer in its PR/MR body`, (t) => {
      const { run } = runFor(t, manifest);
      assert.equal(hasFooter(promptOf(run, stepId, ci)), false);
    });
  }
}

for (const [stepId, ci] of PR_STEPS) {
  test(`#427 ${stepId}: the footer is on with no manifest, and has no project line`, (t) => {
    const { run } = runFor(t, null);
    const prompt = promptOf(run, stepId, ci);
    assert.equal(hasFooter(prompt), true);
    assert.equal(/project's own line/.test(prompt), false);
  });

  test(`#427 ${stepId}: the repository's own line follows the Craftorio footer`, (t) => {
    const { run } = runFor(t, 'pr_footer:\n  text: "Built at Acme with care"\n');
    const prompt = promptOf(run, stepId, ci);
    const footerAt = prompt.search(/Opened by Craftorio/);
    assert.notEqual(footerAt, -1, 'the footer is there');
    const lineAt = prompt.indexOf('Built at Acme with care');
    assert.equal(lineAt > footerAt, true, `the project's line comes after the footer (footer at ${footerAt}, line at ${lineAt})`);
  });
}

// ---- the run setting: recorded, resumed ------------------------------------------------------------

test('#427 pr_footer is a run setting, recorded in workflow.started only when it differs from the default', (t) => {
  const record = (run) => {
    const events = [];
    run.emitEvent = (type, data) => events.push({ type, ...data });
    run.recordStart();
    return events.find((e) => e.type === 'workflow.started')?.run_settings?.pr_footer;
  };
  assert.equal(record(runFor(t, null).run), undefined, 'the default is not recorded');
  assert.equal(record(runFor(t, 'pr_footer:\n  enabled: true\n').run), undefined, 'an explicit default is not recorded');
  assert.deepEqual(record(runFor(t, 'pr_footer: false\n').run), { enabled: false });
  assert.deepEqual(record(runFor(t, 'pr_footer:\n  text: "Built at Acme"\n').run), { enabled: true, text: 'Built at Acme' });
});

test('#427 a resumed run keeps the footer choice its start recorded (resumeSpec)', (t) => {
  const dir = tmp(t);
  const started = { type: 'workflow.started', file: FILE, inputs: { task: 'x', mode: 'remote' }, run_settings: { pr_footer: { enabled: false } } };
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(started)}\n`);
  const spec = supervisor.resumeSpec(dir, null);
  const run = new WorkflowRun({ file: path.join(ROOT, 'workflows', spec.file), inputs: { ...spec.inputs, repo_path: dir, project_path: dir }, mock: true, runsDir: dir, skillsDirs: [] });
  assert.equal(run.ctx.pr_footer?.enabled, false);
  assert.equal(hasFooter(promptOf(run, 'pr_open', 'none')), false);
});

test('#846 a project without a template gets the localized default in memory', (t) => {
  const dir = tmp(t);
  const { buildPrBody, prTemplate } = require('../../engine/run/pr-footer');
  const body = buildPrBody({
    template: prTemplate(dir),
    language: 'pt-BR',
    issues: [90, 91, 92],
    parts: {
      summary: 'O menu ganha relatórios semanais.',
      tests: 'CI pendente. 33 testes de evidência passaram.\nNão testado nesta etapa.',
      coverage: Array.from({ length: 10 }, (_, i) => i === 9
        ? { criterion: 'R10', evidence: 'O teste de leitura passou', gap: 'Conferir a captura em 1366 px' }
        : { criterion: 'R' + (i + 1), evidence: 'reports.test.js verifica o critério' }),
    },
  });
  assert.match(body, /^## O que muda para quem usa/m);
  assert.match(body, /33 testes de evidência passaram/);
  for (let i = 1; i <= 9; i++) assert.ok(body.includes('| R' + i + ' | reports.test.js verifica o critério |'));
  assert.match(body, /\| R10 \| O teste de leitura passou<br>Conferir a captura em 1366 px \|/);
  assert.match(body, /Consulte as checagens deste PR\/MR/);
  assert.doesNotMatch(body, /CI pendente|Não testado nesta etapa/);
  for (const number of [90, 91, 92]) assert.ok(body.includes('Closes #' + number));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('#846 the repository template keeps its headings, checklist and priority', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'pull_request_template.md');
  const template = '## Project description\n\n## Verification notes\n\n- [ ] Manual follow-up\n\n## Related issues\n';
  fs.writeFileSync(file, template);
  const { buildPrBody, prTemplate } = require('../../engine/run/pr-footer');
  const body = buildPrBody({
    template: prTemplate(dir),
    language: 'en',
    issues: [846],
    parts: { summary: 'The weekly report opens from the menu.', tests: '33 tests passed.' },
  });
  assert.deepEqual(body.match(/^## .+$/gm), ['## Project description', '## Verification notes', '## Related issues']);
  assert.match(body, /## Verification notes\n\n33 tests passed\.\n\nSee this request/);
  assert.match(body, /- \[ \] Manual follow-up/);
  assert.match(body, /## Related issues\n\nCloses #846/);
  assert.equal(fs.readFileSync(file, 'utf8'), template);
});

test('#846 PR writers are given the recorded evidence and avoid live CI state in prose', (t) => {
  const { run } = runFor(t, null);
  run.ctx.steps.evidence = { output: { evidence: [{ kind: 'cli', title: 'Evidence command', modified: '33 tests passed' }], note: 'Confirm the empty screen manually.' } };
  run.ctx.steps.verify_change = { output: { verdict: 'verified', evidence: 'The route opens from the menu.' } };
  for (const [step, ci] of PR_STEPS) {
    const prompt = promptOf(run, step, ci);
    assert.match(prompt, /33 tests passed/);
    assert.match(prompt, /Confirm the empty screen manually/);
    assert.match(prompt, /The route opens from the menu/);
    assert.match(prompt, /one\s+coverage row per required criterion/);
    assert.match(prompt, /Leave live CI state\s+to the platform's checks/);
    if (ci === 'none') assert.match(prompt, /it does not run CI on\s+pull or merge requests/);
    else assert.doesNotMatch(prompt, /it does not run CI on\s+pull or merge requests/);
  }
});
