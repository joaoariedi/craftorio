// @ts-check
// Steps without an agent (#250, from packages/engine/engine/workflow.js): `type: screenshots` (`runScreenshots`,
// #144), `type: suite` (`runSuiteStep` naming its command for a pause #368, `suiteRounds`, `suiteRound` with the memory guard's waits and reruns #276,
// the machine-wide suite slot of a whole-suite round and its `suite_slot` log while it waits #455,
// `redCheckOutput` #220, `failedFirstRound` for `scope: failed` #324, the `runs: n` stability check #283), `type: test_ids`
// (`runTestIdsStep`, #246), `type: visual_baselines` (`runVisualBaselinesStep`, #696), `type: check` (`runCheckStep`, the project's rule checks, #404), `type: docs_check`
// (`runDocsCheckStep`, the docs the issues expect against the diff, #757), `type: record_docs`
// (`runRecordDocsStep`, a Code & Build run in its work item's docs, #702), `type:
// workflow` child runs (`runChildWorkflows`, #174), `type: push_base` (`runPushBaseStep`, #861), `type: push_docs`
// (`runPushDocsStep`, a separate documents repository pushed after sdlc-record's merge, #290), and the evidence a step leaves (`recordEvidence`, `saveScenarios`). #465: a suite, check or
// screenshots step emits step.log { step_id, path, command } when its command's log starts (its live
// terminal follows it); a wait for memory or the suite slot is written to that log as it starts.
// `type: record_release` (#304) is run/record-release-step.js, its own WorkflowRun methods module; push_base's output
// helpers are run/push-base-output.js.
// A `scope: affected` round's selection (and #200's crates first) is run/affected-round.js; #521: a run's
// gate is that selection, the whole suite runs only when it selects everything; a round's log
// name, what it tested and the red round the next one narrows from, run/suite-round-state.js.
// The steps' own logic is packages/engine/engine/suite-step.js, screenshot-step.js, test-ids.js, check-step.js and workflow-step.js;
// what they run on the machine goes through the run's machine adapter (`this.machine`, #353).

'use strict';

const { suiteDidNotRun } = require('@craftorio/shared/suite-result');
const fs = require('fs');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const capabilities = require('../capabilities');
const checkStep = require('../check-step');
const { childEnv } = require('../child-env');
const { buildCommitMessage } = require('../conventional-commits'); // #654: rule_check's [fix: …] commit
const { pushTarget } = require('../docs-push'); // #303
const evidence = require('../../domains/evidence/evidence');
const expectedFiles = require('../expected-files');
const { recordStep } = require('../record-docs-step');
const scenarios = require('../scenarios');
const { screenEntries, slotWaitTeller } = require('../screenshot-step');
const suiteStep = require('../suite-step');
const { routedStatus } = require('../suite-no-command'); // #71
const { blockedScriptsOf } = require('../suite-environment'); // #232
const { selectionLines } = require('../affected-tests');
const { changedFiles } = require('../import-graph'); // #657: off the engine's thread
const { flakyListPath } = require('../base-health-store'); // #697
const { recordRoundGreen } = require('../flaky-tests'); // #697
const { runWorkflowStep } = require('../workflow-step');
const testIds = require('../test-ids');
const { sameTestFilesStep } = require('../suite-test-files'); // #495
const { suiteSlotOption } = require('../suite-slot');
const visualBaselines = require('../visual-baselines');
const { render } = require('./templates');

// #697: the project's flaky list of a real run with a project, else null (a simulation never writes it)
/** @param {string} root @param {any} wr */
const flakyList = (root, wr) => (wr.projectId && !wr.machine?.simulated ? flakyListPath(root, wr.projectId) : null);

// push_base's output, its `push: no`, #370's rejected push, #467's issues left open, #588's bring_to: run/push-base-output.js
const {
  bringFixAlong,
  closeLeftOpenIssues,
  keptLocalOutput,
  pushesOn,
  pushOutput,
  pushRejected,
} = require('./push-base-output');
const { parseDuration, renderFileList } = require('./load');
const { pausedError } = require('./resume');
const {
  envSuffix,
  lastWholeRound,
  redRoundOf,
  roundLogName,
  stabilityRuns,
  testedTree,
} = require('./suite-round-state');
const { gib } = require('./turns');

// #276: a suite / e2e step waits at most this long for memory before it starts, and reruns at most
// this many times a round that failed during a memory incident
const MEMORY_WAIT_MS = 10 * 60e3;
const MAX_ENV_RERUNS = 2;

const methods = {
  // Rebuilds <run_dir>/evidence/manifest.json after a step (#146, packages/engine/domains/evidence/evidence.js): a new image
  // gets the worktree's commit (modified) or the base's (original); a step output's `screenshots:
  // [{ path, caption }]` (a file of the step's round folder, or a path under the run folder) gives
  // the captions. Nothing to do while the run has no evidence folder.
  recordEvidence(step, st, output) {
    if (!this.runDir || !fs.existsSync(evidence.evidenceRoot(this.runDir))) return;
    try {
      const captions = {};
      for (const s of Array.isArray(output?.screenshots) ? output.screenshots : []) {
        if (!s || typeof s.path !== 'string' || !s.caption) continue;
        const rel = path.isAbsolute(s.path) ? path.relative(this.runDir, s.path) : s.path;
        const p = rel.split(/[\\/]/).join('/');
        captions[p.includes('/') ? p : `evidence/${step.id}/round-${st.visits}/${p}`] = { caption: String(s.caption) };
      }
      // an E2E scenario's screenshots (#143): captioned with the scenario's name
      for (const s of scenarios.normalizeScenarios(output?.scenarios, this.runDir)) {
        for (const p of s.screenshots) {
          const key = p.includes('/') ? p : `evidence/${step.id}/round-${st.visits}/${p}`;
          if (!captions[key]) captions[key] = { caption: `Scenario: ${s.name}` };
        }
      }
      // a screenshots step (#185): its new elements and errors, with the captions of the developer's list
      let capture = null;
      if (output?.kind === 'screenshots' && output.folder) {
        const entries = this.ctx.steps[step.from]?.output?.screenshots;
        const names = Object.fromEntries((Array.isArray(entries) ? entries : []).filter((e) => e && typeof e.name === 'string').map((e) => [e.name, String(e.caption || '')]));
        capture = evidence.captureOf(output, names);
      }
      evidence.writeManifest(this.runDir, {
        captions, commit: this.worktreeHead(), baseCommit: this.worktree?.commit || null, base: this.worktree?.base || null, branch: this.worktreeBranch(),
        ...(capture ? { capture } : {}),
      });
    } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `evidence manifest: ${e.message}` });
    }
  },

  // A step output's E2E `scenarios` (#143): <run_dir>/e2e/scenarios.feature + scenarios.json
  // (packages/engine/engine/scenarios.js), the copy the gates' Dev/QA reads; never blocks the step.
  saveScenarios(step, output) {
    try {
      const saved = scenarios.recordScenarios(this.runDir, step.id, output);
      if (saved) this.emitEvent('file.saved', { step_id: step.id, path: saved.feature });
    } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `e2e scenarios: ${e.message}` });
    }
  },

  // `type: screenshots` (#144): the project's screenshot command once per entry of `from`'s
  // `screenshots` output, modified from the worktree and original at `base` (default: the
  // worktree's base ref), into evidence/<folder>/round-<visit>/ (packages/engine/engine/screenshot-step.js).
  // A simulated run captures nothing. Never throws: an error becomes the output's reason.
  async runScreenshots(step, st) {
    const folder = step.folder || step.id;
    // (a cast, not a declared type: `watch` is set in a callback the checker does not follow)
    let watch = /** @type {{ stop(): void } | null} */ (null);
    try {
      const base = step.base ? render(String(step.base), this.ctx).trim() : this.worktree?.ref || null;
      // #237: no screen listed → the changed views (derive_views: true) or (#576) pages, logged (screenshot-step.js screenEntries)
      const { entries, logs } = screenEntries(step, this.ctx.steps[step.from]?.output, this.ctx.inputs?.ui_folders, this.ctx);
      for (const message of logs) this.emitEvent('log', { level: 'info', message });
      return await this.machine.captureScreenshots({
        entries,
        cwd: this.ctx.worktree_dir,
        runDir: this.runDir,
        folder,
        round: st.visits,
        base: base || null,
        // #470: the repository's screenshot command gets the allowlisted environment
        env: { ...childEnv(process.env, { passthrough: this.envPassthrough() }), ...capabilities.agentEnv(this.scratchWorkspace(), this.workers, { scripts: true }), ...(this.buildEnv || {}) },
        signal: this.abort.signal,
        timeoutMs: parseDuration(step.timeout, undefined),
        log: (level, message) => this.emitEvent('log', { level, message }),
        // another run (or agent) is capturing: one Electron screenshot at a time on the machine (#199)
        onSlotWait: slotWaitTeller(this, step.id),
        // #276: each capture's process tree is watched by the memory guard
        onSpawn: (pid) => { watch?.stop(); watch = this.watchMemory({ rootPid: pid, stepId: step.id }); },
        // #465: the captures' output in logs/screenshots-<visit>.log, followed by the step's live terminal
        logFile: path.join(this.runDir, 'logs', `screenshots-${st.visits}.log`),
        onLog: ({ path: rel, command }) => this.emitEvent('step.log', { step_id: step.id, path: rel, command }),
      });
    } catch (e) {
      const reason = `the capture failed: ${e.message}`;
      return { kind: 'screenshots', folder, round: st.visits, dir: null, taken: 0, screens: 0, screenshots: [], errors: [], new_elements: [], reason, message: `No screenshots: ${reason}` };
    } finally {
      watch?.stop();
    }
  },

  // The whole-suite command of the run (its first suite step's, else the one the worktree's files
  // give, #575 every one found as one line), '' when none: what `full_suite: warn` compares an agent's commands with.
  suiteCommand() {
    const s = this.wf.steps.find((x) => x.type === 'suite');
    const cmd = s?.command ? render(String(s.command), this.ctx).trim() : '';
    return cmd || suiteStep.joinTestCommands(suiteStep.detectTestCommands(this.ctx.worktree_dir)) || '';
  },

  // #455: one whole suite at a time on the machine (suite-slot.js); also #495's whole suite on the base
  suiteSlot(stepId) { return suiteSlotOption(this, stepId); },

  // #527: the failures a base check confirmed red alone (the only ones red on the base too that a
  // suite round counts as pre-existing); null without a project: the #211 rule unchanged.
  confirmedOnBase(root) {
    return this.projectId ? this.machine.confirmedOnMain?.(root, this.projectId) ?? null : null;
  },

  // `type: suite` (#177): the project's whole test suite once (packages/engine/engine/suite-step.js), with the
  // environment a shell would give it (simulation only, no scratch workspace shared by every test
  // process, its own lock folder, #210), its log in logs/suite-<visit>.log; the run's known
  // pre-existing failures do not count, and the other failures are checked on the base checkout
  // (#211: those failing there too become the run's pre-existing failures and go to the project's
  // base-health store, #405 packages/engine/domains/project/base-health.js). #570: without a step `timeout`, a round has no limit on
  // its total time; it is stopped only when nothing moved (suite-step.js STALL_MS). Simulation: mockSequences.suite: { <step>: [...] }.
  // #403: each round of a local workflow first brings the moved local base into the branch
  // (bringBaseIn); the output's `base_commit` is the base commit it tested on.
  // `scope: affected` (#212): each visit runs only the affected test files (affectedSelection: the
  // import graph since the base, plus the files that failed in an earlier round). #521: they are the
  // run's gate: no whole suite runs after them. The whole suite runs only for a whole-suite selection
  // (a shared root changed, a project without a JS graph, most of the suite or none of the changed code
  // selected, a selection that cannot be computed) or a `scope: full` step; the release and the nightly
  // job (.github/workflows/unit-nightly.yml) keep it. #553: after a whole round, pass or fail
  // (this.wholeSuiteRun), the next rounds select from its commit. The output's `selection` says which files and why.
  // `files` (#220): only these test files (a rendered list; those missing from the worktree are left
  // out), never the whole suite after them. With `expect: red` (tests written before the code) the
  // run is a red check: `red_check` sorts the files into red / green (already passing: they guard
  // existing behaviour or are wrong) / broken (cannot run), the status is `broken` when one cannot
  // run (else pass: failing is expected), and `affected_tests` lists the existing tests that reach
  // the sources the new tests import (relatedTests, the code → tests graph). Simulation: default red.
  //
  // The memory guard (#276): each execution waits first while free memory is under the guard's floor
  // (at most MEMORY_WAIT_MS), its command's process tree is watched (a stop is named in its message),
  // and a round that fails while the guard recorded a stop or a low-memory period in its time window
  // runs again in the same visit (log <name>-env.log, output environment_reruns), at most
  // MAX_ENV_RERUNS times: only the last result is routed. mockSequences.suite.<step> is indexed by
  // execution (a visit plus its environment reruns).
  async runSuiteStep(step, st) {
    const command = step.command ? render(String(step.command), this.ctx).trim() : '';
    const output = await this.withLiveCommand(command || step.id, () => this.suiteRounds(step, st));
    return sameTestFilesStep(this, step, output, command, st.visits); // #495 `same_test_files` (a move refactor)
  },

  // The command a pause waits for while fn runs (#368, pauseState: a suite, the screenshots, a
  // transition action): it is never cut.
  async withLiveCommand(command, fn) {
    this.liveCommand = command;
    try {
      return await fn();
    } finally {
      this.liveCommand = null;
    }
  },

  async suiteRounds(step, st) {
    const guard = this.memoryGuard;
    this.suiteEnvReruns ??= {}; // step -> environment reruns so far in this run
    for (let reruns = 0; ; reruns++) {
      if (reruns) this.suiteEnvReruns[step.id] = (this.suiteEnvReruns[step.id] || 0) + 1;
      const execution = st.visits + (this.suiteEnvReruns[step.id] || 0);
      const logFile = path.join(this.runDir, 'logs', `${roundLogName(step.id, st.visits, reruns)}.log`);
      const logPrefix = guard ? await this.waitForMemory(step.id, { file: logFile, command: step.command ? render(String(step.command), this.ctx).trim() : '' }) : '';
      const stopped = [];
      const start = Date.now();
      const output = await this.suiteRound(step, st, { execution, reruns, stopped, logPrefix });
      const end = Date.now();
      if (stopped.length) {
        const list = [...new Set(stopped.map((ev) => `\`${ev.commandLine}\` (${gib(ev.bytes)} GB)`))].join(', ');
        output.memory_stops = stopped.map((ev) => ({ pid: ev.pid, command_line: ev.commandLine, bytes: ev.bytes, limit_bytes: ev.limitBytes }));
        output.message = `${output.message} The memory guard stopped ${list} for passing the memory limit of ${gib(stopped[0].limitBytes)} GB per process.`;
      }
      if (reruns) output.environment_reruns = reruns;
      const incidents = guard && output.status === 'fail' && reruns < MAX_ENV_RERUNS ? guard.incidentsBetween(start, end) : [];
      if (!incidents.length) return output;
      const what = incidents.some((i) => i.kind === 'stop') ? 'the memory guard stopped a process' : 'the machine was low on memory';
      this.emitEvent('log', { level: 'warn', kind: 'suite_env_rerun', step_id: step.id, message: `${step.id}: the round failed while ${what}: an environment failure, not the change's; it runs again once memory recovers (rerun ${reruns + 1} of at most ${MAX_ENV_RERUNS}).` });
    }
  },

  // #276: a suite / e2e step waits while free memory is under the memory guard's floor (memory.hold:
  // the Night watch counts a long one). #465 `log` { file, command }: the round's log, where the wait is
  // written as it starts (step.log: its live terminal shows it) → the lines written, '' without a wait
  async waitForMemory(stepId, log = /** @type {{ file: string, command?: string | null } | null} */ (null)) {
    let low = /** @type {{ freeBytes: number, floorBytes: number } | null} */ (null);
    let written = '';
    const note = (text) => {
      if (!log?.file) return;
      try {
        fs.mkdirSync(path.dirname(log.file), { recursive: true });
        fs.appendFileSync(log.file, text);
        written += text;
      } catch { /* the log is a convenience */ }
    };
    const r = await this.memoryGuard.waitForMemory({
      maxWaitMs: MEMORY_WAIT_MS,
      onWait: (info) => {
        low = info;
        const message = `${stepId} waits for memory before it starts: ${gib(info.freeBytes)} GB free, under the memory guard's floor of ${gib(info.floorBytes)} GB (at most ${MEMORY_WAIT_MS / 60e3} min).`;
        this.emitEvent('log', { level: 'warn', kind: 'memory_hold', step_id: stepId, message });
        if (log?.file && !written) {
          try { fs.rmSync(log.file, { force: true }); } catch { /* written over below */ }
          note(`# ${message}\n`);
          this.emitEvent('step.log', { step_id: stepId, path: path.relative(this.runDir, log.file).split(path.sep).join('/'), command: log.command || null });
        }
      },
    });
    if (low) {
      note(`# waited ${Math.round((r.waitedMs || 0) / 1000)} s for memory${r.recovered ? '' : ' (not recovered)'}\n`);
      this.emitEvent('memory.hold', { step_id: stepId, waited_ms: r.waitedMs, recovered: r.recovered, free_bytes: low.freeBytes, floor_bytes: low.floorBytes });
    }
    return written;
  },

  // One execution of a suite step (see runSuiteStep); stopped: what the memory guard stopped meanwhile;
  // logPrefix: what the round's log already holds (the wait for memory, #465)
  async suiteRound(step, st, { execution, reruns, stopped, logPrefix = '' }) {
    const seq = this.mockSequences?.suite?.[step.id];
    const mockResult = Array.isArray(seq) && seq.length ? seq[Math.min(execution, seq.length) - 1] : step.expect === 'red' ? 'fail' : 'pass';
    const root = path.dirname(path.dirname(this.runDir));
    const project = this.worktree?.repo || this.ctx.worktree_dir || '';
    // #521/#495: a move refactor's round (`same_test_files` set) runs whole: the moved test files must be
    // collected by the runner's own discovery, which a round naming the selected files never checks
    const moved = step.same_test_files && render(String(step.same_test_files), this.ctx).trim();
    const scope = moved ? 'full' : step.scope ? render(String(step.scope), this.ctx).trim() : 'full';
    const scenarioTotal /* #571: "N of the M scenarios" */ = visualBaselines.selectionScenarioTotal(step.scenario_selection && render(String(step.scenario_selection), this.ctx), this.ctx.worktree_dir);
    // an environment rerun logs next to the round's own log
    const env = envSuffix(reruns);
    const roundLog = roundLogName(step.id, st.visits, reruns);
    // #403: the change on top of the current local base (checkout.js bringBaseIn), before the tree is taken
    const sync = await this.bringBaseIn(step);
    // a rebase that could not be aborted leaves a half-rebased tree: never tested
    if (sync?.blocked) {
      const output = { kind: 'suite', status: 'blocked', round: st.visits, scope: 'full', command: null, log: null, exit_code: null, duration_ms: 0, timed_out: false, failures: [], preexisting: [], reason: sync.blocked, message: I18n.t('engine.suite_could_not_run', { reason: sync.blocked }), base_commit: sync.base_commit };
      this.emitEvent('log', { level: 'warn', kind: 'suite', step_id: step.id, status: output.status, failures: 0, message: `${step.id}: ${output.message}` });
      return output;
    }
    // #364: what this round tests, taken before it runs (output.commit, output.clean)
    const tested = await testedTree(this.ctx.worktree_dir);
    const changed = await this.filesChangedNow();
    const once = async (extra = {}) => {
      const onStop = (ev) => stopped.push(ev);
      // a simulated suite spawns nothing (no onSpawn): its watch starts here, without a process tree
      let watch = this.machine.simulated ? this.watchMemory({ stepId: step.id, onStop }) : null;
      const onSpawn = (pid) => { watch?.stop(); watch = this.watchMemory({ rootPid: pid, stepId: step.id, onStop }); };
      try {
        return await this.machine.runSuite({
          command: step.command ? render(String(step.command), this.ctx).trim() : '',
          cwd: this.ctx.worktree_dir,
          runDir: this.runDir,
          round: st.visits,
          env: { ...process.env, ...capabilities.agentEnv(null, null, { scripts: true }), ...(this.buildEnv || {}) },
          passthrough: this.envPassthrough(),
          // #272: the share of the runs active when this suite step starts, else the run's own
          testWorkers: this.workers?.suite,
          mockResult,
          preexisting: this.preexisting,
          testsPaths: this.wf?.tests_paths,
          signal: this.abort.signal,
          timeoutMs: step.timeout ? parseDuration(render(String(step.timeout), this.ctx).trim(), suiteStep.SUITE_TIMEOUT_MS) : null,
          history: project ? { file: path.join(root, 'cache', 'suite-durations.json'), project } : null,
          // `base_check: false` (#260, release.yaml): the worktree is the base itself, so a test that
          // fails there too is the regression to fix, never a pre-existing failure to wave through
          base: step.base_check === false ? null : () => this.suiteBase(),
          // #736: a failure red on the base too is pre-existing only when red on its last green commit too
          lastGreenBase: step.base_check === false ? null : () => this.suiteLastGreenBase(root),
          baseCacheDir: path.join(root, 'cache', 'base-tests'),
          confirmedOnBase: this.confirmedOnBase(root),
          // #232: a red from a native module whose install script was blocked is the environment's
          blockedScripts: blockedScriptsOf(this),
          log: (level, message) => this.emitEvent('log', { level, message }),
          // a suite step other than `suite` (an e2e step, #223) logs under its own name
          ...(step.id === 'suite' && !env ? {} : { logName: roundLog }),
          // #465: the log the command writes to, followed by the step's live terminal
          // #795: with the round's timeout, for the run chat's orchestrator message
          // #570: or its idle limit (no total limit unless the step writes a timeout)
          onLog: ({ path: rel, command, base, timeout_ms: timeoutMs, stall_ms: stallMs }) => this.emitEvent('step.log', { step_id: step.id, path: rel, command, ...(base ? { base: true } : {}), ...(timeoutMs ? { timeout_ms: timeoutMs } : {}), ...(stallMs && !timeoutMs ? { stall_ms: stallMs } : {}) }),
          stepId: step.id,
          ...(scenarioTotal != null ? { scenarioTotal } : {}),
          // the wait for memory was written to the round's log: kept when this execution writes that file
          ...(logPrefix && (extra.logName ? `${extra.logName}${env}` : roundLog) === roundLog ? { logPrefix } : {}),
          // #225: `coverage: true` adds node's coverage; the summary covers the files the run changed
          // (#396: and the failures are classed in or outside the change; null: unknown, in the change).
          // Only an execution of the whole suite measures it: a round of selected files (affected, failed
          // first, listed) runs bare, and coverage-summary.md stays the last whole run's (about a quarter
          // of the suite's time on this repository: 270 s bare, 341 s with coverage)
          coverage: step.coverage === true && extra.files === undefined,
          changedFiles: changed,
          onSpawn,
          // #697: the project's known flaky tests, recorded when one fails in the round and passes alone
          flakyList: flakyList(root, this),
          // #390: what the suite leaves running in the run's own worktree is stopped (never in a folder it does not own)
          sweep: !!this.worktree?.dir,
          ...(sync?.base_commit ? { baseCommit: sync.base_commit } : {}),
          ...this.suiteSlot(step.id),
          ...extra,
          ...(env && extra.logName ? { logName: `${extra.logName}${env}` } : {}),
        });
      } catch (e) {
        return { kind: 'suite', status: 'blocked', round: st.visits, scope: 'full', command: null, log: null, exit_code: null, duration_ms: 0, timed_out: false, failures: [], preexisting: [], reason: e.message, message: I18n.t('engine.suite_could_not_run', { reason: e.message }) };
      } finally {
        watch?.stop();
      }
    };
    let output;
    if (step.files !== undefined) {
      output = await this.listedFilesRound(step, st, once, mockResult, execution);
    } else if (['affected', 'changed', 'module'].includes(scope)) {
      output = scope === 'changed' ? await this.changedTestsRound(step, st, once) : await this.affectedRound(step, st, once, tested, scope);
    } else if (scope === 'failed') {
      output = await this.failedFirstRound(step, st, once, tested);
    } else {
      output = await once();
    }
    Object.assign(output, tested);
    if (sync) {
      output.base_commit = sync.base_commit;
      if (sync.note) output.message = `${output.message} ${sync.note}`;
    }
    output = routedStatus(output, step);
    const ran = !suiteDidNotRun(output.status);
    if (ran && output.scope !== 'files' && !output.whole_run) this.suiteRuns.engine++;
    // #697: a whole round that passed is a green for each known flaky test this step recorded (20 in a row: it leaves the list)
    const listed = flakyList(root, this);
    if (listed) recordRoundGreen(listed, output, { stepId: step.id });
    // the files that failed come back in the next round's affected set
    for (const f of output.failures || []) if (f.file && !this.suiteFailedFiles.includes(f.file)) this.suiteFailedFiles.push(f.file);
    if (output.preexisting_failures?.length && this.projectId) {
      this.machine.noteFailingOnMain(root, { projectId: this.projectId, commit: output.base_check?.commit, runId: this.runId, failures: output.preexisting_failures });
    }
    if (output.log) this.emitEvent('file.saved', { step_id: step.id, path: path.join(this.runDir, output.log) });
    if (output.base_check?.log) this.emitEvent('file.saved', { step_id: step.id, path: path.join(this.runDir, output.base_check.log) });
    if (output.coverage?.path) this.emitEvent('file.saved', { step_id: step.id, path: path.join(this.runDir, output.coverage.path) });
    this.emitEvent('log', { level: ['pass', 'not_run'].includes(output.status) ? 'info' : 'warn', kind: 'suite', step_id: step.id, status: output.status, failures: output.failures.length, message: `${step.id}: ${output.message}` });
    return output;
  },

  // A `scope: affected` round (#212, see runSuiteStep): the affected files. #521: they are the run's gate,
  // no whole suite follows them; the whole suite runs only for a whole-suite selection (a shared root
  // changed, most of the suite selected, a selection that cannot be computed), with the step's
  // whole_command (T6) when it names one. #553: after a whole suite, pass or fail (this.wholeSuiteRun,
  // its commit as `tested` gave it), the selection takes the changes since that commit. Only a whole
  // suite that stands for every file counts (lastWholeRound, #364: not timed out, every failure in a
  // known file). #736: the slow files the changes reach (their own file, or a file they read, edited,
  // deleted or renamed) join every affected selection, before any whole suite: a broken slow test goes
  // back to the developer without waiting for a whole round.
  // #234: the same narrowing from any red round with a file list (this.suiteRedRound, newer than the
  // whole suite): the next round runs its failed files plus the files the commits since its commit reach.
  // A red round without a file list (a runner crash, a timeout) or a green one clears it: the next round
  // selects as before. #175 `scope: module`: selects by module (its fallback: as affected); never whole_command.
  async affectedRound(step, st, once, tested, scope = 'affected') {
    const whole = this.wholeSuiteRun?.commit ? this.wholeSuiteRun : null;
    const red = this.suiteRedRound?.commit && (!whole || this.suiteRedRound.round > whole.round) ? this.suiteRedRound : null;
    const selection = await this.affectedRoundSelection(whole, red, scope);
    if (this.abort.signal.aborted) throw new Error('Cancelled'); // #657: Stop pressed during the selection (whose errors select the whole suite)
    this.emitEvent('log', { level: 'info', kind: 'suite', step_id: step.id, message: `${step.id}: ${selectionLines(selection).slice(0, 6).join('\n')}` });
    const listed = selection.mode !== 'all';
    // #787 `full_fallback: false` (fix.yaml's hotfix_tests): a whole-suite selection never widens (affected-round.js)
    if (!listed && step.full_fallback === false) return this.noWideningRound(step, st, once, selection);
    const crates = listed ? null : await this.cratesFirstRound(step, st, once, selection); // #200
    if (crates && !crates.affected) return crates;
    // #521: the selected files are the gate; a whole-suite selection of an affected step runs its whole_command (T6)
    const wholeCmd = !listed && !crates && scope === 'affected' ? this.wholeCommand(step) : null;
    const wholeOpts = wholeCmd ? { selection: { ...selection, why: `${selection.why} (\`${wholeCmd.command}\`: the workspaces the change reaches, from the cache where nothing they read changed)` }, ...wholeCmd } : { selection };
    const output = crates || await (listed ? this.selectedRound(st, once, selection, whole, red) : once(wholeOpts));
    if (output.scope === 'files') this.suiteRuns.affected = (this.suiteRuns.affected || 0) + 1;
    if (lastWholeRound([output]) && tested.commit) this.wholeSuiteRun = { round: st.visits, commit: tested.commit, tests: (output.passed || 0) + (output.failed || 0) };
    this.suiteRedRound = redRoundOf(output, st.visits, tested);
    return output;
  },

  // T6: the command of a `scope: affected` step's whole round, when the step names one (`whole_command`,
  // e.g. a monorepo's `npm run test:affected`, which runs every test of the workspaces the change reaches
  // through Turborepo): { command, env } with the run's base (TURBO_SCM_BASE, what the change is measured
  // from) and the workspace's shared cache (TURBO_CACHE_DIR, so one run reuses another's results), both
  // added to the suite's passthrough; null: the step's own command runs whole
  wholeCommand(step) {
    const command = step.whole_command ? render(String(step.whole_command), this.ctx).trim() : '';
    if (!command) return null;
    const root = path.dirname(path.dirname(this.runDir));
    const turbo = /** @type {Record<string, string>} */ ({ TURBO_CACHE_DIR: path.join(root, 'cache', 'turbo') });
    if (this.worktree?.base) turbo.TURBO_SCM_BASE = this.worktree.base;
    // the suite's environment is an allowlist (#470, child-env.js): these two pass through it
    return { command, env: { ...process.env, ...capabilities.agentEnv(null, null, { scripts: true }), ...(this.buildEnv || {}), ...turbo }, passthrough: [...this.envPassthrough(), ...Object.keys(turbo)] };
  },

  // A suite step with `files:` runs only the files it lists; `expect: red|green` (#355) checks them; `runs: n` n times (#283, stabilityRuns).
  async listedFilesRound(step, st, once, mockResult, execution = 1) {
    const cwd = this.ctx.worktree_dir;
    const given = renderFileList(step.files, this.ctx);
    const files = this.machine.existingFiles(cwd, given);
    const missing = given.filter((f) => !files.includes(f));
    const selection = { mode: 'affected', files, reasons: Object.fromEntries(files.map((f) => [f, `listed by ${step.id}`])), why: `the ${files.length} test file(s) the step lists${missing.length ? ` (not found: ${missing.join(', ')})` : ''}` };
    // new tests are not on the base: no base check for a red or a green check (#355: a failing pinned test is never waved through)
    let output = Number(step.runs) > 1
      ? await stabilityRuns(once, { files, selection, logName: `${step.id}-${st.visits}`, runs: Number(step.runs), seq: this.mockSequences?.suite?.[step.id], execution, mockResult, signal: this.abort.signal })
      : await once({ files, selection, logName: `${step.id}-${st.visits}`, mockResult: step.expect === 'red' && mockResult === 'broken' ? 'fail' : mockResult, ...(step.expect ? { base: null } : {}) });
    output.missing = missing;
    if (step.expect === 'red') output = await this.redCheckOutput(output, files, mockResult);
    if (step.expect === 'green') output = this.greenCheckOutput(output, cwd, given, files, missing);
    return output;
  },

  // What a suite round asks for the run's changed files: a function that gives them, null without a checkout or a base,
  // or throws why git could not list them. Read before the round, off the engine's thread (#657).
  async filesChangedNow() {
    const base = this.worktree?.base;
    if (!this.ctx.worktree_dir || !base) return () => null;
    try {
      const files = await changedFiles(this.ctx.worktree_dir, base, { remote: this.worktree?.remote !== false });
      return () => files;
    } catch (e) { return () => { throw e; }; }
  },

  // `scope: failed` (#324, release.yaml's e2e step): the first visit runs the whole suite; a later
  // visit runs only the files that failed in the step's previous round (`failures[].file`) plus the
  // `.feature` files changed since the base (the fixes), and when they pass the whole suite runs right
  // after (log <step>-<visit>-full.log, the focused run under `affected`), so only a green whole run
  // routes on. A red focused run is the visit's result. A previous round without failed files, or a
  // command that cannot be filtered (runSuite says so in `selection.why`): the whole suite.
  // #364: when the worktree is clean at the commit of the round that last ran the whole suite (a fix
  // round that changed nothing), the green focused run completes the round: that whole run's result
  // stands for the other files, no whole rerun (a whole pass, the focused run in `affected`, that run in
  // `whole_run`). A commit or change since then, or a whole round without a commit, keeps the rerun.
  async failedFirstRound(step, st, once, testedNow) {
    const prev = st.outputs?.at(-1);
    if (!prev) return once();
    const tested = testedNow || await testedTree(this.ctx.worktree_dir);
    const failed = [...new Set((prev.failures || []).map((f) => f.file).filter(Boolean))];
    const base = this.worktree?.base;
    const changed = this.ctx.worktree_dir && base ? (await changedFiles(this.ctx.worktree_dir, base, { remote: this.worktree?.remote !== false })).filter((f) => f.endsWith('.feature') && !failed.includes(f)) : [];
    const files = [...failed, ...changed];
    if (prev.status !== 'fail' || !failed.length) {
      return once({ selection: { mode: 'all', files: [], reasons: {}, why: `no file failed in round ${prev.round} (${prev.status}): the whole suite` } });
    }
    const reasons = Object.fromEntries([...failed.map((f) => [f, `failed in round ${prev.round}`]), ...changed.map((f) => [f, 'changed by a fix'])]);
    const selection = { mode: 'failed', files, reasons, why: `${files.length} file(s): ${failed.length} failed in round ${prev.round}${changed.length ? `, ${changed.length} changed by a fix` : ''}` };
    this.emitEvent('log', { level: 'info', kind: 'suite', step_id: step.id, message: `${step.id}: the files that failed first, then the whole suite: ${selection.why} (${files.join(', ')})` });
    let output = await once({ files, selection });
    if (output.scope !== 'files' || output.status !== 'pass') return output;
    const focused = { command: output.command, log: output.log, passed: output.passed, failed: output.failed, duration_ms: output.duration_ms, files };
    const whole = lastWholeRound(st.outputs);
    if (whole?.commit && whole.clean === true && tested.clean && tested.commit === whole.commit) {
      // the suite's result at this commit: the focused files now, that whole run for the others
      const sha = whole.commit.slice(0, 7);
      const why = `no commit since round ${whole.round}'s whole run (${sha}): the failed files passed, the whole suite is not rerun`;
      this.emitEvent('log', { level: 'info', kind: 'suite', step_id: step.id, message: `${step.id}: ${why}; round ${whole.round}'s result stands for the other files` });
      return {
        ...output,
        scope: 'full',
        selection: { ...selection, why: `${selection.why}; ${why}` },
        affected: focused,
        whole_run: { round: whole.round, commit: whole.commit, passed: whole.passed ?? null, failed: whole.failed ?? null },
        message: `The suite passed in round ${st.visits}: the ${files.length} file(s) that failed in round ${prev.round} passed (\`${output.command}\`), and round ${whole.round}'s whole run (${sha}) stands for the others: no commit since.`,
      };
    }
    if (output.log) this.emitEvent('file.saved', { step_id: step.id, path: path.join(this.runDir, output.log) });
    output = await once({ selection: { ...selection, why: `${selection.why}; they passed, so the whole suite runs once more` }, logName: `${step.id}-${st.visits}-full` });
    output.affected = focused;
    return output;
  },

  // `type: push_base` (#861, a Local run's push_main): the engine pushes the local base the run merged
  // (`merge: local`, ctx.local_merge) through the machine adapter (packages/engine/domains/local/local-push.js
  // pushBase: a normal push, or a fast-forward of the person's own repository when origin is a local folder
  // with the base checked out); no model call. The step itself never fails: a push that cannot go (origin moved,
  // uncommitted changes or a diverged base there, an error) leaves it merged locally, with the reason and the
  // commands in the output and the run's chat (a warn log; #73 a repository with no origin: an info one). → { kind, pushed, summary, target, how, reason,
  // commands }: pushed and summary as the agent's output had them. #370: `cause` moved | error; `moved` (with `onto`)
  // when origin moved and the local base went back on it (pushRejected: the workflow sends it to resolve_merge),
  // `failed` when the push did not land and no retry can fix it (the workflow ends the run as failed); once
  // pushed after such a rebase, `rebased_onto` and a summary that starts "<base> had moved: rebased onto <sha> and pushed".
  async runPushBaseStep(step) {
    const wt = this.worktree;
    const out = (pushed, summary, extra = {}) => ({ kind: 'push_base', pushed, summary, target: null, how: null, reason: summary, commands: [], ...extra });
    if (!this.ctx.local_merge || !wt?.repo) {
      const output = out(false, `Nothing pushed: ${this.machine.simulated ? 'a simulated run merges nothing locally' : 'the run did not merge into the local base'}.`);
      this.emitEvent('action.executed', { command: 'push: local base', skipped: true, output: output.summary });
      return output;
    }
    const kept = await keptLocalOutput(this, step, wt, out);
    if (kept) return kept;
    let output;
    let noRemote = false;
    // #370: the origin/<base> commit an earlier visit's rejected push rebased the run onto (resolve_merge)
    const rebasedOnto = this.ctx.local_push?.moved_onto || null;
    try {
      const r = await this.machine.pushBase({ repo: wt.repo, base: wt.base });
      output = pushOutput(r, wt.base, rebasedOnto, out);
      noRemote = !!r.noRemote;
      if (r.rejected) output = await pushRejected(this, wt, output);
      // #467: the run's issues the push should have closed and that are still open get closed
      output = await closeLeftOpenIssues(this, step, wt, r, output);
      if (output.pushed) output = await bringFixAlong(this, step, wt, output, { push: true });
    } catch (e) {
      // #370: auth, network, a protected branch: no rebase fixes it; `failed` ends the run as failed, never success
      output = out(false, `Could not push ${wt.base}: ${e.message.split('\n')[0].replace(/\.+$/, '')}. The run is merged locally; push it from the Backlog.`, { cause: 'error', failed: true });
    }
    // #370 moved_onto: kept until a push lands, so the push after resolve_merge says it needed a rebase
    const movedOnto = output.moved ? output.onto : output.pushed ? null : rebasedOnto;
    this.ctx.local_push = { pushed: output.pushed, target: output.target, how: output.how, reason: output.reason, ...(movedOnto ? { moved_onto: movedOnto } : {}) };
    // the reason, then each command in a log line of its own: the run's chat clips a warning at 400 characters,
    // and a long macOS path must not cut a command (#73: no remote is no warning, there is nothing to push to)
    const level = output.pushed || noRemote ? 'info' : 'warn';
    this.emitEvent('log', { level, kind: 'push_base', step_id: step.id, message: output.commands.length ? `${output.reason} To bring the commits over, run:` : output.summary });
    for (const command of output.commands) this.emitEvent('log', { level, kind: 'push_base', step_id: step.id, message: command });
    return output;
  },

  // `type: push_docs` (#290, after the record's `merge: local`): pushes the documents repository's local base
  // (worktree.repo / .base) when `push` (sdlc-record: `{{ inputs.docs_push }}`) says yes, after the content check
  // (packages/engine/engine/docs-push.js, never forced). Nothing pushed without inputs.docs_repo (the product is
  // pushed only in Remote mode: #358 a target with `remote`, pushed whatever `push` says, updated on origin first)
  // or when nothing merged. Never fails the run; a `log` (kind push_docs) carries the message.
  // #303 sdlc-test's stage record committed in the documents checkout itself: its docs_branch (pushTarget).
  async runPushDocsStep(step) {
    const nothing = (message, status = 'skipped') => ({ kind: 'push_docs', status, pushed: false, findings: [], reason: message, message });
    const target = pushTarget({ recorded: this.ctx.steps?.[step.from || 'record']?.output || {}, inputs: this.ctx.inputs, worktree: this.worktree, localMerge: this.ctx.local_merge, simulated: this.machine.simulated });
    const push = !!target.remote || pushesOn(step, this.ctx);
    const output = target.skip ? nothing(target.skip)
      : await Promise.resolve().then(() => this.machine.pushDocs({ repo: target.repo, base: target.base, files: target.files, push, update: !!target.remote })).catch((e) => nothing(`Not pushed: ${String(e.message).split('\n')[0]}. The commit stays in the local ${target.base}.`, 'failed'));
    const level = output.pushed || ['waiting', 'skipped'].includes(output.status) ? 'info' : 'warn';
    this.emitEvent('log', { level, kind: 'push_docs', step_id: step.id, status: output.status, message: output.message });
    return output;
  },

  // `type: test_ids` (#246): the test ids the E2E step definitions use and the renderer lacks, in the
  // run's checkout (packages/engine/engine/test-ids.js, the rule test/e2e-playwright.test.js uses too), with the
  // project's own folders when the step names them (`steps`, `renderer`: templates, repository-relative).
  // Output: { kind: 'test_ids', status: pass | missing | skipped, missing: [{ id, files }], message };
  // skipped when the project has no step definitions (no BDD steps) or the run has no checkout.
  runTestIdsStep(step, st) {
    const dir = this.ctx.worktree_dir;
    // #588: each field renders to one folder or several, one per line or comma-separated (the hero
    // workflow joins its `steps_folders` / `ui_folders` inputs)
    // #80: a `renderer` field that renders empty (a project without UI folders) is the whole repository ('.'),
    // never src/renderer
    const folder = (key, def, empty = def) => {
      const list = (step[key] ? render(String(step[key]), this.ctx) : '').split(/[\n,]/).map((f) => f.trim()).filter(Boolean);
      return list.length ? list : [step[key] ? empty : def];
    };
    const folders = { steps: folder('steps', testIds.DEFAULT_STEPS), renderer: folder('renderer', testIds.DEFAULT_RENDERER, '.') };
    const base = { kind: 'test_ids', round: st.visits, steps: folders.steps, renderer: folders.renderer, missing: [] };
    let output;
    if (!dir || !fs.existsSync(dir)) {
      output = { ...base, status: 'skipped', message: 'Test id check skipped: the run has no checkout.' };
    } else if (!testIds.stepFiles(dir, folders).length) {
      output = { ...base, status: 'skipped', message: `Test id check skipped: the project has no BDD step definitions in ${folders.steps.join(', ')}.` };
    } else {
      const missing = testIds.missingTestIds(dir, folders);
      // #80: the root folder reads as "the repository", not "."
      const where = folders.renderer.map((f) => (testIds.normFolder(f) ? f : 'the repository')).join(', ');
      output = missing.length
        ? { ...base, status: 'missing', missing, message: `${missing.length} test id(s) the E2E step definitions use are not in ${where}:\n${testIds.missingTestIdLines(missing)}` }
        : { ...base, status: 'pass', message: `Every test id the E2E step definitions use is in ${where}.` };
    }
    this.emitEvent('log', { level: output.status === 'missing' ? 'warn' : 'info', kind: 'test_ids', step_id: step.id, status: output.status, message: `${step.id}: ${output.message}` });
    return output;
  },

  // `type: visual_baselines` (#696): the baselines the issue's @visual scenarios use and the run's
  // checkout lacks (packages/engine/engine/visual-baselines.js). `issues`: a template, the issue numbers
  // (comma- or space-separated); `steps`: the step definition folders, as in `type: test_ids`.
  // Output: { kind: 'visual_baselines', status: pass | missing | skipped, missing: [{ name, file,
  // feature, scenario, command }], message }; skipped when the run has no checkout or no issue.
  runVisualBaselinesStep(step, st) {
    const dir = this.ctx.worktree_dir;
    const issues = (step.issues ? render(String(step.issues), this.ctx) : '').split(/[\s,]+/).map((n) => Number(n.replace(/^#/, ''))).filter((n) => Number.isInteger(n) && n > 0);
    const steps = (step.steps ? render(String(step.steps), this.ctx) : '').split(/[\n,]/).map((f) => f.trim()).filter(Boolean);
    const base = { kind: 'visual_baselines', round: st.visits, issues, missing: [] };
    let output;
    if (!dir || !fs.existsSync(dir)) {
      output = { ...base, status: 'skipped', message: 'Baseline check skipped: the run has no checkout.' };
    } else if (!issues.length) {
      output = { ...base, status: 'skipped', message: 'Baseline check skipped: the run names no issue.' };
    } else {
      const missing = visualBaselines.missingBaselines(dir, { issues, ...(steps.length ? { steps } : {}) });
      output = missing.length
        ? { ...base, status: 'missing', missing, message: `${missing.length} baseline(s) the issue's @visual scenarios use are not committed: create each one with its update command and commit it.\n${visualBaselines.missingBaselineLines(missing)}` }
        : { ...base, status: 'pass', message: 'Every baseline the issue\'s scenarios use is committed.' };
    }
    this.emitEvent('log', { level: output.status === 'missing' ? 'warn' : 'info', kind: 'visual_baselines', step_id: step.id, status: output.status, message: `${step.id}: ${output.message}` });
    return output;
  },

  // `type: docs_check` (#757): the docs the run's issues list under `## Expected files` against the
  // run's diff (packages/engine/engine/expected-files.js), no agent, no model call. `base`: a template,
  // the branch the diff starts from; `from`: the step whose `left_out` excuses a doc (default develop).
  // Output: { kind: 'docs_check', status: pass | missing | skipped, expected, touched, declared,
  // missing, message, round }; skipped without docs to expect or without a checkout.
  async runDocsCheckStep(step, st) {
    const dir = this.ctx.worktree_dir;
    const base = (step.base ? render(String(step.base), this.ctx).trim() : '') || 'HEAD';
    const leftOut = this.ctx.steps?.[step.from || 'develop']?.output?.left_out || [];
    const text = String(this.ctx.inputs?.task || '');
    let changed = [];
    let why = '';
    if (!dir || !fs.existsSync(dir)) why = 'the run has no checkout';
    else {
      try { changed = await changedFiles(dir, base); } catch (e) { why = `the diff could not be read (${String(e.message).split('\n')[0]})`; }
    }
    let output = { kind: 'docs_check', round: st.visits, ...expectedFiles.checkExpectedDocs({ text, changed, leftOut }) };
    if (why && output.status !== 'skipped') output = { ...output, status: 'skipped', missing: [], message: `${output.message.split('\n')[0]} Docs check skipped: ${why}.` };
    this.emitEvent('log', { level: output.status === 'missing' ? 'warn' : 'info', kind: 'docs_check', step_id: step.id, status: output.status, message: `${step.id}: ${output.message.split('\n')[0]}` });
    return output;
  },

  // `type: record_docs` (#702, sdlc-record): the Code & Build run `inputs.run` recorded in its work item's
  // docs (packages/engine/engine/record-docs-step.js) from the run's inputs `merged_commit`, `pr_url`,
  // `issues` and `evidence` only; `item` (default inputs.item) and `branch` (default
  // sdlc-record/<item>-<run id>) are templates. Only in the run's own worktree; a simulation writes
  // nothing and says what it would record. Output: { kind: 'record_docs', status: recorded | invalid |
  // skipped, commit, files, problems, built, message }.
  async runRecordDocsStep(step) {
    const inputs = this.ctx.inputs || {};
    const item = (step.item ? render(String(step.item), this.ctx) : String(inputs.item ?? '')).trim();
    const run = String(inputs.run ?? '').trim();
    // sdlc-test's own record (`stage:`): the Test stage's status and summary in test.md
    const stage = step.stage ? render(String(step.stage), this.ctx).trim() : '';
    const branch = (step.branch ? render(String(step.branch), this.ctx) : `sdlc-record/${item}-${this.runId}`).trim();
    // #290 the documents folder of the project (docs-location.js, `intents` in a separate documents repository)
    const folder = String(inputs.docs_folder || '').trim() || undefined;
    const where = folder || 'docs/work';
    const docsRepo = String(inputs.docs_repo || '').trim(); // #303 sdlc-test's stage record goes to the documents checkout
    const skipped = (message) => ({ kind: 'record_docs', status: 'skipped', item, run, commit: null, files: [], problems: [], built: false, message });
    let output;
    if (this.machine.simulated) output = skipped(stage ? `Simulated: ${where}/${item}/test.md would be set to status ${stage}.` : `Simulated: run ${run || '(none)'} would be recorded in ${where}/${item}/plan.md (Progress) and test.md (evidence).`);
    else if (!this.worktree || !this.ctx.worktree_dir) output = skipped('The run has no worktree of its own: nothing is written in the repository folder.');
    else {
      try {
        const summary = step.stage_summary ?render(String(step.stage_summary), this.ctx) : '';
        output = await recordStep(this.ctx.worktree_dir, { stage, summary, docsRepo, docsBranch: inputs.docs_branch, item, run, branch, folder, inputs, runsDir: path.dirname(this.runDir) });
      } catch (e) {
        output = { ...skipped(`Nothing recorded: ${e.message}`), status: 'invalid' };
      }
    }
    const problems = (output.problems || []).map((p) => `- ${p.file}: ${p.message}`).join('\n');
    this.emitEvent('log', { level: output.status === 'invalid' ? 'warn' : 'info', kind: 'record_docs', step_id: step.id, status: output.status, message: `${step.id}: ${output.message}${problems ? `\n${problems}` : ''}` });
    return output;
  },

  // `type: check` (#404): the project's rule checks in the run's checkout (packages/engine/engine/check-step.js),
  // `command` rendered (empty: the project's `check` script), `timeout` optional, the log under logs/check-<visit>.log
  // (check-<step id>-<visit>.log when the workflow has several check steps, #598, the probe); `dir` (#63) runs it in another folder, for a workflow with no worktree (never
  // swept: the run does not own it). Output: { kind: 'check', status: pass | fail | skipped, command,
  // findings, message, round } (+ failure_kind, cause and environment on a failure, #30: the
  // workflow sends an environment failure to its check_environment gate, never back to develop). #50: without a
  // command and a `check` script, the linter and type checker found in the project, one log each, their findings
  // against the run's base checkout (suiteBase, prepared only when one fails); the output's `notes` go to the log.
  // #235: `guards` (rendered, relative to dir) names a guard list whose test files run too, the run's test workers
  // at a time: a failing one is a rule finding. A simulated run runs none (#705: its checks stay trivial), nor a [fix: …] (#654).
  async runCheckStep(step, st) {
    const [command, listed] = [step.command, step.guards].map((v) => (v ? render(String(v), this.ctx).trim() : ''));
    const guards = this.machine?.simulated ? '' : listed;
    const timeoutMs = step.timeout ? parseDuration(render(String(step.timeout), this.ctx).trim(), undefined) : undefined;
    const dir = step.dir ? render(String(step.dir), this.ctx).trim() : this.ctx.worktree_dir;
    const logFile = path.join(this.runDir, 'logs', (this.wf?.steps || []).filter((s) => s.type === 'check').length > 1 ? `check-${step.id}-${st.visits}.log` : `check-${st.visits}.log`);
    const onLog = ({ command: cmd, logFile: log }) => this.emitEvent('step.log', { step_id: step.id, path: `logs/${path.basename(log)}`, command: cmd });
    const baseCheckout = step.dir ? null : () => this.suiteBase();
    const output = { ...(await checkStep.runCheck({ baseCheckout, dir, command, guards, logFile, env: { ...childEnv(process.env, { passthrough: this.envPassthrough() }), ...capabilities.AGENT_ENV, ...(this.buildEnv || {}) }, testWorkers: this.workers?.testWorkers, timeoutMs, signal: this.abort.signal, sweep: !step.dir && !!this.worktree?.dir, onLog, fixCommit: this.machine?.simulated || step.dir ? '' : buildCommitMessage({ type: 'chore', subject: 'regenerate generated files', issues: this.issueNumbers() }) })), round: st.visits };
    if (listed && !guards) output.message = `${output.message}\nGuards of ${listed} not run: a simulated run.`;
    const cause = 'cause' in output && output.cause;
    const log = (message) => this.emitEvent('log', { level: output.status === 'fail' ? 'warn' : 'info', kind: 'check', step_id: step.id, status: output.status, message: `${step.id}: ${message}` });
    log(cause || output.message.split('\n')[0]);
    // a message's first line has the notes; a cause does not
    if (cause && 'notes' in output) for (const note of output.notes) log(note);
    return output;
  },

  // A suite output turned into the red check of tests written before the code (#220): red_check,
  // affected_tests (+ affected_reasons), status broken | pass (| blocked), and a message for the
  // next prompt that names the already-green files.
  async redCheckOutput(output, files, mockResult) {
    if (suiteDidNotRun(output.status)) return output;
    const check = this.machine.redCheck(output, files, { mockResult });
    let related = { files: [], reasons: {}, why: '' };
    if (files.length) {
      try { related = await this.machine.relatedTests({ root: this.ctx.worktree_dir, tests: files }); } catch (e) { related.why = `the related tests could not be listed (${e.message.split('\n')[0]})`; }
    }
    const lines = [`Red check of ${files.length} test file(s) written before the code (\`${output.command}\`):`];
    if (check.red.length) lines.push(`- red, as expected: ${check.red.join(', ')}`);
    for (const p of check.partly_green) lines.push(`- ${p.file}: ${p.passed} test(s) already pass, ${p.failed} fail`);
    if (check.green.length) lines.push(`- already green (they pass before any code: they guard existing behaviour or are wrong): ${check.green.join(', ')}`);
    for (const b of check.broken) lines.push(`- cannot run: ${b.file}: ${b.error}`);
    if (output.missing?.length) lines.push(`- not found in the worktree: ${output.missing.join(', ')}`);
    if (!files.length) lines.push('- no test file to check');
    if (related.why) lines.push(`Existing tests related to them: ${related.why}${related.files.length ? `: ${related.files.join(', ')}` : ''}`);
    if (output.human_log || output.log) lines.push(`Log: ${path.join(this.runDir, output.human_log || output.log)}`);
    return {
      ...output,
      status: check.broken.length ? 'broken' : 'pass',
      red_check: check,
      affected_tests: related.files,
      affected_reasons: related.reasons,
      message: lines.join('\n'),
    };
  },

  // `type: workflow` (#174): the child runs of the step (packages/engine/engine/workflow-step.js), started through
  // startChild; the run shows as waiting while they go. Each one lands in `child_runs` (summary).
  async runChildWorkflows(step, st) {
    this.setStatus(this.orchestrator, 'waiting');
    const emit = (type, data) => {
      if (type === 'workflow.child_started') {
        this.childRuns.push({
          run_id: data.child_run_id, step_id: step.id, visit: st.visits, ...(data.index !== undefined ? { index: data.index, label: data.label } : {}), workflow: data.workflow, status: 'running',
          ...(data.resumed_from ? { resumed_from: data.resumed_from } : {}), ...(data.reused ? { reused: true } : {}),
        });
      }
      if (type === 'workflow.child_finished') {
        const c = this.childRuns.find((x) => x.run_id && x.run_id === data.child_run_id);
        if (c) Object.assign(c, { status: data.status, cost_usd: data.cost_usd || 0, ...(data.cost_approx ? { cost_approx: true } : {}) });
      }
      this.emitEvent(type, data);
    };
    try {
      const output = await runWorkflowStep({
        step, render, emit, startChild: this.startChild, signal: this.abort.signal, previous: this.previousChildren(step),
        // #368: the children pause with this run; none starts once it pauses
        paused: () => !!this.pausing, handles: this.childHandles,
        scope: { ...this.ctx, iteration: st.iteration },
        parent: { run_id: this.runId, workflow: this.wf.metadata?.name || path.basename(this.file), depth: this.parent?.depth || 0 },
      });
      // #368: its children paused with this run: the run ends paused here, Resume runs the step
      // again and resumes them where they paused (whatever this.pausing says now: a Cancel pause that
      // came after a child had paused cannot take that back)
      if (output.status === 'paused' && !this.abort.signal.aborted) throw pausedError();
      return output;
    } finally {
      this.setStatus(this.orchestrator, 'active');
    }
  },
};

module.exports = {
  methods,
};
