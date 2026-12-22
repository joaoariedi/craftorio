// #787 the hotfix lane of fix.yaml: with `hotfix: true` the run goes reproduce → develop → the tests of the
// touched files (scope affected, never the whole suite) + a smoke test → one quick review → merge, with no full
// suite, no E2E and no wait for the whole PR CI before the merge; right after the merge the whole suite runs on
// main ("Verifying after the hotfix"): red opens a fix issue and offers "Revert the hotfix", green ends the run.
// A common fix (hotfix false) walks the same steps as before. Read from the loaded workflow (fragments expanded)
// and its transitions evaluated with the engine's own expressions (no run), a mock run:start of a fixture for
// the start's notice, and the new service area with its boundaries injected.
//
// The shape this file expects (#787):
// - fix.yaml includes the new fragment `fragments/hotfix-lane.yaml` (the app-root fragments folder the loader
//   reads, packages/engine/engine/run/load.js expandFragments) for these steps, each `{ id, fragment: hotfix-lane }`:
//   - hotfix_tests: `type: suite`, `scope: affected`, `full_fallback: false` (suite-step.js: an empty or uncomputable
//     selection never widens to the whole suite in this step; it says so)
//   - hotfix_smoke: `type: suite`, its `command` the input `smoke_command` (new, project: true) when set, else the
//     project's E2E command with `--grep "@smoke"`; display names the smoke test
//   - hotfix_review: one agent (a fast model, never Opus) whose prompt blocks only on correctness and security,
//     its output `approved` like code_review's
//   - hotfix_verify: display "Verifying after the hotfix", after the merge (Local: after push_main; Remote: after
//     pr_monitor's merge), output `status: pass | fail` (service/areas/hotfix-verify.js does the work); pass → end
//     (success, a message naming the hotfix and the green suite), fail → hotfix_red
//   - hotfix_red: a gate with a choice `{ id: revert, label: "Revert the hotfix" }`, whose transition goes to a step
//     whose id names the revert
//   The route in hotfix mode: develop → … → hotfix_tests → hotfix_smoke → hotfix_review → clean_history → the merge
//   (Local: push_main; Remote/Fork: pr_open → pr_monitor, never `ci`) → hotfix_verify. Never suite, e2e,
//   code_review, verify_change's full checks, whole_suite nor ci before the merge.
// - service/seed-runs.js: a hotfix run's start (input `hotfix` on, the workflow has `smoke_command`) logs a notice
//   saying the full suite runs after the merge, and, with no smoke command nor E2E command, that no smoke test
//   is configured.
// - packages/engine/service/areas/hotfix-verify.js, a service area `module.exports = (ctx) => ({ ... })`:
//   - ciDispatchCommand({ platform: 'gh' | 'gl', workflow, ref, dispatchable }) → argv array (gh:
//     ['gh', 'workflow', 'run', <workflow>, '--ref', <ref>]) or null when the CI cannot be started by hand
//   - async verifyAfterHotfix({ repo, mode, platform, branch, testCommand, hotfixCommit, issue, ci: { workflow,
//     dispatchable }, runSuite, exec, createIssue, notify }) with the boundaries injected:
//       runSuite({ command, cwd }) → { status: 'pass' | 'fail', failures: [{ test, file }] } (suite-step's shape)
//       exec(argv, { cwd }) → { code, stdout, stderr } (the CI dispatch)
//       createIssue({ title, body, labels }) → { url, number }
//       notify({ title, body }) (the notification center; phone push when enabled)
//     → { status: 'pass' | 'fail', issue_url, failed_tests: [names], ci_dispatched, message }
//     A red suite creates one issue (labels bug + hotfix-followup; body: the failing tests and the hotfix commit)
//     and notifies once naming it; a green one creates none and says the whole suite passed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { loadWorkflow } = require('../../engine/workflow');
const { evalExpr, render, inputDefaults } = require('../../engine/run/templates');
// the run's template filters (security_blockers…), as the service's run start installs them
require('../../domains/run/run-composition').useRunComposition();

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const FIX = path.join(ROOT, 'workflows', 'fix.yaml');
const FRAGMENT = path.join(ROOT, 'fragments', 'hotfix-lane.yaml');
// a worktree that does not exist: e2e_due reads "in doubt: a code change" (e2e-wide.js someChange), never this repository
const NO_DIR = path.join(os.tmpdir(), 'craftorio-787-no-worktree');
// one output that every step's happy transition reads as a pass
const HAPPY = {
  status: 'pass', approved: true, security_findings: [], verdict: 'verified', reproduced: true,
  state: 'merged', ci_status: 'success', pr_url: 'https://github.com/acme/widgets/pull/9', pr_number: 9,
};
const loadAreaFactory = () => require('../../service/areas/hotfix-verify');

const wfOf = () => loadWorkflow(FIX);
function stepOf(id, wf = wfOf()) {
  const s = wf.steps.find((x) => x.id === id);
  assert.ok(s, `fix.yaml has a step ${id}`);
  return s;
}
const inputsOf = (wf, more) => ({ ...inputDefaults(wf), task: 'Fix the crash', repo_path: NO_DIR, base_branch: 'main', ...more });

// the steps the engine walks from the first one when every step passes (the first matching transition each time)
function walk(more) {
  const wf = wfOf();
  const byId = new Map(wf.steps.map((s) => [s.id, s]));
  const inputs = inputsOf(wf, more);
  const seen = [];
  const steps = {};
  let id = wf.steps[0].id;
  while (id && id !== 'end' && seen.length < 40) {
    const step = byId.get(id);
    assert.ok(step, `the walk reaches a step fix.yaml has: ${id} (after ${seen.join(' → ')})`);
    seen.push(id);
    const scope = { output: HAPPY, inputs, steps, vars: {}, previous_step: seen[seen.length - 2], worktree_dir: NO_DIR, run_branch: 'fix/crash' };
    const tr = (step.transitions || []).find((x) => evalExpr(x.when, scope));
    assert.ok(tr, `a transition of ${id} matches a pass (after ${seen.join(' → ')})`);
    steps[id] = { output: HAPPY, visits: 1 };
    id = tr.goto;
  }
  return seen;
}
const BEFORE_MERGE_FORBIDDEN = ['suite', 'e2e', 'code_review', 'whole_suite', 'ci'];

test('#787 a common Local fix walks the same steps as before the hotfix lane', () => {
  assert.equal(walk({ mode: 'local', hotfix: false }).join(' → '),
    'reproduce → develop → rule_check → secret_scan → dependency_check → code_review → suite → e2e → verify_change → clean_history → push_main');
});

test('#787 a common Remote fix walks the same steps as before the hotfix lane', () => {
  assert.equal(walk({ mode: 'remote', ci: 'pr+release', hotfix: false }).join(' → '),
    'reproduce → develop → rule_check → secret_scan → dependency_check → code_review → suite → e2e → verify_change → clean_history → ci → pr_monitor');
});

test('#787 fix.yaml includes the hotfix-lane fragment for the lane\'s steps', () => {
  assert.equal(fs.existsSync(FRAGMENT), true, 'fragments/hotfix-lane.yaml exists');
  const raw = yaml.load(fs.readFileSync(FIX, 'utf8'));
  const fromLane = new Set(raw.steps.filter((s) => s.fragment === 'hotfix-lane').map((s) => s.id));
  for (const id of ['hotfix_tests', 'hotfix_smoke', 'hotfix_review', 'hotfix_verify', 'hotfix_red']) {
    assert.equal(fromLane.has(id), true, `${id} comes from the hotfix-lane fragment`);
  }
});

test('#787 a Local hotfix: tests of the touched files, smoke, one review, merge, then the whole suite on main', () => {
  const seen = walk({ mode: 'local', hotfix: true });
  const merge = seen.indexOf('push_main');
  assert.notEqual(merge, -1, `the hotfix is merged and pushed: ${seen.join(' → ')}`);
  const before = seen.slice(0, merge);
  assert.equal(before[0], 'reproduce');
  assert.equal(before[1], 'develop');
  for (const id of BEFORE_MERGE_FORBIDDEN) assert.equal(before.includes(id), false, `${id} before the merge: ${seen.join(' → ')}`);
  assert.equal(before.indexOf('hotfix_tests') > 1, true, `hotfix_tests after develop: ${seen.join(' → ')}`);
  assert.equal(before.indexOf('hotfix_smoke') > 1, true, `hotfix_smoke after develop: ${seen.join(' → ')}`);
  assert.equal(before.filter((id) => id === 'hotfix_review').length, 1, `exactly one review: ${seen.join(' → ')}`);
  assert.equal(seen[seen.length - 1], 'hotfix_verify', `the run ends verifying after the hotfix: ${seen.join(' → ')}`);
});

test('#787 a Remote hotfix opens its PR and merges with no wait for the whole CI, then verifies main', () => {
  const seen = walk({ mode: 'remote', ci: 'pr+release', hotfix: true });
  const merge = seen.indexOf('pr_monitor');
  assert.notEqual(merge, -1, `the PR is merged by the run: ${seen.join(' → ')}`);
  const before = seen.slice(0, merge);
  for (const id of BEFORE_MERGE_FORBIDDEN) assert.equal(before.includes(id), false, `${id} before the merge: ${seen.join(' → ')}`);
  assert.equal(before.includes('hotfix_tests'), true);
  assert.equal(before.includes('hotfix_smoke'), true);
  assert.equal(before.filter((id) => id === 'hotfix_review').length, 1);
  assert.equal(seen[seen.length - 1], 'hotfix_verify', `after the merge: ${seen.join(' → ')}`);
});

test('#787 hotfix_tests runs only the tests the change reaches, never widened to the whole suite', () => {
  const s = stepOf('hotfix_tests');
  assert.equal(s.type, 'suite');
  assert.equal(s.scope, 'affected');
  assert.equal(s.full_fallback, false);
});

test('#787 hotfix_smoke runs the project\'s smoke command, else the E2E scenarios tagged @smoke', () => {
  const s = stepOf('hotfix_smoke');
  assert.equal(s.type, 'suite');
  assert.match(String(s.display), /smoke/i);
  assert.equal(render(s.command, { inputs: { smoke_command: 'npm run smoke', e2e_command: 'npm run test:e2e' } }).trim(), 'npm run smoke');
  const fromE2e = render(s.command, { inputs: { smoke_command: '', e2e_command: 'npx playwright test' } });
  assert.match(fromE2e, /npx playwright test/);
  assert.match(fromE2e, /@smoke/);
});

test('#787 hotfix_review is one quick review: a fast model, blocking only on correctness and security', () => {
  const wf = wfOf();
  const s = stepOf('hotfix_review', wf);
  assert.ok(s.agent, 'the review has one agent');
  const model = String(wf.agents[s.agent].model);
  assert.doesNotMatch(model, /opus/i, `a fast model: ${model}`);
  assert.match(String(s.prompt), /correctness/i);
  assert.match(String(s.prompt), /security/i);
});

test('#787 hotfix_verify is "Verifying after the hotfix": green ends the run well and says so, red goes to hotfix_red', () => {
  const s = stepOf('hotfix_verify');
  assert.match(String(s.display), /verifying after the hotfix/i);
  const scope = (output) => ({ output, inputs: { hotfix: true, base_branch: 'main' }, steps: {}, vars: {} });
  const green = s.transitions.find((x) => evalExpr(x.when, scope({ status: 'pass' })));
  assert.equal(green.goto, 'end');
  assert.equal(green.status === undefined || green.status === 'success', true, `status: ${green.status}`);
  assert.match(render(green.message || '', scope({ status: 'pass' })), /hotfix/i);
  const red = s.transitions.find((x) => evalExpr(x.when, scope({ status: 'fail', issue_url: 'https://github.com/acme/widgets/issues/12' })));
  assert.equal(red.goto, 'hotfix_red');
});

test('#787 a red suite after the hotfix offers "Revert the hotfix" in one click', () => {
  const s = stepOf('hotfix_red');
  const choice = (s.choices || []).find((c) => c.id === 'revert');
  assert.ok(choice, 'hotfix_red has a revert choice');
  assert.equal(choice.label, 'Revert the hotfix');
  const tr = s.transitions.find((x) => evalExpr(x.when, { choice: 'revert', inputs: { hotfix: true }, output: {}, steps: {}, vars: {} }));
  assert.match(String(tr.goto), /revert/);
});

test('#787 the remote CI on main is started by hand when the platform allows it', () => {
  const area = loadAreaFactory()({});
  assert.equal(area.ciDispatchCommand({ platform: 'gh', workflow: 'ci.yml', ref: 'main', dispatchable: true }).join(' '), 'gh workflow run ci.yml --ref main');
  assert.equal(area.ciDispatchCommand({ platform: 'gh', workflow: 'ci.yml', ref: 'main', dispatchable: false }), null);
});

// the injected boundaries of verifyAfterHotfix, each call recorded
function boundaries(suite) {
  const calls = { suite: [], exec: [], issues: [], notices: [] };
  return {
    calls,
    deps: {
      runSuite: async (a) => { calls.suite.push(a); return suite; },
      exec: async (argv, o) => { calls.exec.push({ argv, o }); return { code: 0, stdout: '', stderr: '' }; },
      createIssue: async (a) => { calls.issues.push(a); return { url: 'https://github.com/acme/widgets/issues/12', number: 12 }; },
      notify: (n) => { calls.notices.push(n); },
    },
  };
}
const HOTFIX_RUN = {
  repo: NO_DIR, mode: 'remote', platform: 'gh', branch: 'main', testCommand: 'npm test', hotfixCommit: '1a2b3c4',
  issue: 'https://github.com/acme/widgets/issues/7', ci: { workflow: 'ci.yml', dispatchable: true },
};

test('#787 a red whole suite after the hotfix opens a fix issue with the failing tests and the commit, and notifies', async () => {
  const { calls, deps } = boundaries({ status: 'fail', failures: [{ test: 'session refresh keeps the user', file: 'test/session.test.js' }] });
  const out = await loadAreaFactory()({}).verifyAfterHotfix({ ...HOTFIX_RUN, ...deps });
  assert.equal(out.status, 'fail');
  assert.equal(calls.suite.length, 1);
  assert.equal(calls.suite[0].command, 'npm test');
  assert.equal(calls.issues.length, 1);
  assert.equal([...calls.issues[0].labels].sort().join(','), 'bug,hotfix-followup');
  assert.match(calls.issues[0].body, /session refresh keeps the user/);
  assert.match(calls.issues[0].body, /1a2b3c4/);
  assert.equal(out.issue_url, 'https://github.com/acme/widgets/issues/12');
  assert.equal(calls.notices.length, 1);
  assert.match(`${calls.notices[0].title} ${calls.notices[0].body}`, /issues\/12/);
  assert.equal(calls.exec.map((c) => c.argv.join(' ')).join('|'), 'gh workflow run ci.yml --ref main');
  assert.equal(out.ci_dispatched, true);
});

test('#787 a green whole suite after the hotfix opens no issue and says the suite passed', async () => {
  const { calls, deps } = boundaries({ status: 'pass', failures: [] });
  const out = await loadAreaFactory()({}).verifyAfterHotfix({ ...HOTFIX_RUN, mode: 'local', ci: { workflow: 'ci.yml', dispatchable: false }, ...deps });
  assert.equal(out.status, 'pass');
  assert.equal(calls.issues.length, 0);
  assert.equal(out.issue_url || '', '');
  assert.equal(out.ci_dispatched, false);
  assert.match(out.message, /(whole|full) suite/i);
  assert.match(out.message, /pass|green/i);
});

// #787 the start says what the lane runs and postpones: a mock run:start of a fixture with fix.yaml's hotfix inputs
const FIXTURE = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-787
inputs:
  task: { type: string, default: "" }
  base_branch: { type: string, default: "main" }
  production_branch: { type: string, default: "" }
  work_branch: { type: string, default: "" }
  hotfix: { type: boolean, default: false }
  mode: { type: string, enum: [local, remote, fork], default: local }
  test_command: { type: string, default: "" }
  smoke_command: { type: string, default: "" }
  e2e_command: { type: string, default: "" }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "{{ inputs.task }}"
`;

test('#787 a hotfix\'s start says the whole suite runs after the merge and that no smoke test is configured', async (t) => {
  const { makeService, until } = require('../service/helpers');
  const { service, api } = makeService(t);
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-787.yaml'), FIXTURE);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hotfix-787-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const p = await api['projects:create']({ name: 'Hotfix787', folder });
  const events = [];
  const onEv = (ev) => events.push(ev);
  service.events.on('run:event', onEv);
  t.after(() => service.events.off('run:event', onEv));
  const { runId } = await api['run:start']({ file: 'fixture-787.yaml', inputs: { task: 'Fix the crash', hotfix: true, mode: 'local' }, mock: true, projectId: p.id, workspace: true });
  await until(() => events.some((e) => e.run_id === runId && e.type === 'workflow.finished'));
  const log = events.filter((e) => e.run_id === runId && e.type === 'log').map((e) => String(e.message || ''));
  assert.ok(log.some((l) => /(whole|full) suite/i.test(l) && /after the merge/i.test(l)), `the log says the whole suite runs after the merge: ${log.join(' | ')}`);
  assert.ok(log.some((l) => /smoke/i.test(l) && /\bno\b|not configured|none/i.test(l)), `the log says no smoke test is configured: ${log.join(' | ')}`);
});

// #787 review round 2: the develop step's second visit tells the developer why the hotfix lane sent it back
// (fragments/fix-pipeline.yaml develop prompt), rendered with the engine's own templates.
function developAgain(steps, previous_step, more = {}) {
  const wf = wfOf();
  return render(stepOf('develop', wf).prompt, {
    agent: 'developer', run_dir: 'C:/runs/r1', inputs: inputsOf(wf, { mode: 'local', hotfix: true, ...more }), vars: {},
    previous_step, steps: { develop: { visits: 2, output: { branch: 'fix/crash' } }, ...steps },
  });
}
const BLOCKER = { cwe: 'CWE-89', severity: 'high', confidence: 'high', file: 'src/db.js', line: 12, exploit: 'a crafted id reads every row', fix: 'bind the parameter' };
const NOTE = { cwe: 'CWE-200', severity: 'low', confidence: 'medium', file: 'src/log.js', line: 3, exploit: 'logs the path', fix: 'drop it' };

test('#787 develop after red module tests or a red smoke quotes each one\'s message', () => {
  const p = developAgain({
    hotfix_tests: { output: { status: 'fail', message: 'test/cart.test.js: totals the cart' } },
    hotfix_smoke: { output: { status: 'fail', message: 'smoke: the home page returns 500' } },
  }, 'hotfix_smoke');
  assert.equal(p.includes('The module tests failed (hotfix): test/cart.test.js: totals the cart'), true, p);
  assert.equal(p.includes('The smoke test failed (hotfix): smoke: the home page returns 500'), true, p);
});

test('#787 develop after green or empty module tests and smoke says nothing about them', () => {
  const p = developAgain({
    hotfix_tests: { output: { status: 'pass', message: 'ok' } },
    hotfix_smoke: { output: { status: 'not_run', message: 'nothing selected' } },
  }, 'hotfix_review');
  assert.deepEqual([/module tests failed/i.test(p), /smoke test failed/i.test(p)], [false, false]);
});

test('#787 develop after the quick review asked for changes lists its findings and its blocking security findings', () => {
  const p = developAgain({ hotfix_review: { output: { approved: false, findings: ['the guard skips an empty cart'], security_findings: [BLOCKER, NOTE] } } }, 'hotfix_review');
  assert.equal(p.includes('The quick review (hotfix) asked for changes:'), true, p);
  assert.equal(p.includes('- the guard skips an empty cart'), true, p);
  assert.equal(p.includes('blocking security findings'), true, p);
  assert.equal(p.includes('- CWE-89 (high) src/db.js:12: a crafted id reads every row. Fix: bind the parameter'), true, p);
  assert.equal(p.includes('CWE-200'), false, `a non-blocking note is not sent back: ${p}`);
});

test('#787 develop after an approved quick review with a blocking security finding names only the finding', () => {
  const p = developAgain({ hotfix_review: { output: { approved: true, findings: ['a style nit'], security_findings: [BLOCKER] } } }, 'hotfix_review');
  assert.equal(p.includes('asked for changes'), false, p);
  assert.equal(p.includes('a style nit'), false, p);
  assert.equal(p.includes('- CWE-89 (high) src/db.js:12'), true, p);
});

test('#787 develop quotes the owner\'s note only when it comes back from hotfix_validate', () => {
  const validate = { hotfix_validate: { output: { approved: false, feedback: 'Keep the old error code' } } };
  assert.equal(developAgain(validate, 'hotfix_validate').includes('The owner\'s note: Keep the old error code'), true);
  assert.equal(developAgain(validate, 'hotfix_tests').includes('The owner\'s note'), false);
});

test('#787 a common fix\'s develop round has none of the hotfix lines', () => {
  const p = developAgain({ suite: { output: { status: 'fail', message: 'test/a.test.js failed' } } }, 'suite', { hotfix: false });
  assert.equal(p.includes('The test suite failed: test/a.test.js failed'), true, p);
  assert.deepEqual([/\(hotfix\)/.test(p), /owner's note/.test(p)], [false, false]);
});

// #787 review round 2: bring_pr with nothing to bring after a hotfix whose whole suite was not green ends partial
// (the work branch has the hotfix, the base's suite does not pass); without that note it ends well (#611)
function bringTaken(vars) {
  const scope = {
    output: { pr_url: '', pr_number: 0, conflict: false, detail: 'pull request create failed: No commits between hml and fix/crash' },
    inputs: { mode: 'remote', hotfix: true, base_branch: 'prod', production_branch: 'prod', work_branch: 'hml' }, steps: {}, vars,
  };
  const tr = (stepOf('bring_pr').transitions || []).find((x) => evalExpr(x.when, scope));
  return { goto: tr.goto, status: tr.status || 'success', message: render(tr.message || '', scope) };
}

test('#787 bring_pr with nothing to bring after a red whole suite ends partial and names why', () => {
  const tr = bringTaken({ hotfix_not_green: 'the whole suite is red after the merge: 2 tests failed' });
  assert.deepEqual([tr.goto, tr.status], ['end', 'partial']);
  assert.equal(tr.message.includes('the whole suite is red after the merge: 2 tests failed'), true, tr.message);
  assert.equal(tr.message.includes('hml'), true, tr.message);
});

test('#787 bring_pr with nothing to bring after a green hotfix still ends well', () => {
  const tr = bringTaken({});
  assert.deepEqual([tr.goto, tr.status], ['end', 'success']);
  assert.equal(/nothing to bring/i.test(tr.message), true, tr.message);
});
