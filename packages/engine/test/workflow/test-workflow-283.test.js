// #283: the Test workflow (workflows/test.yaml), for a `test` issue (missing coverage, the E2E epic #271):
// it writes tests only, green on the current code and stable over three runs. Acceptance tests, written
// before the code: the workflow file and the new keys are loaded inside each test.
// Contract assumed by these tests (the developer implements it):
// - workflows/test.yaml, named `test` (TYPE_DEFAULTS.test of packages/shared/default-workflow.js);
// - `edits_code: false` on an agent (or a step): the engine refuses a turn that changes a file outside
//   tests_paths (the production-code guard, next to `edits_tests: false`): `tests.refused` with
//   `production: true` and the files, the turn sent back, at most twice, then the step fails;
// - `runs: <n>` on a suite step with `files` (the stability check): the listed files run n times, alone;
//   pass only when every run passes; a file that passes in one run and fails in another is listed in
//   the output's `flaky`; the output's `runs` is the number of runs made. In simulation each run takes
//   the next entry of mockSequences.suite.<step>.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { WorkflowRun, loadWorkflow, evalExpr } = require('../../engine/workflow');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.05';

const root = path.join(__dirname, '..', '..', '..', '..');
const WORKFLOW = path.join(root, 'workflows', 'test.yaml');
const load = () => loadWorkflow(WORKFLOW);

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function commit(dir, message, files) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
    git(dir, 'add', f);
  }
  git(dir, 'commit', '-q', '-m', message);
}

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-wf-283-repo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  git(dir, 'init', '-q');
  commit(dir, 'base', { 'src/app.js': 'module.exports = 1;\n', 'test/a.test.js': 'ok\n' });
  git(dir, 'switch', '-q', '-c', 'tests');
  return dir;
}

function writeWorkflow(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-wf-283-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, [...lines, ''].join('\n'));
  return { dir, file };
}

const AGENT_TOOLS = /\b(edit|write)\b/;
const toolsOf = (agent) => JSON.stringify(agent?.capabilities?.tools || []);
const schemaOf = (step) => step.output_schema || step.schema || {};
const writerStep = (wf) => {
  const step = wf.steps.find((s) => s.agent && (schemaOf(s).required || []).includes('tests_added'));
  assert.ok(step, 'an agent step of test.yaml reports the tests it wrote (tests_added)');
  return step;
};
const ctxOf = (status) => ({ output: { status }, steps: {}, inputs: {}, vars: {} });

// ---- the workflow ---------------------------------------------------------------------------------

test('#283 test.yaml loads and is named test, the default workflow of a test issue', () => {
  const wf = load();
  assert.equal(wf.metadata.name, 'test');
  const { TYPE_DEFAULTS } = require('@craftorio/shared/default-workflow');
  assert.equal(TYPE_DEFAULTS.test, 'test');
});

test('#283 test.yaml: the gaps come from the issue (an issue input), and one agent step writes the tests', () => {
  const wf = load();
  assert.ok(wf.inputs.issue, 'input "issue": the issue that names the gaps');
  const step = writerStep(wf);
  assert.match(JSON.stringify(step.prompt || ''), /issue/i, 'the test step reads the gaps from the issue');
  assert.equal(step.commit_tests ?? true, true, 'the test step commits its test files');
});

test('#283 test.yaml writes tests only: the test writer may edit tests, and no agent may change production code', () => {
  const wf = load();
  const writer = wf.agents[writerStep(wf).agent];
  assert.notEqual(writer.edits_tests, false, 'the test writer edits tests');
  assert.equal(writer.edits_code, false, 'the test writer is refused production code');
  for (const [name, agent] of Object.entries(wf.agents)) {
    if (!AGENT_TOOLS.test(toolsOf(agent))) continue;
    assert.equal(agent.edits_code, false, `agent "${name}" may edit files, so it carries edits_code: false`);
  }
});

test('#283 test.yaml: the new tests must pass on the current code (a green check on exactly those files)', () => {
  const wf = load();
  const writer = writerStep(wf);
  const green = wf.steps.find((s) => s.type === 'suite' && s.expect === 'green');
  assert.ok(green, 'a suite step with expect: green');
  assert.match(String(green.files), new RegExp(`steps\\.${writer.id}\\.output\\.tests_added`));
});

test('#283 test.yaml: a test that fails because of a real bug files a fix issue instead of changing the code', () => {
  const wf = load();
  const filer = wf.steps.find((s) => /\bfix\b[^\n]*\bissue/i.test(String(s.prompt || '')));
  assert.ok(filer, 'a step whose prompt files a `fix` issue for a real bug');
  if (filer.agent) assert.equal(wf.agents[filer.agent].edits_code === false || !AGENT_TOOLS.test(toolsOf(wf.agents[filer.agent])), true, 'the step that files the issue never changes production code');
});

test('#283 test.yaml: the new tests run three times, alone, after the green check and before the merge', () => {
  const wf = load();
  const writer = writerStep(wf);
  const stable = wf.steps.find((s) => s.type === 'suite' && Number(s.runs) === 3);
  assert.ok(stable, 'a suite step with runs: 3 (the stability check)');
  assert.match(String(stable.files), new RegExp(`steps\\.${writer.id}\\.output\\.tests_added`), 'only the new tests, alone');
  const ids = wf.steps.map((s) => s.id);
  const green = wf.steps.find((s) => s.type === 'suite' && s.expect === 'green');
  assert.ok(ids.indexOf(writer.id) < ids.indexOf(stable.id), 'after the tests are written');
  if (green && green !== stable) assert.ok(ids.indexOf(green.id) <= ids.indexOf(stable.id), 'after the green check');
  // a flaky test goes back to the test writer (fixed or dropped), never on to the merge
  const failing = (stable.transitions || []).find((tr) => evalExpr(tr.when, ctxOf('fail')));
  assert.ok(failing, 'a transition for a failed stability check');
  assert.equal(failing.goto, writer.id, 'a flaky test goes back to the test writer');
});

// the first transition of a step whose `when` holds (the engine's order)
const route = (step, ctx) => (step.transitions || []).find((tr) => evalExpr(tr.when, { steps: {}, inputs: { e2e_tests: 'write' }, vars: {}, ...ctx }));
const stepOf = (wf, id) => {
  const step = wf.steps.find((s) => s.id === id);
  assert.ok(step, `step "${id}" in workflows/test.yaml`);
  return step;
};

test('#283 test.yaml: a pass that lists no test file goes back to the test writer once, then to the owner, never to the merge', () => {
  const wf = load();
  const writer = writerStep(wf);
  const tr = route(writer, { output: { tests_status: 'pass', tests_added: [], e2e_files: [] } });
  assert.ok(tr, 'a transition for a pass with no file');
  assert.equal(tr.goto, writer.id);
  assert.equal(Number(tr.max_visits), 1, 'once more only');
  assert.equal(tr.on_exhausted, 'tests_failed', 'then the owner decides');
  assert.equal(tr.merge, undefined);
});

test('#283 test.yaml: unit tests go to the green check; only E2E scenarios go straight to their stability check', () => {
  const wf = load();
  const writer = writerStep(wf);
  assert.equal(route(writer, { output: { tests_status: 'pass', tests_added: ['test/a.test.js'], e2e_files: [] } }).goto, 'green');
  assert.equal(route(writer, { output: { tests_status: 'pass', tests_added: [], e2e_files: ['features/home/home.feature'] } }).goto, 'stable_e2e');
  assert.equal(route(writer, { output: { tests_status: 'bug', tests_added: ['test/a.test.js'], bug_report: 'x' } }).goto, 'file_fix_issue');
});

test('#283 test.yaml: with E2E scenarios the stable step goes on to stable_e2e (three runs of the E2E command) before the merge', () => {
  const wf = load();
  const stable = stepOf(wf, 'stable');
  const withE2e = route(stable, { output: { status: 'pass' }, steps: { write_tests: { output: { tests_added: ['test/a.test.js'], e2e_files: ['features/home/home.feature'] } } } });
  assert.equal(withE2e.goto, 'stable_e2e');
  assert.equal(withE2e.merge, undefined, 'no merge before the E2E scenarios are stable');
  const unitOnly = route(stable, { output: { status: 'pass' }, steps: { write_tests: { output: { tests_added: ['test/a.test.js'], e2e_files: [] } } } });
  // #578: the whole suite runs before the merge (no-unchecked-landing-578.test.js)
  assert.equal([unitOnly.goto === 'end', unitOnly.merge].join(' '), 'false ', 'no merge straight from the new tests alone');
  const e2e = stepOf(wf, 'stable_e2e');
  assert.equal(e2e.type, 'suite');
  assert.equal(Number(e2e.runs), 3);
  assert.match(String(e2e.files), /steps\.write_tests\.output\.e2e_files/);
  assert.match(String(e2e.command), /e2e_command/);
  assert.equal(route(e2e, { output: { status: 'fail' } }).goto, writerStep(wf).id, 'a flaky scenario goes back to the test writer');
  const pass = route(e2e, { output: { status: 'pass' } });
  assert.equal([pass.goto === 'end', pass.merge].join(' '), 'false ', 'no merge straight from the new scenarios alone');
});

// ---- the production-code guard (edits_code: false) -------------------------------------------------

async function runGuarded(t, { onTurn, editsCode = false }) {
  const repo = makeRepo(t);
  const { dir, file } = writeWorkflow(t, [
    'inputs:',
    '  repo_path: { type: string, required: true }',
    'providers:',
    '  claude: { type: claude-code, command: claude }',
    'defaults:',
    '  working_dir: "{{ inputs.repo_path }}"',
    'agents:',
    `  test_writer: { provider: claude, model: m, session: handoff, edits_code: ${editsCode}, capabilities: { tools: [read, edit, write, bash:git] } }`,
    'steps:',
    '  - id: write_tests',
    '    agent: test_writer',
    '    prompt: "Write the missing tests."',
    '    output_schema: { type: object, required: [summary], properties: { summary: { type: string } } }',
    '    transitions:',
    '      - { when: "true", goto: end }',
  ]);
  const run = new WorkflowRun({ file, inputs: { repo_path: repo }, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [] });
  const events = [];
  let turn = 0;
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'session.message_sent' && ev.step_id === 'write_tests') onTurn(repo, ++turn);
  });
  await run.start();
  return { events, finished: events.find((e) => e.type === 'workflow.finished') };
}

test('#283 edits_code: false: a turn that changes production code is sent back, and the step goes on once it is put back', { timeout: 60000 }, async (t) => {
  let base;
  const { events, finished } = await runGuarded(t, {
    onTurn(repo, n) {
      if (n === 1) {
        base = git(repo, 'rev-parse', 'HEAD');
        commit(repo, 'tests and a fix', { 'test/b.test.js': 'new test\n', 'src/app.js': 'module.exports = 2;\n' });
      }
      if (n === 2) {
        git(repo, 'checkout', base, '--', 'src/app.js');
        git(repo, 'commit', '-q', '-m', 'put the production code back');
      }
    },
  });
  assert.equal(finished.status, 'success', finished.error);
  const refused = events.filter((e) => e.type === 'tests.refused');
  assert.equal(refused.length, 1);
  assert.equal(refused[0].production, true);
  assert.equal(refused[0].agent, 'test_writer');
  assert.deepEqual(Array.from(refused[0].files), ['src/app.js'], 'the new test file is not refused');
  const prompts = events.filter((e) => e.type === 'session.message_sent' && e.step_id === 'write_tests').map((e) => String(e.prompt));
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /src\/app\.js/);
  assert.match(prompts[1], /Write the missing tests\./, 'the task goes along with the refusal');
});

test('#283 edits_code: false: production code still changed after two send-backs fails the step, naming the file', { timeout: 60000 }, async (t) => {
  const { events, finished } = await runGuarded(t, {
    onTurn(repo, n) { if (n === 1) commit(repo, 'a fix', { 'src/app.js': 'module.exports = 3;\n' }); },
  });
  assert.notEqual(finished.status, 'success');
  assert.equal(events.filter((e) => e.type === 'tests.refused' && e.production === true).length, 3);
  assert.match(String(finished.error || ''), /src\/app\.js/);
});

test('#283 edits_code: false: a turn that only adds and edits test files is not refused', { timeout: 60000 }, async (t) => {
  const { events, finished } = await runGuarded(t, {
    onTurn(repo, n) { if (n === 1) commit(repo, 'tests', { 'test/b.test.js': 'new\n', 'test/a.test.js': 'edited\n' }); },
  });
  assert.equal(finished.status, 'success', finished.error);
  assert.equal(events.filter((e) => e.type === 'tests.refused').length, 0);
});

test('#283 edits_code: false: the tests\' support files (E2E support, visual baselines, e2e-suites.json) are not production code', { timeout: 60000 }, async (t) => {
  const { events, finished } = await runGuarded(t, {
    onTurn(repo, n) {
      if (n === 1) {
        commit(repo, 'tests and their support files', {
          'test/b.test.js': 'new\n',
          'e2e-suites.json': '{}\n',
          'features/support/x.js': 'module.exports = {};\n',
          'features/home/__screenshots__/home.png': 'png\n',
        });
      }
    },
  });
  assert.equal(finished.status, 'success', finished.error);
  assert.equal(events.filter((e) => e.type === 'tests.refused').length, 0);
});

test('#283 edits_code: false: package.json is still production code (a new dependency is not a test)', { timeout: 60000 }, async (t) => {
  const { events, finished } = await runGuarded(t, {
    onTurn(repo, n) {
      if (n === 1) {
        commit(repo, 'a test framework', { 'package.json': '{"devDependencies":{"x":"1"}}\n', 'test/b.test.js': 'new\n' });
      }
      if (n === 2) {
        git(repo, 'rm', '-q', 'package.json');
        git(repo, 'commit', '-q', '-m', 'drop package.json');
      }
    },
  });
  assert.equal(finished.status, 'success', finished.error);
  const refused = events.filter((e) => e.type === 'tests.refused');
  assert.equal(refused.length, 1);
  assert.equal(refused[0].production, true);
  assert.deepEqual(Array.from(refused[0].files), ['package.json']);
});

test('#283 without edits_code: false production code is not guarded (the key is opt-in)', { timeout: 60000 }, async (t) => {
  const { events, finished } = await runGuarded(t, {
    editsCode: true,
    onTurn(repo, n) { if (n === 1) commit(repo, 'a fix', { 'src/app.js': 'module.exports = 4;\n' }); },
  });
  assert.equal(finished.status, 'success', finished.error);
  assert.equal(events.filter((e) => e.type === 'tests.refused').length, 0);
});

// ---- loadWorkflow: the new keys ------------------------------------------------------------------

function loadWith(t, agentExtra, stepLines) {
  const { file } = writeWorkflow(t, [
    'providers:',
    '  claude: { type: claude-code, command: claude }',
    'agents:',
    `  a: { provider: claude, model: m${agentExtra} }`,
    'steps:',
    ...stepLines,
  ]);
  return () => loadWorkflow(file);
}

test('#283 loadWorkflow: edits_code and a suite step\'s runs are checked, with the reason', (t) => {
  const agentStep = ['  - id: s1', '    agent: a', '    prompt: "x"'];
  const suiteStep = (...extra) => ['  - id: t', '    type: suite', '    files: [test/a.test.js]', ...extra];
  assert.throws(loadWith(t, ', edits_code: "no"', agentStep), /Agent "a": edits_code must be true or false/);
  assert.throws(loadWith(t, '', [...agentStep, '    edits_code: 1']), /Step "s1": edits_code must be true or false/);
  assert.doesNotThrow(loadWith(t, ', edits_code: false', agentStep));
  assert.doesNotThrow(loadWith(t, '', [...agentStep, '    edits_code: false']));

  assert.throws(loadWith(t, '', suiteStep('    runs: 0')), /Step "t": runs must be/);
  assert.throws(loadWith(t, '', suiteStep('    runs: "three"')), /Step "t": runs must be/);
  assert.throws(loadWith(t, '', suiteStep('    runs: 2.5')), /Step "t": runs must be/);
  assert.doesNotThrow(loadWith(t, '', suiteStep('    runs: 3')));
  assert.doesNotThrow(loadWith(t, '', suiteStep('    expect: green', '    runs: 3')));
});

// ---- the three-run stability check (a suite step with files and runs: 3) -----------------------------

async function runStability(t, sequence) {
  const repo = makeRepo(t);
  const { dir, file } = writeWorkflow(t, [
    'inputs:',
    '  repo_path: { type: string, required: true }',
    'orchestrator:',
    '  worktree: { repo: "{{ inputs.repo_path }}", base: main }',
    'defaults:',
    '  working_dir: "{{ worktree_dir }}"',
    'providers:',
    '  claude: { type: claude-code, command: claude }',
    'agents:',
    '  a: { provider: claude, model: m }',
    'steps:',
    '  - id: stable',
    '    type: suite',
    '    command: "node --test"',
    '    files: [test/a.test.js]',
    '    expect: green',
    '    runs: 3',
    '    transitions:',
    '      - { when: "true", goto: end }',
  ]);
  const run = new WorkflowRun({ file, inputs: { repo_path: repo }, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [], mockSequences: { suite: { stable: sequence } } });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  await run.start();
  const finished = events.find((e) => e.type === 'workflow.finished');
  const done = events.filter((e) => e.type === 'step.finished' && e.step_id === 'stable').pop();
  assert.ok(done, `the stability step finished (${finished && finished.error})`);
  return done.output || {};
}

test('#283 stability check: three passing runs pass, and the output says three runs were made', { timeout: 60000 }, async (t) => {
  const out = await runStability(t, ['pass', 'pass', 'pass']);
  assert.equal(out.status, 'pass');
  assert.equal(out.runs, 3);
  assert.deepEqual(Array.from(out.flaky || []), []);
});

test('#283 stability check: a file that passes once and fails in a later run is flaky, and the check fails', { timeout: 60000 }, async (t) => {
  const out = await runStability(t, ['pass', 'fail', 'pass']);
  assert.equal(out.status, 'fail');
  assert.deepEqual(Array.from(out.flaky || []), ['test/a.test.js']);
});
