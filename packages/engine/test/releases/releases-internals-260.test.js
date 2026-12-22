// Releases (#260), internal details the acceptance tests do not cover: the release history file and
// the next release (packages/engine/domains/releases/releases.js), a Ship that origin rejects or whose tag exists elsewhere, the
// cut line's state through an edit, a release run and a resume (packages/engine/domains/roadmap/roadmap.js), and the engine's
// `ship:` transition (where it is accepted; a simulation pushes nothing). Throwaway repositories in
// os.tmpdir() with a local bare origin, as in test/releases-260.test.js.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const releases = require('../../domains/releases/releases');
const roadmaps = require('../../domains/roadmap/roadmap');
const { WorkflowRun, loadWorkflow } = require('../../engine/workflow');
const machineActions = require('../../engine/machine-actions');
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

// No user git config (identity, hooks, aliases), as on CI.
const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gitcfg-')), 'config');
fs.writeFileSync(emptyConfig, '');
process.env.GIT_CONFIG_GLOBAL = emptyConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function tmp(t, prefix) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

function commit(cwd, file, text, msg = file) {
  fs.writeFileSync(path.join(cwd, file), text);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', msg);
  return git(cwd, 'rev-parse', 'HEAD');
}

// origin (bare) + repo (main checked out) with one local commit not pushed
function fixture(t) {
  const dir = tmp(t, 'release-int-');
  const origin = path.join(dir, 'origin.git');
  const repo = path.join(dir, 'repo');
  git(dir, 'init', '-q', '--bare', origin);
  git(dir, 'clone', '-q', origin, repo);
  git(repo, 'checkout', '-q', '-b', 'main');
  commit(repo, 'a.txt', 'a\n', 'init');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  const local = commit(repo, 'b.txt', 'b\n', 'Add a /health endpoint (#12)');
  return { dir, origin, repo, local };
}
const originTags = (f) => git(f.origin, 'tag', '--list');

// ---- packages/engine/domains/releases/releases.js ------------------------------------------------------------------------------

test('tagName: a release name as a git tag (#260)', () => {
  assert.equal(releases.tagName('  v1.4  '), 'v1.4');
  assert.equal(releases.tagName('Sprint 12: beta'), 'Sprint-12-beta');
  assert.equal(releases.tagName('..'), '');
});

test('the release history: recorded releases, the next notes, the released issues (#260)', (t) => {
  const dir = tmp(t, 'release-hist-');
  assert.deepEqual(releases.readReleases(dir, 'p'), { releases: [], next: { notes: '' } });
  releases.saveNextNotes(dir, 'p', '  My notes  ');
  assert.equal(releases.readReleases(dir, 'p').next.notes, 'My notes');
  releases.recordRelease(dir, 'p', { version: 'v1', tag: 'v1', date: '2026-01-01T00:00:00Z', issues: [{ number: 12, title: 'A' }] });
  releases.recordRelease(dir, 'p', { version: 'v2', tag: 'v2', date: '2026-02-01T00:00:00Z', issues: [{ number: 12, title: 'A' }, { number: 14, title: 'C' }] });
  const h = releases.readReleases(dir, 'p');
  assert.deepEqual(h.releases.map((r) => [r.version, r.status]), [['v1', 'shipped'], ['v2', 'shipped']]);
  assert.equal(h.next.notes, '', 'a shipped release starts the next one with empty notes');
  assert.equal(releases.lastRelease(h).version, 'v2');
  assert.throws(() => releases.recordRelease(dir, 'p', { version: '  ' }), /no version/);
});

test('nextRelease: the runs merged locally since the last release, their issues and the commits not pushed (#260)', () => {
  const run = (runId, finishedAt, issues, over = {}) => ({ runId, workflow: 'local-hero', status: 'success', mock: false, startedAt: finishedAt, finishedAt, issues, localMerge: { base: 'main' }, costUsd: 1.25, ...over });
  const next = releases.nextRelease({
    history: { releases: [{ version: 'v1', date: '2026-01-10T00:00:00Z' }], next: { notes: '' } },
    runs: [
      run('old', '2026-01-09T00:00:00Z', [{ number: 1, title: 'Before the release' }]),
      run('r2', '2026-01-12T00:00:00Z', [{ number: 3, title: 'Third' }]),
      run('r1', '2026-01-11T00:00:00Z', [{ number: 2 }]),
      run('sim', '2026-01-12T00:00:00Z', [{ number: 5, title: 'Simulated' }], { mock: true }),
      run('unmerged', '2026-01-12T00:00:00Z', [{ number: 6, title: 'Not merged' }], { localMerge: null }),
    ],
    local: { commits: [{ sha: 'a' }, { sha: 'b' }, { sha: 'c' }], issues: [4, 3] },
    issues: [{ number: 2, title: 'Second' }, { number: 4, title: 'Fourth' }],
    version: 'v2',
  });
  assert.deepEqual(next.issues, [{ number: 2, title: 'Second' }, { number: 3, title: 'Third' }, { number: 4, title: 'Fourth' }]);
  assert.deepEqual(next.runs.map((r) => r.runId), ['r1', 'r2']);
  assert.equal(next.commits, 3);
  assert.equal(next.cost, 2.5);
  assert.equal(next.generated, true);
  assert.ok(next.notes.includes('v2') && next.notes.includes('#4 Fourth'));
  const edited = releases.nextRelease({ history: { releases: [], next: { notes: 'Mine' } } });
  assert.equal(edited.notes, 'Mine');
  assert.equal(edited.generated, false);
});

test('historyText names the issues, the runs with their folders and the commits (#260)', () => {
  const text = releases.historyText(
    { since: '2026-01-10T00:00:00Z', issues: [{ number: 2, title: 'Second' }], runs: [{ runId: 'r1', workflow: 'local-hero', title: 'Second' }] },
    { runsDir: path.join('ws', 'runs'), commits: [{ sha: '0123456789abcdef', subject: 'Fix it' }] },
  );
  assert.ok(text.includes('#2 Second'));
  assert.ok(text.includes(path.join('ws', 'runs', 'r1')));
  assert.ok(text.includes('01234567 Fix it'));
});

test('testResults reads the unit and E2E suite outputs of a release run (#260)', () => {
  const steps = { unit: { output: { kind: 'suite', status: 'pass', passed: 412, failed: 0 } }, e2e: { output: { kind: 'suite', status: 'fail' } }, ship: { output: { choice: 'ship' } } };
  assert.deepEqual(releases.testResults(steps), { unit: { status: 'pass', passed: 412, failed: 0 }, e2e: { status: 'fail' } });
  assert.deepEqual(releases.testResults({}), {});
});

test('shipRelease: a push origin rejects ships nothing and tags nothing (#260)', async (t) => {
  const f = fixture(t);
  // origin/main moved: another clone pushed a commit
  const other = path.join(f.dir, 'other');
  git(f.dir, 'clone', '-q', f.origin, other);
  commit(other, 'c.txt', 'c\n', 'elsewhere');
  git(other, 'push', '-q', 'origin', 'HEAD:main');
  const moved = git(f.origin, 'rev-parse', 'refs/heads/main');
  await assert.rejects(releases.shipRelease({ repo: f.repo, base: 'main', tag: 'v1.2.0' }), /update the local main/);
  assert.equal(git(f.origin, 'rev-parse', 'refs/heads/main'), moved, 'origin/main is untouched');
  assert.equal(originTags(f), '');
  assert.equal(git(f.repo, 'tag', '--list'), '');
});

test('shipRelease: a tag that exists at another commit is refused; shipping twice is safe (#260)', async (t) => {
  const f = fixture(t);
  git(f.repo, 'tag', 'v1', 'HEAD~1');
  await assert.rejects(releases.shipRelease({ repo: f.repo, base: 'main', tag: 'v1' }), /already names another commit/);
  assert.equal(originTags(f), '');
  assert.notEqual(git(f.origin, 'rev-parse', 'refs/heads/main'), f.local, 'a refused tag pushes nothing');
  // the local base is not the commit the release was checked on: nothing goes out either
  await assert.rejects(releases.shipRelease({ repo: f.repo, base: 'main', tag: 'v2', expect: git(f.repo, 'rev-parse', 'HEAD~1') }), /not at the commit the release was checked on/);
  assert.notEqual(git(f.origin, 'rev-parse', 'refs/heads/main'), f.local);
  const first = await releases.shipRelease({ repo: f.repo, base: 'main', tag: 'Sprint 12' });
  assert.equal(first.tag, 'Sprint-12');
  assert.equal(first.pushed, true);
  const again = await releases.shipRelease({ repo: f.repo, base: 'main', tag: 'Sprint 12' });
  assert.equal(again.pushed, false, 'nothing left to push');
  assert.equal(git(f.origin, 'rev-parse', 'refs/tags/Sprint-12^{commit}'), f.local);
  await assert.rejects(releases.shipRelease({ repo: f.repo, base: 'main', tag: '  ' }), /name or version/);
});

// ---- packages/engine/domains/roadmap/roadmap.js: the cut line's state -----------------------------------------------------------

const stageOf = (id, number, over = {}) => ({ id, name: '', items: [{ id: `i${number}`, workflow: 'a.yaml', number }], ...over });
// #555: the cut line is a release entry of its own between the stages (its id, not a stage's)
const releaseOf = (name, over = {}) => ({ kind: 'release', name, ...over });
const entryOf = (r) => r.stages.find((s) => s.kind === 'release');
const lineOf = (e) => Object.fromEntries(['name', 'status', 'runId'].filter((k) => e?.[k] !== undefined).map((k) => [k, e[k]]));

test('an edit keeps the cut line\'s release state under the same name, never takes it from the edit, and a rename starts over (#260)', (t) => {
  const dir = tmp(t, 'roadmap-line-');
  const saved = roadmaps.saveStages(dir, 'p', [stageOf(null, 1), releaseOf('v1', { status: 'shipped' }), stageOf(null, 2)]);
  const rel = entryOf(saved);
  assert.deepEqual(lineOf(rel), { name: 'v1' }, 'an edit cannot mark a release shipped');
  roadmaps.setRelease(dir, 'p', rel.id, { status: 'held', runId: 'r9' });
  const kept = entryOf(roadmaps.saveStages(dir, 'p', roadmaps.readRoadmap(dir, 'p').stages.map((s) => (s.kind === 'release' ? { ...s, name: ' v1 ', status: undefined, runId: undefined } : s))));
  assert.deepEqual(lineOf(kept), { name: 'v1', status: 'held', runId: 'r9' });
  const renamed = entryOf(roadmaps.saveStages(dir, 'p', roadmaps.readRoadmap(dir, 'p').stages.map((s) => (s.kind === 'release' ? { ...s, name: 'v2' } : s))));
  assert.deepEqual(lineOf(renamed), { name: 'v2' });
  assert.equal(roadmaps.setRelease(dir, 'p', 'no-such-release', { status: 'shipped' }), null);
});

test('a held release pauses a running roadmap at its line; a resumed release run takes the line and the roadmap waits again (#260)', (t) => {
  const dir = tmp(t, 'roadmap-line-');
  const rel = entryOf(roadmaps.saveStages(dir, 'p', [stageOf(null, 1), releaseOf('v1'), stageOf(null, 2)]));
  roadmaps.setState(dir, 'p', 'running');
  roadmaps.takeRelease(dir, 'p', rel.id, 'r1');
  const held = roadmaps.holdRelease(dir, 'p', rel.id, 'held', 'Release v1 was not shipped');
  assert.deepEqual(lineOf(entryOf(held)), { name: 'v1', status: 'held', runId: 'r1' });
  assert.deepEqual([held.state, held.error, held.releaseHold], ['paused', 'Release v1 was not shipped', rel.id]);
  const after = roadmaps.adoptResumed(dir, 'p', 'r1', 'r2');
  assert.deepEqual(lineOf(entryOf(after)), { name: 'v1', status: 'running', runId: 'r2' });
  assert.deepEqual([after.state, after.error, after.releaseHold], ['running', null, null]);
});

test('a pause of the owner\'s is not undone by a release run that takes the line (#260)', (t) => {
  const dir = tmp(t, 'roadmap-line-');
  const rel = entryOf(roadmaps.saveStages(dir, 'p', [stageOf(null, 1), releaseOf('v1'), stageOf(null, 2)]));
  roadmaps.setState(dir, 'p', 'running');
  roadmaps.takeRelease(dir, 'p', rel.id, 'r1');
  roadmaps.holdRelease(dir, 'p', rel.id, 'failed', 'Release v1 was not shipped');
  roadmaps.setState(dir, 'p', 'paused');
  const after = roadmaps.takeRelease(dir, 'p', rel.id, 'r2');
  assert.equal(after.state, 'paused');
  assert.equal(entryOf(after).runId, 'r2');
  // a held line of a roadmap that is not running only records the outcome
  roadmaps.setState(dir, 'p', 'planned');
  assert.equal(roadmaps.holdRelease(dir, 'p', rel.id, 'held', 'x').state, 'planned');
  assert.equal(roadmaps.takeRelease(dir, 'p', 'no-such-release', 'r3'), null);
});

test('advance: a cut line after the last stage keeps the roadmap open; a stage run on its own ignores cut lines (#260)', () => {
  const item = (id, status) => ({ id, workflow: 'w.yaml', number: 1, issues: [{ number: 1 }], status, runId: null, runs: [], error: null });
  const base = { state: 'running', simulated: false, error: null, pausedBy: null, scope: null };
  const line = { kind: 'release', id: 'rel-1', name: 'v1', items: [] };
  const last = roadmaps.advance({ ...base, stages: [{ id: 's1', items: [item('i1', 'done')] }, line] }, { runOf: () => null });
  assert.deepEqual(last.release, { id: 'rel-1', name: 'v1' });
  assert.equal(last.roadmap.state, 'running');
  const scoped = roadmaps.advance({
    ...base, scope: { stage: 's2' },
    stages: [{ id: 's1', items: [item('i1', 'done')] }, line, { id: 's2', items: [item('i2', 'planned')] }],
  }, { runOf: () => null });
  assert.deepEqual(scoped.start.map((x) => x.id), ['i2']);
  assert.equal(scoped.release, undefined);
});

// ---- the engine's `ship:` transition ------------------------------------------------------------------

const SHIP_WORKFLOW = (gate) => `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-ship
inputs:
  repo_path: { type: string, required: true }
orchestrator:
  worktree: { repo: "{{ inputs.repo_path }}", base: main, remote: false }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
${gate}
`;
const GATE = (extra = '') => `  - id: ship
    type: human_approval${extra}
    message: "Ship?"
    choices:
      - { id: ship, label: Ship }
      - { id: hold, label: Hold }
    transitions:
      - when: "choice == 'ship'"
        ship: { tag: "v1" }
        goto: end
      - when: "choice == 'hold'"
        goto: end
        status: cancelled`;

function workflowFile(t, text) {
  const file = path.join(tmp(t, 'ship-wf-'), 'fixture-ship.yaml');
  fs.writeFileSync(file, text);
  return file;
}

test('loadWorkflow accepts ship: only on a human gate nobody else answers (#260)', (t) => {
  assert.ok(loadWorkflow(workflowFile(t, SHIP_WORKFLOW(GATE()))));
  assert.throws(() => loadWorkflow(workflowFile(t, SHIP_WORKFLOW(GATE('\n    kind: escalation')))), /ship belongs to a human gate/);
  assert.throws(() => loadWorkflow(workflowFile(t, SHIP_WORKFLOW(GATE('\n    timeout: 10m')))), /ship belongs to a human gate/);
  const agentStep = `  - id: work
    agent: a
    prompt: "do it"
    transitions:
      - when: "true"
        ship: { tag: "v1" }
        goto: end`;
  assert.throws(() => loadWorkflow(workflowFile(t, SHIP_WORKFLOW(agentStep))), /ship belongs to a human gate/);
  assert.throws(() => loadWorkflow(workflowFile(t, SHIP_WORKFLOW(GATE()).replace('ship: { tag: "v1" }', 'ship: {}'))), /ship needs a tag/);
});

test('release.yaml: its suites never wave a failure through as failing on the base too, and a project without an E2E suite skips it (#260)', () => {
  const wf = loadWorkflow(path.join(__dirname, '..', '..', '..', '..', 'workflows', 'release.yaml'));
  const suites = wf.steps.filter((s) => s.type === 'suite');
  assert.deepEqual(suites.map((s) => [s.id, s.base_check]), [['unit', false], ['e2e', false], ['exploratory', false]]);
  // #49: the green unit suite goes to the secret scan, which leads to the release summary after a fix (#290), else to ship
  const unit = suites[0];
  const skip = unit.transitions.find((t) => /inputs\.e2e_suite == 'skip'/.test(t.when) && t.goto === 'secret_scan');
  assert.ok(skip, 'a green unit suite with e2e_suite skip goes to the secret scan');
  assert.ok(unit.transitions.filter((t) => /inputs\.e2e_suite == 'skip'/.test(t.when)).every((t) => t.goto === 'secret_scan'));
  const scan = wf.steps.find((s) => s.id === 'secret_scan');
  assert.deepEqual(scan.transitions.slice(-2).map((t) => t.goto), ['review', 'ship'], 'the scan leads to the summary or to ship');
  assert.ok(unit.transitions.indexOf(skip) < unit.transitions.findIndex((t) => t.goto === 'e2e'), 'checked before the transition to the E2E suite');
});

// shipGuard on a run built by hand (a real run cannot start in tests): who answered, and whether the
// local base moved since the worktree's commit.
test('shipGuard: only the owner\'s answer ships, and never a local base that moved since the suites ran (#260)', (t) => {
  const f = fixture(t);
  const run = new WorkflowRun({ file: workflowFile(t, SHIP_WORKFLOW(GATE())), inputs: { repo_path: f.repo }, mock: true, runsDir: tmp(t, 'ship-runs-') });
  const step = { id: 'ship' };
  run.shipGuard(step); // a simulation: nothing to guard
  // a real run from here on (#353: the run's machine adapter says whether it is simulated)
  run.mock = false;
  run.machine = machineActions.real();
  // the run's worktree: detached at the local main
  const wt = path.join(f.dir, 'wt');
  git(f.repo, 'worktree', 'add', '-q', '--detach', wt, 'main');
  run.worktree = { repo: f.repo, dir: wt, base: 'main' };
  for (const by of ['auto', 'supervisor', 'timeout', 'unknown', undefined]) {
    run.ctx.steps.ship = { answeredBy: by };
    assert.throws(() => run.shipGuard(step), (e) => e.fatal === true && /only the owner's own answer/.test(e.message), `answered by ${by}`);
  }
  run.ctx.steps.ship = { answeredBy: 'user' };
  run.shipGuard(step); // the base is the worktree's commit
  commit(wt, 'fix.txt', 'fix\n', 'a fix on the worktree');
  run.shipGuard(step); // the worktree is ahead of the base: its fix merges, then ships
  commit(f.repo, 'other.txt', 'x\n', 'another run merged');
  assert.throws(() => run.shipGuard(step), (e) => !e.fatal && /has commits this run did not check/.test(e.message));
});

// #613 Local mode: origin's work branch got commits neither the version nor the local base has (the push of the
// local base would be refused): Ship is refused before the merge, the local base intact; Test again brings them
test('shipGuard (#613): in Local mode with origin ahead Ship is refused before the merge (origin_ahead), the local base intact; Remote is not checked', (t) => {
  const f = fixture(t);
  const run = new WorkflowRun({ file: workflowFile(t, SHIP_WORKFLOW(GATE())), inputs: { repo_path: f.repo }, mock: true, runsDir: tmp(t, 'ship-runs-') });
  const step = { id: 'ship' };
  run.mock = false;
  run.machine = machineActions.real();
  const wt = path.join(f.dir, 'wt');
  git(f.repo, 'worktree', 'add', '-q', '--detach', wt, 'main');
  run.worktree = { repo: f.repo, dir: wt, base: 'main' };
  run.ctx.steps.ship = { answeredBy: 'user' };
  run.shipGuard(step); // origin has nothing the version lacks
  // a teammate pushes to origin/main; the person's clone fetched it
  const other = path.join(f.dir, 'other');
  git(f.dir, 'clone', '-q', f.origin, other);
  commit(other, 'team.txt', 'team\n', 'feat: the team change');
  git(other, 'push', '-q', 'origin', 'main');
  git(f.repo, 'fetch', '-q', 'origin');
  const localBefore = git(f.repo, 'rev-parse', 'refs/heads/main');
  assert.throws(() => run.shipGuard(step), (e) => e.code === 'origin_ahead' && /origin\/main has 1 commit/.test(e.message) && /nothing was merged or pushed/.test(e.message));
  assert.equal(git(f.repo, 'rev-parse', 'refs/heads/main'), localBefore, 'the local base is not changed');
  run.worktree = { ...run.worktree, remote: true };
  run.shipGuard(step); // Remote/Fork: the version was made on origin's branch, the local base is not compared
  // release.yaml: ship_failed's Test again brings origin's changes and runs the suites again
  const wf = loadWorkflow(path.join(__dirname, '..', '..', '..', '..', 'workflows', 'release.yaml'));
  const again = wf.steps.find((s) => s.id === 'ship_failed').transitions.find((tr) => /choice == 'test_again'/.test(String(tr.when)));
  assert.deepEqual([again?.goto, /git merge .*origin\//.test(String(again?.action))], ['unit', true]);
});

test('a simulated Ship pushes nothing: the action is skipped and the summary says simulated (#260)', { timeout: 60000 }, async (t) => {
  const f = fixture(t);
  const pushedBefore = git(f.origin, 'rev-parse', 'refs/heads/main');
  const run = new WorkflowRun({ file: workflowFile(t, SHIP_WORKFLOW(GATE())), inputs: { repo_path: f.repo }, mock: true, runsDir: tmp(t, 'ship-runs-') });
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, 'ship', 'user', ''));
  });
  await run.start();
  const finished = events.find((e) => e.type === 'workflow.finished');
  assert.equal(finished.status, 'success');
  assert.deepEqual(finished.summary.release, { tag: 'v1', simulated: true });
  const action = events.find((e) => e.type === 'action.executed');
  assert.equal(action.skipped, true);
  assert.equal(action.command, 'ship: v1');
  assert.equal(git(f.origin, 'rev-parse', 'refs/heads/main'), pushedBefore, 'origin/main has not moved');
  assert.equal(originTags(f), '');
});
