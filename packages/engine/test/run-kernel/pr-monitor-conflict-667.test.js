// #667 a run's own PR that falls into a conflict with its base while it waits for its merge is resolved by the run
// itself (git first, the developer agent once when git cannot), and asks only when it cannot. Acceptance tests,
// written before the code, on the engine's methods with a fake run (as pr-monitor-auto-merge-422.test.js), with REAL
// git repositories in a temp folder: the system boundary the change acts on.
//
// The interface these tests assume (the developer implements it as named):
// - The PR is read through the fake `probe` (fetchPrMonitor's card). Here the fake platform answers from the real
//   bare `origin`: while the pushed branch does not contain origin/main the card says conflict
//   (`conflicts.status 'base'`, `merge_options.blockers ['conflict']`), checks green; once it does, the checks run again.
// - The run's worktree is `run.worktree` = { dir, workDir, repo, base: 'main', branch, remote: true } (and
//   `ctx.worktree_dir`); its remote `origin` is the platform's repository.
// - pollPrMonitor, for a conflict on the run's OWN PR (its target is the run's pr_open / ci output) that is
//   otherwise ready (checks green or running), whatever `ctx.auto_merge` says (the conflict part is on by default):
//     git merges origin/<base> into the branch (a merge commit, never a rebase) and pushes it (never a force push);
//     a conflict git cannot solve goes to the developer agent through `this.sendToAgent('developer', …)` (the
//       pr_monitor's delegate transition, as #811's fix rounds), once per conflict;
//     the developer not resolving it (no merge of the base pushed) → one question through `this.requestApproval`
//       naming the files in conflict, with three choices whose labels read "Resolve again", "I'll resolve it" and
//       "Stop the run"; "Resolve again" calls the developer once more; "I'll resolve it" leaves the PR to the owner
//       (no new question, no agent for that conflict); "Stop the run" stops the run (not a success).
//   The run's timeline (an emitted event's text) says "conflict with main …", then "resolved by git" /
//   "resolved by the developer" / "asked you", naming the files in conflict when the developer was needed.
// - Never touched: a PR the run did not open (the step's target from the inputs, no pr_open / ci output), and any PR
//   when the project's switch is off (`ctx.resolve_conflicts === false`, run setting from the manifest's
//   `resolve_conflicts: false`, project-manifest-resolve-conflicts-667.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const yaml = require('js-yaml');

const transitions = () => require('../../engine/run/transitions');
const FRAGMENT = path.join(__dirname, '..', '..', '..', '..', 'fragments', 'pr-pipeline.yaml');
const monitorStep = () => ({ ...(yaml.load(fs.readFileSync(FRAGMENT, 'utf8')).steps?.pr_monitor || {}), id: 'pr_monitor' });

const GH = { url: 'https://github.com/acme/widgets/pull/653', number: 653 };
const BRANCH = 'feature-567';

// ---- real git ---------------------------------------------------------------------------------------------------
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitOk = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).status === 0;
const configure = (dir) => {
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
};
const write = (dir, file, text) => fs.writeFileSync(path.join(dir, file), text);
const commitAll = (dir, msg) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', msg); };

// origin (bare) with main and the run's branch; main then moves. `conflict` true: both change the same line of
// count.txt (839 vs 840, as PR 653); false: main changes another file (git merges it by itself).
function repos({ conflict }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-conflict-667-'));
  const origin = path.join(root, 'origin.git');
  const seed = path.join(root, 'seed');
  const wt = path.join(root, 'wt');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, seed);
  configure(seed);
  git(seed, 'checkout', '-q', '-b', 'main');
  write(seed, 'count.txt', '838\n');
  write(seed, 'readme.md', 'widgets\n');
  commitAll(seed, 'base');
  git(seed, 'push', '-q', 'origin', 'main');
  git(seed, 'checkout', '-q', '-b', BRANCH);
  write(seed, 'count.txt', '840\n');
  write(seed, 'feature.txt', 'the feature\n');
  commitAll(seed, 'the run\'s change');
  git(seed, 'push', '-q', 'origin', BRANCH);
  git(root, 'clone', '-q', '-b', BRANCH, origin, wt);
  configure(wt);
  git(seed, 'checkout', '-q', 'main');
  if (conflict) write(seed, 'count.txt', '839\n');
  else write(seed, 'other.txt', 'another change on main\n');
  commitAll(seed, 'main moved');
  git(seed, 'push', '-q', 'origin', 'main');
  const head = git(origin, 'rev-parse', BRANCH);
  return { root, origin, seed, wt, head, mainTip: git(origin, 'rev-parse', 'main') };
}

// a commit pushed to origin's `ref` from the seed clone (main moving again, or the branch from another clone)
function pushFromSeed(g, ref, file, text) {
  git(g.seed, 'fetch', '-q', 'origin');
  git(g.seed, 'checkout', '-q', '-B', ref, `origin/${ref}`);
  write(g.seed, file, text);
  commitAll(g.seed, `${ref} moved again`);
  git(g.seed, 'push', '-q', 'origin', ref);
  return git(g.origin, 'rev-parse', ref);
}

const card = (head, conflicted, red = false) => ({
  state: conflicted ? 'conflict' : 'pending',
  detail: conflicted ? 'conflict with the base' : 'CI running',
  head,
  ci: red ? { status: 'failed', failed: ['lint'] } : { status: conflicted ? 'passed' : 'running', failed: [] },
  review: { status: 'approved', by: ['bob'] },
  conflicts: { status: conflicted ? 'base' : 'none' },
  comments: { unanswered: 0 },
  merge_options: { merge: true, bypass: false, close: true, blockers: conflicted ? ['conflict'] : ['ci_running'], ignores: [] },
  result: { ready: false, blockers: [conflicted ? 'conflict with the base' : 'CI running'] },
});

// the developer agent: `resolves` true merges main into the branch (finishing a merge left in progress, or
// starting one), keeps the run's count and pushes; false answers without doing anything
function developerTurn(g, resolves) {
  if (typeof resolves === 'function') return resolves(g);
  if (!resolves) return;
  const merging = fs.existsSync(path.join(g.wt, '.git', 'MERGE_HEAD'));
  if (!merging) {
    git(g.wt, 'fetch', '-q', 'origin');
    gitOk(g.wt, 'merge', '--no-edit', 'origin/main');
  }
  write(g.wt, 'count.txt', '840\n');
  git(g.wt, 'add', '-A');
  if (fs.existsSync(path.join(g.wt, '.git', 'MERGE_HEAD'))) git(g.wt, 'commit', '-q', '--no-edit');
  git(g.wt, 'push', '-q', 'origin', `HEAD:${BRANCH}`);
}

// answers: the developer's turns in order (true resolves; then false); choose: the label (regex) the owner picks at
// each question; own: the run opened the PR (pr_open output) or not (target from the inputs); ctxExtra: run settings
function fakeRun(g, { answers = [], choose = /I.ll resolve/i, own = true, ctxExtra = {}, autoMerge = null, red = false } = {}) {
  const step = monitorStep();
  if (!own) step.target = '{{ inputs.pr_url }}';
  const seen = { events: [], commands: [], agents: [], gates: [] };
  const output = { pr_url: GH.url, pr_number: GH.number, conflict: false, ci_status: 'success' };
  const inputs = { mode: 'remote', base_branch: 'main', ...(own ? {} : { pr_url: GH.url }) };
  const run = {
    ...transitions().methods,
    runId: 'run-667',
    wf: { steps: [step] },
    ctx: { inputs, auto_merge: autoMerge, steps: own ? { ci: { output }, pr_open: { output } } : {}, vars: {}, worktree_dir: g.wt, run_branch: BRANCH, ...ctxExtra },
    worktree: { dir: g.wt, workDir: g.wt, repo: g.wt, base: 'main', branch: BRANCH, remote: true },
    inputs: {},
    probeStats: {},
    abort: new AbortController(),
    machine: {
      transitionFault: () => {},
      prCommand: async ({ cli, args }) => { seen.commands.push([cli, ...(args || [])]); return { exit_code: 0, output: '' }; },
    },
    emitEvent: (type, data) => seen.events.push({ type, ...data }),
    // the platform: conflict until the pushed branch contains main's tip, then the checks run again
    probe: async () => {
      const head = git(g.origin, 'rev-parse', BRANCH);
      return card(head, !gitOk(g.origin, 'merge-base', '--is-ancestor', 'main', BRANCH), red);
    },
    sendToAgent: async (agent, prompt) => {
      seen.agents.push({ agent, prompt: String(prompt || '') });
      if (agent === 'developer') developerTurn(g, answers.length ? answers.shift() : false);
      return { text: 'done' };
    },
    requestApproval: async (req) => {
      const choices = Array.isArray(req?.choices) ? req.choices : [];
      seen.gates.push({ message: String(req?.message || ''), labels: choices.map((c) => String(c.label || c.id || '')) });
      const picked = choices.find((c) => choose.test(String(c.label || ''))) || choices.find((c) => choose.test(String(c.id || '')));
      return { answer: picked ? picked.id : 'stop' };
    },
    setStatus: () => {},
    waitForSlot: async () => {},
    runAction: async () => {},
    loopWait: async (s) => s.id,
    notePreexistingFailures: () => {},
    recordEvidence: () => {},
    saveScenarios: () => {},
    logDecisions: () => {},
  };
  return { run, step, seen };
}

// polls `times` reads (stops early once the run ends); a throw ends the polling and is kept
async function poll(run, step, times) {
  const st = {};
  let next = null;
  let error = null;
  for (let i = 0; i < times; i++) {
    try { next = await run.pollPrMonitor(step, st); } catch (e) { error = e; break; }
    if (next === 'end' || run.endStatus) break;
  }
  return { next, error };
}

const developerCalls = (seen) => seen.agents.filter((a) => a.agent === 'developer').length;
const timeline = (seen) => seen.events.map((e) => JSON.stringify(e)).join('\n');
const pushedBranch = (g) => git(g.origin, 'rev-parse', BRANCH);
const contains = (g, ancestor, ref) => gitOk(g.origin, 'merge-base', '--is-ancestor', ancestor, ref);
const parents = (g, ref) => git(g.origin, 'rev-list', '--parents', '-n', '1', ref).split(' ').length - 1;
const cleanup = (g) => fs.rmSync(g.root, { recursive: true, force: true });

test('#667 a conflict git can solve: the run merges main into its PR branch and pushes it, without an agent or a question', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g);
  await poll(run, step, 3);
  const tip = pushedBranch(g);
  assert.deepEqual(
    [contains(g, g.mainTip, BRANCH), developerCalls(seen), seen.gates.length, run.endStatus ?? null],
    [true, 0, 0, null],
  );
  assert.notEqual(tip, g.head);
});

test('#667 the base is merged, never rebased, and nothing is force-pushed: the old head stays in the branch, a merge commit on top', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const { run, step } = fakeRun(g);
  await poll(run, step, 3);
  assert.deepEqual([contains(g, g.head, BRANCH), contains(g, g.mainTip, BRANCH), parents(g, BRANCH)], [true, true, 2]);
});

test('#667 the run\'s timeline says the conflict with main was resolved by git', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g);
  await poll(run, step, 3);
  const text = timeline(seen);
  assert.deepEqual([/conflict with main/i.test(text), /resolved by git/i.test(text)], [true, true]);
});

test('#667 a real conflict calls the developer once; once it pushed the merge, no question is asked', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [true] });
  await poll(run, step, 6);
  assert.deepEqual(
    [developerCalls(seen), seen.gates.length, contains(g, g.mainTip, BRANCH), contains(g, g.head, BRANCH), run.endStatus ?? null],
    [1, 0, true, true, null],
  );
});

test('#667 the developer\'s prompt names the file in conflict and the base', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [true] });
  await poll(run, step, 6);
  const prompt = seen.agents.find((a) => a.agent === 'developer')?.prompt || '';
  assert.deepEqual([prompt.includes('count.txt'), /\bmain\b/.test(prompt)], [true, true]);
});

test('#667 the run\'s timeline says the conflict with main in count.txt was resolved by the developer', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [true] });
  await poll(run, step, 6);
  const text = timeline(seen);
  assert.deepEqual([/conflict with main in [^"]*count\.txt/i.test(text), /resolved by the developer/i.test(text)], [true, true]);
});

test('#667 the developer not resolving it: one question naming the file, with Resolve again / I\'ll resolve it / Stop the run', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [false] });
  await poll(run, step, 8);
  const q = seen.gates[0] || { message: '', labels: [] };
  const has = (re) => q.labels.some((l) => re.test(l));
  assert.deepEqual(
    [developerCalls(seen), seen.gates.length, q.message.includes('count.txt'), has(/resolve again/i), has(/I.ll resolve/i), has(/stop/i)],
    [1, 1, true, true, true, true],
  );
});

test('#667 the run\'s timeline says the conflict with main in count.txt asked you', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [false] });
  await poll(run, step, 8);
  const text = timeline(seen);
  assert.deepEqual([/conflict with main in [^"]*count\.txt/i.test(text), /asked you/i.test(text)], [true, true]);
});

test('#667 "I\'ll resolve it": the run keeps waiting for the merge, with no second question and no other developer turn', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [false], choose: /I.ll resolve/i });
  const { next } = await poll(run, step, 10);
  assert.deepEqual([developerCalls(seen), seen.gates.length, next, run.endStatus ?? null, pushedBranch(g) === g.head], [1, 1, null, null, true]);
});

test('#667 "Resolve again": the developer gets one more turn, which resolves it', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [false, true], choose: /resolve again/i });
  await poll(run, step, 10);
  assert.deepEqual([developerCalls(seen), seen.gates.length, contains(g, g.mainTip, BRANCH)], [2, 1, true]);
});

test('#667 "Stop the run": the run stops, not as a success, and the branch is left as it was', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { answers: [false], choose: /stop/i });
  const { next, error } = await poll(run, step, 8);
  const stopped = !!error || (next === 'end' && (run.endStatus?.status ?? 'success') !== 'success') || (!!run.endStatus && run.endStatus.status !== 'success');
  assert.deepEqual([seen.gates.length, stopped, pushedBranch(g) === g.head], [1, true, true]);
});

test('#667 a PR the run did not open (its target from the inputs) is never touched: no merge, no agent, no question', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { own: false });
  await poll(run, step, 3);
  assert.deepEqual([pushedBranch(g) === g.head, developerCalls(seen), seen.gates.length], [true, 0, 0]);
});

test('#667 the project\'s switch off (resolve_conflicts false): a conflict on the run\'s own PR is not resolved', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { ctxExtra: { resolve_conflicts: false } });
  await poll(run, step, 3);
  assert.deepEqual([pushedBranch(g) === g.head, developerCalls(seen), seen.gates.length], [true, 0, 0]);
});

test('#667 on with auto-merge on too: the conflict is resolved, and the monitor merges nothing while checks run again', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { autoMerge: { enabled: true, method: 'squash' } });
  await poll(run, step, 3);
  const merges = seen.commands.filter((c) => c[1] === 'pr' && c[2] === 'merge');
  assert.deepEqual([contains(g, g.mainTip, BRANCH), merges.length, seen.commands.some((c) => c.includes('--force'))], [true, 0, false]);
});

// ---- added after the code review (#667 round 1) -------------------------------------------------------------------
const conflictEvents = (seen) => seen.events.filter((e) => e.type === 'pr.conflict');
const seedFrom = (run, events) => Object.assign(run, require('../../engine/run/pr-monitor-seed').prMonitorSeed(events, 'pr_monitor'));

test('#667 main moving during the developer\'s turn: the merge of the base it read is resolved by the developer, no question', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  // the developer merges main and pushes; meanwhile another PR lands on main (a file that does not conflict)
  const lateMerge = (r) => { developerTurn(r, true); pushFromSeed(r, 'main', 'late.txt', 'landed during the turn\n'); };
  const { run, step, seen } = fakeRun(g, { answers: [lateMerge] });
  await poll(run, step, 6);
  const text = timeline(seen);
  assert.deepEqual([developerCalls(seen), seen.gates.length, /resolved by the developer/i.test(text), /asked you/i.test(text)], [1, 0, true, false]);
});

test('#667 the PR branch ahead of the worktree (a commit pushed from another clone): git keeps it, merges main and pushes, without an agent', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const elsewhere = pushFromSeed(g, BRANCH, 'elsewhere.txt', 'pushed from another clone\n');
  const { run, step, seen } = fakeRun(g);
  await poll(run, step, 3);
  assert.deepEqual(
    [contains(g, elsewhere, BRANCH), contains(g, g.mainTip, BRANCH), developerCalls(seen), seen.gates.length],
    [true, true, 0, 0],
  );
});

test('#667 a push the platform refuses on every read: a warning, no developer turn, no question, the branch as it was', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const hook = path.join(g.origin, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\necho "refused by a branch rule" >&2\nexit 1\n');
  fs.chmodSync(hook, 0o755);
  const { run, step, seen } = fakeRun(g);
  await poll(run, step, 3);
  const warned = seen.events.some((e) => e.type === 'log' && e.level === 'warn' && /conflict with main/i.test(String(e.message || '')));
  assert.deepEqual([pushedBranch(g) === g.head, developerCalls(seen), seen.gates.length, warned, run.endStatus ?? null], [true, 0, 0, true, null]);
});

test('#667 a conflict on a PR whose checks are red is not brought in by the run (only a PR otherwise ready)', async (t) => {
  const g = repos({ conflict: false });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g, { red: true });
  await poll(run, step, 2);
  assert.deepEqual([pushedBranch(g) === g.head, conflictEvents(seen).length, seen.gates.length], [true, 0, 0]);
});

for (const status of ['mine', 'resolved_git']) {
  test(`#667 after a restart whose last pr.conflict is '${status}' for the same head: nothing is done for that conflict`, async (t) => {
    const g = repos({ conflict: false });
    t.after(() => cleanup(g));
    const { run, step, seen } = fakeRun(g);
    seedFrom(run, [{ type: 'pr.conflict', step_id: 'pr_monitor', key: g.head, status, files: [], base: 'main', turns: 0 }]);
    await poll(run, step, 3);
    assert.deepEqual([pushedBranch(g) === g.head, developerCalls(seen), seen.gates.length, conflictEvents(seen).length], [true, 0, 0, 0]);
  });
}

test('#667 after a restart that cut the question (last pr.conflict asked): it is asked again, with no other developer turn', async (t) => {
  const g = repos({ conflict: true });
  t.after(() => cleanup(g));
  const { run, step, seen } = fakeRun(g);
  seedFrom(run, [{ type: 'pr.conflict', step_id: 'pr_monitor', key: g.head, status: 'asked', files: ['count.txt'], base: 'main', turns: 1 }]);
  await poll(run, step, 4);
  assert.deepEqual([developerCalls(seen), seen.gates.length, (seen.gates[0]?.message || '').includes('count.txt')], [0, 1, true]);
});
