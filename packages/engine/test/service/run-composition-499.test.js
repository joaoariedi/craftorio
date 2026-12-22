// #499: characterization tests pinned before the run stops requiring its composition (domains/run/run-steps.js,
// domains/run/run-filters.js) and the service hands it the steps, the machine operations, the services and the
// template filters at start. They go through the two callers that start a run, seams the change keeps:
// - the service's `run:start` channel (a simulated run): its run still runs the steps security, releases and refactor
//   own (release_version, security_rerun, dependency_check, release_notes, refactor_proposals), renders their template
//   filters in a step field and in a transition's `when:`, and its simulated adapter answers their machine operations;
// - the terminal CLI (scripts/run.js --mock), which builds its run without the service: the same workflow runs there.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { makeService } = require('./helpers');

const LIMIT = { timeout: 60000 };
const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');

function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const next = (goto) => [{ when: 'true', goto }];
const FLOW_ERROR = 'Unknown release-flow template: git-flow (unknown release flow "git-flow" (one of milestone, per-merge, train, rc-stable))';
const NO_PACKAGE_JSON = 'The project has no package.json: no version is written (only Node projects get one).';

// The module-owned steps of security and releases, in one run. `major`'s version is rendered with their filters:
// version_major ('3.4.5' → 3, '' with a fallback → 2), security_blockers (critical/low findings → no blocker, 0) and
// dependency_lines ({} → ''). `notes` leaves through a `when:` built on release_flow_template.
function ownedSteps(project, after) {
  return [
    {
      id: 'major', type: 'release_version', dir: project,
      version: "{{ '3.4.5' | version_major }}.{{ '' | version_major('2.0.0') }}.{{ ([{ severity: 'critical', title: 'a' }, { severity: 'low', title: 'b' }] | security_blockers) | length }}{{ {} | dependency_lines }}",
      transitions: next('confirm'),
    },
    { id: 'confirm', type: 'security_rerun', scanners: ['gitleaks'], transitions: next('deps') },
    { id: 'deps', type: 'dependency_check', transitions: next('notes') },
    {
      id: 'notes', type: 'release_notes', agent: 'a', dir: project, titles: 'one title',
      transitions: [
        { when: `('git-flow' | release_flow_template('github')) == '${FLOW_ERROR.replace(/"/g, '\\"')}'`, goto: after },
        { when: 'true', goto: 'wrong_flow' },
      ],
    },
    { id: 'wrong_flow', type: 'release_version', dir: project, version: '0.0.0', transitions: next('end') },
  ];
}

function workflow(steps) {
  return {
    apiVersion: 'craftorio/v1', kind: 'Workflow', metadata: { name: 'pin-499' },
    inputs: { task: { type: 'string', default: '' } },
    agents: { a: { provider: 'claude', model: 'm', session: 'ephemeral' } },
    steps,
  };
}

// Starts a simulated run of `steps` through the service's `run:start` channel and resolves once it finished.
async function runThroughService(t, steps) {
  const { service, api } = makeService(t);
  fs.writeFileSync(path.join(service.workspace().workflows, 'pin-499.yaml'), JSON.stringify(workflow(steps)));
  const events = [];
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  service.events.on('run:event', (ev) => {
    events.push(ev);
    if (ev.type === 'workflow.finished') resolveDone();
  });
  const { runId } = await api['run:start']({ file: 'pin-499.yaml', inputs: {}, mock: true });
  await done;
  const mine = events.filter((e) => e.run_id === runId);
  const finished = mine.find((e) => e.type === 'workflow.finished');
  return {
    output: (id) => mine.find((e) => e.type === 'step.finished' && e.step_id === id)?.output,
    started: mine.filter((e) => e.type === 'step.started').map((e) => `${e.step_id}:${e.step_type}`),
    status: finished?.status,
    error: finished?.error ?? null,
  };
}

const MAJOR_OUTPUT = {
  kind: 'release_version', status: 'unchanged', version: '3.2.0', written: false, from: null, to: '3.2.0', tag: '3.2.0',
  files: [], commit: null, reason: NO_PACKAGE_JSON, change: '', previous_version: '', message: NO_PACKAGE_JSON,
};
const CONFIRM_OUTPUT = {
  kind: 'security_rerun', round: 1, still: [], new: [], seen: {}, tools: ['gitleaks'], failed: [], others: 0,
  status: 'pass', message: 'gitleaks no longer report the finding.', message_key: 'engine.security_rerun_pass', message_params: {},
};
const DEPS_OUTPUT = {
  kind: 'dependency_check', round: 1, status: 'skipped', packages: [], reason: '',
  message: 'Dependencies not checked: the project has no package.json.', message_key: 'engine.dependency_check_no_manifest', message_params: {},
};
const NOTES_OUTPUT = {
  kind: 'release_notes', status: 'skipped', notes: '', files: [], written: false, commit: null,
  // #685: a project with no products is a single one; this one has no CHANGELOG.md, so none is written nor created
  message: 'The project has no CHANGELOG.md: no release notes are written (none is created). Add a CHANGELOG.md to get a ## [3.2.0] section with each release.',
};

test('#499 a run the service starts runs the security and release steps and renders their filters', LIMIT, async (t) => {
  const project = tempDir(t, 'pin-499-project-');
  const run = await runThroughService(t, ownedSteps(project, 'end'));
  assert.deepEqual(run.started, ['major:release_version', 'confirm:security_rerun', 'deps:dependency_check', 'notes:release_notes']);
  assert.deepEqual(run.output('major'), MAJOR_OUTPUT);
  // the simulated adapter's securityRerun: a tool with no recording counts as passing
  assert.deepEqual(run.output('confirm'), CONFIRM_OUTPUT);
  // security's dependency guard is not reached: no package.json, no check
  assert.deepEqual(run.output('deps'), DEPS_OUTPUT);
  assert.deepEqual(run.output('notes'), NOTES_OUTPUT);
  assert.equal(run.status, 'success');
  assert.equal(run.error, null);
});

test('#499 a run the service starts reaches the refactor proposals step, which needs a project', LIMIT, async (t) => {
  const run = await runThroughService(t, [{ id: 'facts', type: 'refactor_proposals', action: 'facts', transitions: next('end') }]);
  assert.deepEqual(run.started, ['facts:refactor_proposals']);
  assert.equal(run.output('facts'), undefined);
  assert.equal(run.status, 'failed');
  assert.equal(run.error, 'Step "facts": refactor proposals need the project (the run\'s project, or the input project_id) and its folder (the input repo_path).');
});

test('#499 a simulated CLI run (scripts/run.js) runs the same security and release steps and filters', LIMIT, (t) => {
  const project = tempDir(t, 'pin-499-cli-project-');
  const scratch = tempDir(t, 'pin-499-cli-ws-');
  const dir = tempDir(t, 'pin-499-cli-wf-');
  const file = path.join(dir, 'pin-499.yaml');
  fs.writeFileSync(file, JSON.stringify(workflow(ownedSteps(project, 'end'))));
  const out = execFileSync(process.execPath, [
    path.join(REPO_ROOT, 'scripts', 'run.js'), '--mock', '--auto-approve', '--file', file, '--repo', project, '--task', 'pin',
  ], {
    cwd: REPO_ROOT,
    env: { ...process.env, CRAFTORIO_SIMULATION_ONLY: '1', CRAFTORIO_WORKSPACE: scratch, CRAFTORIO_MOCK_DELAY_SCALE: '0.02' },
    encoding: 'utf8',
    timeout: 50000,
  });
  // the CLI prints each finished step's output as JSON, cut at 300 characters
  const finished = (id) => out.split('\n').find((l) => l.includes(`✓ ${id}: `))?.split(`✓ ${id}: `)[1];
  const cut = (o) => JSON.stringify(o).slice(0, 300);
  assert.equal(finished('major'), cut(MAJOR_OUTPUT));
  assert.equal(finished('confirm'), cut(CONFIRM_OUTPUT));
  assert.equal(finished('deps'), cut(DEPS_OUTPUT));
  assert.equal(finished('notes'), cut(NOTES_OUTPUT));
  assert.equal(finished('wrong_flow'), undefined);
});
