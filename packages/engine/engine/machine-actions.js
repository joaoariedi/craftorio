// The run's machine actions as an injected adapter (#353): what a run does on the machine besides
// its agent turns (git, `merge: local`, the local base's push (#861), `ship:`, the PR/MR and CI probes, transition actions, the
// suite's and the test requests' commands, screenshots, the release version, the security tools run again (#159), the provider an agent
// turn starts). #177: the release and security operations are their modules' (domains/releases/release-machine.js,
// domains/security/security-machine.js), added to both adapters through the run's step registry (run/step-registry.js). `real()` does it; `simulated({ sequences })` does what a mock run did before (#353:
// the `this.mock` branches of packages/engine/engine/run/): nothing runs, merges, pushes or captures, probes
// follow MOCK_PROBES (or mockSequences.probes), `action_errors` fails the first transitions of a step,
// and every agent gets the mock provider. Each adapter says what it is in `simulated`.
// WorkflowRun takes one as its `machine` option (the one matching `mock` when none is given) and
// refuses a mismatch: a real run never takes the simulated adapter, nor the reverse. The safety rule
// (CRAFTORIO_SIMULATION_ONLY refuses real providers, packages/engine/engine/providers.js) is not here: a real
// adapter under simulation-only is still refused where it was.

'use strict';

const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  cleanHistory,
  git,
  mergeLocally,
  wipCommits,
} = require('./worktree');
const { childEnv, PLATFORM_CLIS } = require('./child-env');
const {
  rerunCommands,
  runCli,
  runProbe,
  runText,
} = require('./probes');
const { runsOnPullRequests } = require('./ci-triggers');
const { captureScreenshots } = require('./screenshot-step');
const { capturePreview } = require('./preview-capture');
const suiteStep = require('./suite-step');
const { guardFiles, isTest } = require('./affected-tests');
const { affectedTests, changedFiles, relatedTests } = require('./import-graph'); // #657: off the engine's thread
const {
  affectedCargoCommand,
  affectedCrates,
  cargoMetadata,
} = require('./cargo-affected');
const { rewindToOrigin } = require('./base-update'); // #370
const { ensurePrCloses } = require('./pr-closing'); // #467
const {
  evidenceBodyEdit,
  prRepoVisibility,
  publishPrEvidence,
} = require('./run/pr-evidence'); // #616
const {
  confirmedFailures,
  readStore,
  recordSightings,
} = require('./base-health-store');
const { pushDocs } = require('./docs-push');
// #177: the release and security operations (ship, pushBase, closeLeftOpen, the release writes, securityRerun,
// dependencyCheckInputs) are their modules', added through the run's step registry
const { machineOperations } = require('./run/step-registry');

// Simulation: probe states per call, per probe (mockSequences.probes: { step: [...] } overrides them).
// The CI check fails once (the agent triages it), then passes without an agent turn.
const MOCK_PROBES = {
  pr_checks: ['pending', 'failed', 'pending', 'passed'],
  pr_changes: ['unchanged', 'changed'],
  workflow_run: ['pending', 'passed'],
  // the check right before a merge (`check:` / `precheck:`): mergeable; a conflict is simulated with
  // mockSequences.probes: { '<step>:check': [...], '<step>:precheck': [...] }
  pr_mergeable: ['passed'],
  // #809 the PR monitor: CI still running, then ready to merge, then merged by the (simulated) team
  pr_monitor: ['pending', 'ready', 'merged'],
};
// #809: the card of a simulated PR monitor read (run-pr.js fetchPrMonitor's shape)
function simulatedMonitor(state) {
  const running = state === 'pending';
  return {
    ci: { status: running ? 'running' : 'passed', failed: [] },
    review: { status: running ? 'required' : 'approved', by: running ? [] : ['reviewer'] },
    conflicts: { status: 'none' },
    comments: { unanswered: 0 },
    result: { ready: state === 'ready', blockers: running ? ['CI running', 'approvals missing'] : [] },
  };
}

// The affected tests of a simulated change (scope: affected, run-tests `affected`)
const SIMULATED_FILES = ['test/simulated.test.js', 'test/simulated-other.test.js'];

// #470 (SEC-5): the allowlisted environment; the platform tokens pass (the workflow's own
// `gh pr merge` / `glab mr merge`), plus the workflow's env.passthrough
const runCommand = (cmd, { cwd, passthrough = [] } = {}) => new Promise((resolve) => {
  exec(cmd, { cwd, windowsHide: true, env: childEnv(process.env, { platforms: PLATFORM_CLIS, passthrough }) }, (err, stdout, stderr) => {
    resolve({ skipped: false, exit_code: err ? err.code ?? 1 : 0, output: `${stdout}${stderr}`.slice(-4000), stdout, stderr });
  });
});

function real() {
  return {
    simulated: false,
    git: (args, cwd) => git(args, cwd),
    // fast-forwards the local base to the run's branch (packages/engine/engine/worktree.js mergeLocally) →
    // its result with base_commit (#289), the base's tip before the merge; #467 issues: the run's, closed by its last commit
    async mergeLocal({ repo, dir, base, log, keepMerges = false, refuseWip = true, issues = [] }) {
      if (!dir) throw new Error('merge: local needs the run\'s git worktree (orchestrator.worktree on a git repository).');
      const baseCommit = await git(['rev-parse', `refs/heads/${base}`], repo).then((s) => s.trim(), () => null);
      return { ...(await mergeLocally({ repo, dir, base, log, keepMerges, refuseWip, issues })), base_commit: baseCommit };
    },
    // #425: squashes the run's branch into the merge agent's clean commits (worktree.js cleanHistory, same tree)
    cleanHistory: ({ dir, base, commits, own, log }) => cleanHistory({ dir, base, commits, own, log }),
    // #425: the run's work-in-progress commits (worktree.js wipCommits), before a PR/MR step pushes
    wipCommits: ({ dir, base, own }) => wipCommits({ dir, base, own }),
    // #370: the push was rejected because origin moved: the local base goes back on origin/<base> (base-update.js)
    rewindBase: ({ repo, base, branch }) => rewindToOrigin({ repo, base, branch }),
    // #290: sdlc-record's push_docs pushes a separate documents repository's base (docs-push.js, never forced);
    // #358 `update`: in Remote mode the product's local base, first updated on origin/<base>
    pushDocs: ({ repo, base, files, push, update }) => pushDocs(repo, { base, files, push, update }),
    // what a ship needs before it does anything (WorkflowRun.shipGuard): checked
    guardShip: (check) => check(),
    // a transition's action / merge / ship: no simulated failure
    transitionFault: () => {},
    runAction: runCommand,
    probe: (args) => runProbe(args),
    // #184: whether the worktree's CI runs on the branch's PR/MR (its triggers)
    ciRunsOnPrs: (dir, { branch }) => runsOnPullRequests(dir, { branch }),
    // #810: a merge or close from the app (an adapter's requestMergeCommand / requestCloseCommand { cli, args },
    // no shell) → { exit_code, output }; the platform tokens pass, as for runAction (probes.js runText)
    prCommand: ({ cli, args }) => runText(cli, args, { timeout: 120000, keep: 4000 }).then((r) => ({ skipped: false, ...r })),
    // #467: the run's PR/MR description gets a `Closes #<n>` line per issue it does not close (pr-closing.js)
    // #616 `evidence`: the run's evidence section, replaced in the description read (run/pr-evidence.js)
    ensurePrCloses: ({ url, issues, dir, body, evidence }) => ensurePrCloses({
      url,
      issues,
      dir,
      body,
      ...(typeof evidence === 'string' ? { evidence: evidenceBodyEdit(evidence) } : {}),
      exec: (cli, args) => runCli(cli, args),
    }),
    // #616: the run's evidence for the PR/MR body (run/pr-evidence.js): the images published where the adapter keeps
    // them, the section written; the repository's visibility read first (unknown = public: text only)
    async publishPrEvidence(o) {
      const visibility = await prRepoVisibility(o.prUrl, (cli, args) => runCli(cli, args));
      return publishPrEvidence({ ...o, visibility, cli: ({ cli, args }) => runCli(cli, args) });
    },
    // #402: the PR watcher re-runs an infrastructure failure's jobs once (probes.js rerunCommands) → { ok } or { error }
    async rerunJobs({ target, jobs = [] }) {
      const cmds = rerunCommands(target, jobs);
      if (!cmds.length) return { error: 'no GitHub Actions run or GitLab CI job to re-run' };
      for (const c of cmds) {
        const r = await this.prCommand(c);
        if (r.exit_code) return { error: `${c.cli} ${c.args.slice(0, 2).join(' ')}: ${r.output}`.slice(0, 500) };
      }
      return { ok: true };
    },
    runSuite: (opts) => suiteStep.runSuite({ ...opts, mock: false }),
    redCheck: (output, files, { mockResult } = {}) => suiteStep.redCheck(output, files, { mock: false, mockResult }),
    relatedTests: (opts) => relatedTests(opts),
    // the listed test files that exist in the checkout
    existingFiles: (cwd, files) => files.filter((f) => cwd && fs.existsSync(path.join(cwd, f))),
    // #211, #405: the run's pre-existing failures go to the project's base-health store (record only:
    // the service files the issue, packages/engine/service/areas/base-health.js)
    noteFailingOnMain: (root, info) => recordSightings(root, info).catch(() => { /* reported in the run anyway */ }),
    // #527: the failures a base check confirmed red alone since its last green check, the only ones a
    // run's suite counts as pre-existing (a store it cannot read: none confirmed)
    confirmedOnMain: (root, projectId) => { try { return confirmedFailures(root, projectId); } catch { return []; } },
    // #736: the base's last green commit (the base health's lastGreen), null when unknown
    lastGreenOnMain: (root, projectId) => { try { return readStore(root, projectId).lastGreen?.commit || null; } catch { return null; } },
    // the test files the run's change can break (#212), plus those that failed in an earlier round;
    // only the failures the unit runner runs (#754 #755: never a .feature an E2E step failed);
    // #736: plus the repository-wide guards (test/guards.json), in every affected selection;
    // #444 remote: the run's worktree.remote, how a branch base resolves (origin/<base> first)
    // #175 scope: 'module', the module selection (a file list, as an affected one)
    async affectedTests({ root, base, failed = [], remote = true, scope = 'affected' }) {
      if (!root || !base) return { mode: 'all', files: [], reasons: {}, changed: [], slow: [], why: 'the run has no worktree or base branch: the whole suite' };
      const sel = await affectedTests({ root, base, remote, scope });
      const listed = sel.mode !== 'all';
      for (const f of failed) {
        if (!listed || !isTest(f) || sel.files.includes(f) || !fs.existsSync(path.join(root, f))) continue;
        sel.files.push(f);
        sel.reasons[f] = 'failed in an earlier round';
      }
      for (const f of listed ? guardFiles(root) : []) {
        if (sel.files.includes(f)) continue;
        sel.files.push(f);
        sel.reasons[f] = 'repository-wide guard (test/guards.json)';
      }
      sel.files.sort();
      return sel;
    },
    // #614 `scope: changed` (tests on the project's CI): only the test files the run wrote or changed since the
    // base (deleted ones left out) plus the repository-wide guards; never the whole suite, never an E2E scenario
    async changedTests({ root, base, remote = true }) {
      if (!root || !base) return { mode: 'changed', files: [], reasons: {}, changed: [], why: 'the run has no worktree or base branch: no test file of the run to run' };
      const changed = await changedFiles(root, base, { remote });
      const reasons = {};
      for (const f of changed) if (isTest(f) && fs.existsSync(path.join(root, f))) reasons[f] = 'written or changed by the run';
      const own = Object.keys(reasons).length;
      for (const f of guardFiles(root)) reasons[f] ??= 'repository-wide guard (test/guards.json)';
      const files = Object.keys(reasons).sort();
      return { mode: 'changed', files, reasons, changed, why: `${own} test file(s) written or changed by the run, ${files.length - own} guard(s); the whole suite runs on the project's CI` };
    },
    // #200: a Cargo workspace's `cargo test` narrowed to the crates the change touches and their
    // dependents (cargo-affected.js): { command, crates }, null when there is nothing to narrow
    async affectedCrates({ root, base, command, env, remote = true }) {
      if (!root || !base || !fs.existsSync(path.join(root, 'Cargo.toml'))) return null;
      const cmd = command || suiteStep.detectTestCommand(root) || '';
      if (!affectedCargoCommand(cmd, ['_'])) return null;
      let changed;
      try { changed = await changedFiles(root, base, { remote }); } catch { return null; }
      const metadata = await cargoMetadata(root, { env });
      const crates = metadata ? affectedCrates({ metadata, changedFiles: changed }) : null;
      // every member affected (a change in the base crate): the whole run decides, no round twice as long
      if (crates && crates.length >= (metadata.workspace_members || metadata.packages || []).length) return null;
      const narrowed = affectedCargoCommand(cmd, crates);
      return narrowed ? { command: narrowed, crates } : null;
    },
    // #649: a project without a screenshot command is captured through its local preview (Run App)
    captureScreenshots: (opts) => captureScreenshots({ capturePreview, ...opts, mock: false }),
    provider: (agent, providers) => providers?.[agent.provider],
    // #414: the run's temp folder (<run>/tmp), created → its path
    runTmp(runDir) {
      const tmp = path.join(runDir, 'tmp');
      fs.mkdirSync(tmp, { recursive: true });
      return tmp;
    },
    // #177: the releases' (ship, pushBase, closeLeftOpen, writeProductVersion, writeReleaseVersion, writeReleaseNotes)
    // and security's (securityRerun, dependencyCheckInputs) operations
    ...machineOperations('real', { runCommand }),
  };
}

// sequences: the run's mockSequences ({ probes: { step: [...] }, action_errors: { step: n } }).
function simulated({ sequences = null } = {}) {
  const probeCalls = {}; // step -> probes answered
  const transitionCalls = {}; // step -> transition actions/merges run (sequences.action_errors)
  let acted = null; // #810: the simulated PR merged or closed from the app
  // #787: the pr_monitor step that read the PR last: a merge or close only answers that step's reads (a hotfix's
  // pr_monitor merges its PR itself; the second PR's bring_monitor keeps its own scripted states)
  let actedStep = null;
  let monitorStep = null;
  let ready = false; // #621: the simulated PR opens as a draft, until the run marks it ready
  return {
    simulated: true,
    // no git runs: an empty answer, whatever the folder
    git: () => Promise.resolve(''),
    // #387: message_key, the line in the interface language on the screens (#110)
    mergeLocal: () => Promise.resolve({ skipped: true, output: '[mock] local merge not executed', message_key: 'engine.mock_local_merge' }),
    cleanHistory: () => Promise.resolve({ status: 'skipped', skipped: true, reason: '[mock] history not rewritten' }),
    wipCommits: () => Promise.resolve([]),
    rewindBase: () => Promise.resolve({ ok: false, reason: '[mock] local base not moved' }),
    pushDocs: ({ base }) => Promise.resolve({ kind: 'push_docs', status: 'waiting', pushed: false, findings: [], reason: '[mock] documents not pushed', message: `[mock] the documents' ${base} not pushed` }),
    // a simulated gate is never the owner's own answer, and nothing ships: no guard
    guardShip: () => {},
    // sequences.action_errors: { step: n } fails the first n actions/merges/ships of that step
    transitionFault({ stepId, action, merge }) {
      const n = (transitionCalls[stepId] = (transitionCalls[stepId] || 0) + 1);
      if (n <= (sequences?.action_errors?.[stepId] || 0)) {
        throw new Error(`(simulated) ${merge ? 'local merge: the branch conflicts with the local base in src/simulated.js' : `action failed: ${action}`}`);
      }
    },
    runAction: () => Promise.resolve({ skipped: true, output: '[mock] action not executed' }),
    // #810: nothing reaches the platform; the simulated PR monitor then reads the PR merged or closed
    // (#397: only after a PR command; a CI re-run, `gh run rerun`, changes nothing). #422: a native auto-merge
    // request (--auto / --auto-merge) or its cancel (--disable-auto, the GitLab api call) changes nothing either;
    // #621: marking a draft ready (gh pr ready, glab mr update --ready) only ends the draft
    prCommand({ args }) {
      const later = (args || []).some((a) => ['--auto', '--auto-merge', '--disable-auto', '--ready'].includes(a))
        || args?.[0] === 'api' || ['ready', 'update'].includes(args?.[1]);
      if (args?.[1] === 'ready' || (args || []).includes('--ready')) ready = true;
      if (['pr', 'mr'].includes(args?.[0]) && !later) {
        acted = args?.[1] === 'close' ? 'closed' : 'merged';
        actedStep = monitorStep;
      }
      return Promise.resolve({ skipped: true, exit_code: 0, output: `[mock] ${(args || []).slice(0, 2).join(' ')} not executed` });
    },
    probe({ probe, stepId, baseline }) {
      if (baseline) return Promise.resolve({});
      if (probe === 'pr_monitor' && acted && actedStep && actedStep !== stepId) acted = null;
      if (probe === 'pr_monitor') monitorStep = stepId;
      if (probe === 'pr_monitor' && acted) return Promise.resolve({ state: acted, detail: `(simulated) ${probe}: ${acted} from the app` });
      const seq = sequences?.probes?.[stepId] || MOCK_PROBES[probe];
      const n = (probeCalls[stepId] = (probeCalls[stepId] || 0) + 1);
      const state = seq[Math.min(n - 1, seq.length - 1)];
      // #402: an object item is the probe's whole result ({ state, detail, snapshot }: a seeded PR watcher snapshot)
      if (state && typeof state === 'object') return Promise.resolve(JSON.parse(JSON.stringify(state)));
      return Promise.resolve({ state, detail: `(simulated) ${probe}: ${state}`, ...(probe === 'pr_monitor' ? simulatedMonitor(state) : {}), ...(probe === 'pr_checks' && !ready ? { draft: true } : {}) });
    },
    // #402: nothing reaches the platform (never prCommand here: it reads the PR merged)
    rerunJobs: () => Promise.resolve({ skipped: true, output: '[mock] failed jobs not re-run' }),
    ensurePrCloses: () => Promise.resolve({ added: [], skipped: '[mock] PR description not read' }),
    // #616: nothing is published nor pushed
    publishPrEvidence: () => Promise.resolve({ section: '', published: [], warnings: [], skipped: '[mock] PR evidence not published' }),
    // #184: the probes are scripted (mockSequences.probes): a PR always gets checks, the grace stays
    ciRunsOnPrs: () => true,
    // nothing runs: the log says so and the result is `mockResult` (mockSequences.suite)
    runSuite: (opts) => suiteStep.runSuite({ ...opts, mock: true }),
    redCheck: (output, files, { mockResult } = {}) => suiteStep.redCheck(output, files, { mock: true, mockResult }),
    relatedTests: () => ({ files: [], reasons: {}, why: '' }),
    existingFiles: (cwd, files) => [...files],
    noteFailingOnMain: () => {},
    // no base check in a simulation: every failure on the base too stays pre-existing (#211)
    confirmedOnMain: () => null,
    // #736: no last green base in a simulation (the current base decides)
    lastGreenOnMain: () => null,
    // #200: no cargo in a simulation
    affectedCrates: async () => null,
    affectedTests: () => ({
      mode: 'affected', files: [...SIMULATED_FILES],
      reasons: { [SIMULATED_FILES[0]]: 'imports src/simulated.js', [SIMULATED_FILES[1]]: 'imports src/simulated.js (through src/simulated-user.js)' },
      changed: ['src/simulated.js'], slow: [], why: `${SIMULATED_FILES.length} test file(s) reach the 1 changed file(s) (simulated)`,
    }),
    // #614: the simulated change wrote one test file
    changedTests: () => ({
      mode: 'changed', files: [SIMULATED_FILES[0]], reasons: { [SIMULATED_FILES[0]]: 'written or changed by the run' },
      changed: ['src/simulated.js', SIMULATED_FILES[0]], why: "1 test file(s) written or changed by the run, 0 guard(s); the whole suite runs on the project's CI (simulated)",
    }),
    captureScreenshots: (opts) => captureScreenshots({ ...opts, mock: true }),
    provider: () => ({ type: 'mock' }),
    // #414: no temp folder (a mock run changes nothing on disk it did not before)
    runTmp: () => null,
    // #177: the releases' and security's operations: nothing ships, pushes or closes, the release writes say what a
    // real run would set, the security tools answer with their recorded outputs (mockSequences.security_rerun)
    ...machineOperations('simulated', { sequences }),
  };
}

module.exports = {
  MOCK_PROBES,
  real,
  simulated,
};
