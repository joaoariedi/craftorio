// #1139: environment, code and unknown failures told apart in the Probe, the build and CI (engine/failure-kind.js).
// Simulated, no network, no real command: the Probe's build runs through runCheck with a fake `run` that prints what a
// shell prints for a missing `cargo`; the gates are the workflows' own transitions evaluated on agent outputs.
// - the Probe's report gives a missing build tool `environment`, its evidence and a recovery step (install, probe
//   again), never a code change;
// - the build (feature.yaml, test-pipeline.yaml) and CI (pr-pipeline.yaml) stop at build_failed / ci_failed for an
//   environment or unknown failure, with the kind, evidence and recovery in the gate's text; a code failure still
//   goes to the developer;
// - a broken manifest the diff introduced is code; the same tool missing on base and branch stays environment
//   whatever manifest the change touches; conflicting evidence is unknown, and unknown is never environment.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadWorkflow, evalExpr, render } = require('../../engine/workflow');
const { runCheck } = require('../../engine/check-step');
const { classifyFailure, environmentSignal, outputFailure } = require('@craftorio/shared/failure-kind.cjs');
const { stepOutcome } = require('../../domains/probe/step-outcome');
const { buildReport } = require('../../domains/probe/report');

const root = path.join(__dirname, '..', '..', '..', '..');
const CARGO_MISSING = 'sh: 1: cargo: not found';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-failure-1139-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

const scopeOf = (output, steps = {}) => ({
  inputs: { base_branch: 'main', task: 't', repo_path: '/repos/demo' }, vars: {}, output, choice: null, approved: false, rejected: false,
  steps, worktree_dir: '', run_dir: '/runs/r', run_id: 'r', run_branch: 'run/r', previous_step: null, trail: [], no_test_command: false,
});
// the first transition of a step whose `when` holds
function take(step, scope) {
  for (const tr of step.transitions || []) {
    if (!tr.when || evalExpr(String(tr.when), scope)) return tr;
  }
  return null;
}
const stepOf = (wf, id) => {
  const step = wf.steps.find((s) => s.id === id);
  assert.ok(step, `step ${id}`);
  return step;
};
const feature = () => loadWorkflow(path.join(root, 'workflows', 'feature.yaml'));
const fix = () => loadWorkflow(path.join(root, 'workflows', 'fix.yaml'));

const build = (extra) => ({ build_status: 'failed', vulnerabilities: { critical: 0, high: 0, moderate: 0, low: 0 }, report: 'cargo build failed', ...extra });
const ci = (extra) => ({ pr_url: 'https://github.com/acme/demo/pull/7', pr_number: 7, ci_status: 'failed', failure_log: 'job build / step Build', ...extra });

// ---- the shared rule ---------------------------------------------------------------------------------------------

test('#1139 the shared detection names the missing tool, a module, or nothing', () => {
  assert.deepEqual(environmentSignal(CARGO_MISSING), { reason: 'command_missing', tool: 'cargo' });
  assert.deepEqual(environmentSignal('Error: Cannot find module \'left-pad\''), { reason: 'module_missing' });
  assert.equal(environmentSignal('docs: a.md: not found'), null, 'a finding is no signal');
  assert.equal(environmentSignal('error[E0308]: mismatched types'), null);
});

test('#1139 a missing tool with no diff evidence is environment; on base and branch it stays environment despite a manifest change', () => {
  assert.equal(classifyFailure({ branch: { failed: true, text: CARGO_MISSING } }).kind, 'environment');
  const both = classifyFailure({ branch: { failed: true, text: CARGO_MISSING }, base: { failed: true, text: CARGO_MISSING }, manifestChanged: true, claimed: 'code' });
  assert.equal(both.kind, 'environment', 'an unrelated manifest change does not hide it');
  assert.ok(both.evidence.some((e) => e.includes('`cargo`')), both.evidence.join('; '));
});

test('#1139 a broken manifest the diff introduced is code', () => {
  // the base installs; the branch's edited lockfile does not
  const r = classifyFailure({ branch: { failed: true, text: 'npm ERR! Invalid package.json: Unexpected token' }, base: { failed: false }, manifestChanged: true });
  assert.equal(r.kind, 'code');
  // the branch alone misses a module after its manifest change: the diff caused it
  assert.equal(classifyFailure({ branch: { failed: true, text: 'Cannot find module \'x\'' }, base: { failed: false }, manifestChanged: true }).kind, 'code');
});

test('#1139 conflicting evidence stays unknown, never environment', () => {
  const cases = [
    // the tool is missing only on the branch, the change touches no manifest, nobody says code
    { branch: { failed: true, text: CARGO_MISSING }, base: { failed: false } },
    // a different tool missing on each side
    { branch: { failed: true, text: CARGO_MISSING }, base: { failed: true, text: 'sh: 1: rustc: not found' } },
    // the base fails too with no signal and nobody says environment
    { branch: { failed: true, text: 'error: linking failed' }, base: { failed: true, text: 'error: linking failed' }, claimed: 'code' },
    // a missing tool, a manifest change, the base not checked
    { branch: { failed: true, text: CARGO_MISSING }, manifestChanged: true, claimed: 'infra' },
    // the agent's own unknown
    { branch: { failed: true, text: 'the log could not be read' }, claimed: 'unknown' },
  ];
  for (const c of cases) assert.equal(classifyFailure(c).kind, 'unknown', JSON.stringify(c));
});

test('#1139 an agent output with no evidence keeps its label (infra is environment, none is code)', () => {
  assert.equal(outputFailure(build({ failure_class: 'infra', report: 'EBUSY: resource busy' }), 'build_status').kind, 'environment');
  assert.equal(outputFailure(build({ failure_class: 'code', report: 'error[E0308]' }), 'build_status').kind, 'code');
  assert.equal(outputFailure(ci({}), 'ci_status').kind, 'code', 'an unlabelled red went to the developer and still does');
  assert.equal(outputFailure(build({ build_status: 'success' }), 'build_status'), null);
});

// ---- the Probe ---------------------------------------------------------------------------------------------------

test('#1139 Probe: a build command missing on the base is environment with its evidence and an install step, no code change', async (t) => {
  const dir = tmpDir(t);
  const logs = tmpDir(t);
  // what a shell prints for `cargo build` on a machine without the toolchain
  const fakeRun = async ({ logFile }) => { fs.writeFileSync(logFile, `${CARGO_MISSING}\n`); return { code: 127 }; };
  const out = await runCheck({ dir, command: 'cargo build', logFile: path.join(logs, 'build.log'), run: fakeRun, sweep: false });
  assert.equal(out.failure_kind, 'environment');
  const outcome = stepOutcome('check', out);
  assert.equal(outcome?.status, 'missing_tool');
  assert.equal(outcome?.failure_kind, 'environment');
  const report = buildReport({ steps: [{ id: 'build', label: 'Build', kind: 'check', status: outcome.status, tool: outcome.tool, failure_kind: outcome.failure_kind, tries: [{ command: 'cargo build', status: 'fail' }] }] });
  const row = report.steps[0];
  assert.equal(row.failure_kind, 'environment');
  assert.match(row.evidence, /`cargo` not found/);
  assert.match(row.recovery, /install `cargo`.*probe again/);
  assert.doesNotMatch(`${row.recovery} ${row.what_to_do}`, /the developer|fix (it|the change)|commit/i, 'no code change proposed');
});

test('#1139 Probe: a build that runs and fails is code, a timeout is unknown', () => {
  const failed = stepOutcome('check', { status: 'fail', failure_kind: 'rules', exit_code: 101, cause: 'error[E0308]: mismatched types', findings: [] });
  assert.equal(failed?.failure_kind, 'code');
  const timedOut = stepOutcome('check', { status: 'fail', failure_kind: 'rules', exit_code: null, cause: '`cargo build` timed out after 1800 s', findings: [] });
  assert.equal(timedOut?.failure_kind, 'unknown');
  const row = buildReport({ steps: [{ id: 'build', status: 'fail', failure_kind: 'unknown', why: timedOut.why, tries: [] }] }).steps[0];
  assert.equal(row.failure_kind, 'unknown');
  assert.match(row.recovery, /base branch/);
});

// ---- the gates ---------------------------------------------------------------------------------------------------

test('#1139 build (feature): environment and unknown stop at build_failed with no developer round; code goes to the developer', () => {
  const step = stepOf(feature(), 'build');
  const env = take(step, scopeOf(build({ failure_class: 'code', failure_evidence: CARGO_MISSING, base_status: 'failed', base_evidence: CARGO_MISSING, manifest_changed: true })));
  assert.equal(env?.goto, 'build_failed');
  assert.equal(env?.delegate, undefined, 'no developer round');
  const unknown = take(step, scopeOf(build({ failure_class: 'unknown' })));
  assert.equal(unknown?.goto, 'build_failed');
  assert.equal(unknown?.delegate, undefined);
  const code = take(step, scopeOf(build({ failure_class: 'code', report: 'npm ERR! Invalid package.json', base_status: 'passed', manifest_changed: true })));
  assert.equal(code?.delegate?.agent, 'developer');
});

test('#1139 build_failed shows the kind, the evidence and the recovery', () => {
  const gate = stepOf(feature(), 'build_failed');
  const output = build({ failure_class: 'infra', failure_evidence: CARGO_MISSING });
  const text = render(String(gate.message), scopeOf({}, { build: { output } }));
  assert.match(text, /because of the environment/);
  assert.match(text, /Kind: environment/);
  assert.match(text, /`cargo` not found/);
  assert.match(text, /install `cargo`.*build again/);
  const summary = render(String(gate.summary), scopeOf({}, { build: { output: build({ failure_class: 'unknown' }) } }));
  assert.match(summary, /cannot tell the environment from the change/);
  assert.match(summary, /Kind: unknown/);
});

test('#1139 deps: the install and the build follow the same rule', () => {
  const wf = loadWorkflow(path.join(root, 'workflows', 'deps.yaml'));
  const buildStep = stepOf(wf, 'build');
  assert.equal(take(buildStep, scopeOf(build({ failure_evidence: CARGO_MISSING })))?.goto, 'build_failed');
  assert.equal(take(buildStep, scopeOf(build({ failure_class: 'code' }), { update: { output: {} } }))?.goto, 'update', 'code: back to the update');
  const install = stepOf(wf, 'install');
  const failedInstall = (extra) => ({ install_status: 'failed', report: 'npm ci failed', ...extra });
  // the same tool missing on the base: environment, even though the update edits the lockfile
  assert.equal(take(install, scopeOf(failedInstall({ failure_class: 'code', failure_evidence: 'sh: 1: pnpm: not found', base_status: 'failed', manifest_changed: true })))?.goto, 'build_failed');
  // the update's lockfile is broken, the base installs: code, back to the update
  assert.equal(take(install, scopeOf(failedInstall({ failure_class: 'code', base_status: 'passed', manifest_changed: true })))?.goto, 'update');
});

test('#1139 CI: environment and unknown stop at ci_failed with their brief; code is corrected by the developer', () => {
  const wf = fix();
  const step = stepOf(wf, 'ci');
  const env = take(step, scopeOf(ci({ failure_class: 'code', failure_evidence: 'cargo: command not found', base_status: 'failed' })));
  assert.equal(env?.goto, 'ci_failed');
  assert.equal(env?.delegate, undefined);
  assert.equal(take(step, scopeOf(ci({ failure_class: 'unknown' })))?.goto, 'ci_failed');
  assert.equal(take(step, scopeOf(ci({ failure_class: 'code', failure_log: 'test cart totals failed' })))?.delegate?.agent, 'developer');
  const gate = stepOf(wf, 'ci_failed');
  const output = ci({ failure_class: 'unknown', failure_evidence: 'the job log could not be read' });
  const text = render(String(gate.message), scopeOf({}, { ci: { output } }));
  assert.match(text, /Kind: unknown/);
  assert.match(text, /check again/);
  assert.match(render(String(gate.recommend), scopeOf({}, { ci: { output } })), /^retry:/);
  assert.match(render(String(gate.recommend), scopeOf({}, { ci: { output: ci({ failure_class: 'code' }) } })), /^correct:/);
});

// the mock provider answers an enum with its first value and a boolean with true (engine/providers.js): a label with no
// evidence of its own keeps its route, and the wait's infra_output never inherits the agent's last evidence
test('#1139 the evidence fields default to no evidence: a labelled failure keeps its route under the mock', () => {
  for (const [file, id] of [['feature.yaml', 'build'], ['fix.yaml', 'ci'], ['deps.yaml', 'build'], ['deps.yaml', 'install']]) {
    const step = stepOf(loadWorkflow(path.join(root, 'workflows', file)), id);
    assert.equal(step.output_schema.properties.base_status.enum[0], 'not_checked', `${file} ${id}: the default says nothing of the base`);
  }
  const step = stepOf(fix(), 'ci');
  const infra = step.wait.infra_output;
  assert.equal(infra.base_status, 'not_checked');
  assert.equal(infra.manifest_changed, false);
  // what wait-probe.js finishWith builds: the agent's last output (stale evidence), the infra_output over it
  const out = { ...ci({ base_status: 'passed', manifest_changed: true, failure_evidence: 'a stale line' }), ...infra, failure_log: 'no check started', failure_evidence: 'no check started' };
  assert.equal(take(step, scopeOf(out))?.goto, 'ci_failed', 'the platform reading is the owner\'s, never the developer\'s');
  assert.equal(take(step, scopeOf(ci({ failure_class: 'infra', base_status: 'not_checked', manifest_changed: true })))?.goto, 'ci_failed');
  assert.equal(take(step, scopeOf(ci({ failure_class: 'code', base_status: 'not_checked', manifest_changed: true })))?.delegate?.agent, 'developer');
});
