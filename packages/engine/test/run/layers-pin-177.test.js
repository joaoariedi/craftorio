// #177: characterization tests pinned before the engine's upward requires move out (the step registry, the base and
// middle modules). They describe what the engine does today through seams the refactor keeps:
// - engine/workflow.js: WorkflowRun runs the machine steps security, releases and refactor own (security_rerun,
//   dependency_check, release_version, release_notes, record_release, refactor_proposals) and loadWorkflow loads the
//   bundled workflows that use them;
// - engine/run/load.js MACHINE_STEP_TYPES: the workflow vocabulary;
// - engine/machine-actions.js real() / simulated(): the release and security actions every run's adapter carries;
// - engine/run/templates.js render: the filters backed by security and releases;
// - domains/project/project-run-defaults.js: the run defaults read from a project folder (check and suite commands).
'use strict';
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun, loadWorkflow, render } = require('../../engine/workflow');
const { MACHINE_STEP_TYPES } = require('../../engine/run/load');
const machineActions = require('../../engine/machine-actions');
const { runDefaultsWith, projectFacts } = require('../../domains/project/project-run-defaults');
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const OWNED_TYPES = ['dependency_check', 'record_release', 'refactor_proposals', 'release_notes', 'release_version', 'security_rerun'];
const LIMIT = { timeout: 60000 };

function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('#177 the workflow vocabulary lists the machine step types the feature modules own, sorted', () => {
  // #661: not the whole list (every new machine step moved it): what the feature modules own, and the order
  for (const type of OWNED_TYPES) assert.equal(MACHINE_STEP_TYPES.has ? MACHINE_STEP_TYPES.has(type) : MACHINE_STEP_TYPES.includes(type), true, type);
  const all = [...MACHINE_STEP_TYPES];
  assert.deepEqual(all, [...all].sort());
});

test('#177 a WorkflowRun has a method for each step type security, releases and refactor own', () => {
  const methods = ['runDependencyCheckStep', 'runRecordReleaseStep', 'runRefactorProposalsStep', 'runReleaseNotesStep', 'runReleaseVersionStep', 'runSecurityRerunStep'];
  assert.deepEqual(methods.map((m) => typeof WorkflowRun.prototype[m]), methods.map(() => 'function'));
});

test('#177 the bundled workflows using those step types load with them', () => {
  // #661: each step of an owned type is a step the engine has a method for; which workflow has which step is not pinned
  const bad = [];
  for (const file of fs.readdirSync(path.join(ROOT, 'workflows')).filter((x) => /\.ya?ml$/.test(x))) {
    const steps = loadWorkflow(path.join(ROOT, 'workflows', file)).steps.filter((st) => OWNED_TYPES.includes(st.type));
    for (const st of steps) if (!(MACHINE_STEP_TYPES.has ? MACHINE_STEP_TYPES.has(st.type) : MACHINE_STEP_TYPES.includes(st.type))) bad.push(`${file}:${st.id}:${st.type}`);
  }
  assert.deepEqual(bad, []);
});

test('#177 a simulated release_version step runs through the run and writes nothing without a package.json', LIMIT, async (t) => {
  const dir = tempDir(t, 'pin-177-');
  const project = tempDir(t, 'pin-177-project-');
  const wf = {
    apiVersion: 'craftorio/v1', kind: 'Workflow', metadata: { name: 'pin-177' },
    inputs: { task: { type: 'string', default: '' } },
    agents: { a: { provider: 'claude', model: 'm', session: 'ephemeral' } },
    steps: [{ id: 'version', type: 'release_version', dir: project, version: '1.2.3', transitions: [{ when: 'true', goto: 'end' }] }],
  };
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, JSON.stringify(wf));
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs') });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  await run.start();
  const reason = 'The project has no package.json: no version is written (only Node projects get one).';
  assert.deepEqual(events.find((e) => e.type === 'step.finished' && e.step_id === 'version')?.output, {
    kind: 'release_version', status: 'unchanged', version: '1.2.3', written: false, from: null, to: '1.2.3', tag: '1.2.3',
    files: [], commit: null, reason, change: '', previous_version: '', message: reason,
  });
  assert.equal(events.find((e) => e.type === 'workflow.finished')?.status, 'success');
});

test('#177 the real and the simulated adapters carry the release and security actions', () => {
  const keys = ['dependencyCheckInputs', 'pushBase', 'securityRerun', 'ship', 'writeProductVersion', 'writeReleaseNotes', 'writeReleaseVersion'];
  for (const adapter of [machineActions.real(), machineActions.simulated()]) {
    assert.deepEqual(keys.map((k) => typeof adapter[k]), keys.map(() => 'function'));
  }
});

test('#177 the simulated release actions push, tag and write nothing', async (t) => {
  const sim = machineActions.simulated();
  assert.deepEqual(await sim.ship({}), { skipped: true, output: '[mock] release not pushed, not tagged' });
  assert.deepEqual(await sim.pushBase({}), { skipped: true, pushed: false, commits: [], output: '[mock] local base not pushed' });
  const project = tempDir(t, 'pin-177-version-');
  assert.deepEqual(await sim.writeReleaseVersion({ dir: project, version: '1.2.3' }), {
    written: false, from: null, to: '1.2.3', tag: '1.2.3', files: [], commit: null,
    reason: 'The project has no package.json: no version is written (only Node projects get one).',
  });
});

test('#177 the simulated security rerun answers each tool from the recording, unrecorded when there is none', async () => {
  const none = await machineActions.simulated().securityRerun({ tools: ['npm-audit', 'gitleaks'], stepId: 's' });
  assert.deepEqual(none, { 'npm-audit': { raws: [], unrecorded: true }, gitleaks: { raws: [], unrecorded: true } });
  const recorded = await machineActions.simulated({ sequences: { security_rerun: { s: [{ gitleaks: [] }] } } })
    .securityRerun({ tools: ['gitleaks'], stepId: 's' });
  assert.deepEqual(recorded, { gitleaks: { raws: [] } });
});

test('#177 the dependency check inputs are null without a package.json (real) or E2E facts (simulated)', async (t) => {
  assert.equal(await machineActions.simulated().dependencyCheckInputs(), null);
  assert.equal(await machineActions.real().dependencyCheckInputs({ dir: tempDir(t, 'pin-177-dep-'), base: 'main' }), null);
});

test('#177 the templates\' security and release filters', () => {
  assert.equal(render('{{ v | version_major }}', { v: '3.4.5' }), '3');
  assert.equal(render('{{ v | version_major("2.0.0") }}', { v: '' }), '2');
  assert.equal(render('{{ (x | security_blockers) | length }}', { x: [{ severity: 'critical', title: 'a' }, { severity: 'low', title: 'b' }] }), '0');
  assert.equal(render('{{ o | dependency_lines }}', { o: {} }), '');
  assert.equal(render('{{ f | release_flow_template("github") }}', { f: 'git-flow' }),
    'Unknown release-flow template: git-flow (unknown release flow "git-flow" (one of milestone, per-merge, train, rc-stable))');
});

test('#177 a Node project\'s run defaults: npm test, its lint script as a check, the given base branch', (t) => {
  const folder = tempDir(t, 'pin-177-node-');
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: 'node --test', lint: 'eslint .' } }));
  const expected = {
    kind: 'backend', ci: null, variant: null, mode: null, test_order: null, language: 'js', base_branch: 'main',
    test_command: 'npm test', check_command: '', check_commands: ['npm run lint'], check_rewrites: [],
    e2e_tests: 'off', e2e_command: '', e2e_selection: 'full', ui_folders: [], screenshots: 'off', steps_folders: [],
  };
  assert.deepEqual(runDefaultsWith({ project: { folder }, profile: null, defaultBranch: 'main' }), expected);
  assert.deepEqual(runDefaultsWith({ project: { folder, runDefaults: { test_command: 'npm run t' } }, profile: null, defaultBranch: 'dev' }),
    { ...expected, base_branch: 'dev', test_command: 'npm run t' });
  assert.deepEqual(projectFacts(folder), { node: true, webFramework: false, server: false, uiFolders: [], e2eCommand: null, e2eSuite: false, stepsFolders: [], kind: 'backend' });
});

test('#177 an empty folder\'s run defaults: no kind, language or commands, screenshots of the changed screens', (t) => {
  const folder = tempDir(t, 'pin-177-empty-');
  assert.deepEqual(runDefaultsWith({ project: { folder }, profile: null, defaultBranch: 'main' }), {
    kind: null, ci: null, variant: null, mode: null, test_order: null, language: null, base_branch: 'main',
    test_command: '', check_command: '', check_commands: [], check_rewrites: [],
    e2e_tests: 'off', e2e_command: '', e2e_selection: 'full', ui_folders: [], screenshots: 'changed', steps_folders: [],
  });
});
