// @ts-check
// Tests around an agent's turn (#250, from packages/engine/engine/workflow.js): the ```run-tests requests a turn
// ends with (`serveTestRequests`, `runTestRequest`, #212) and the follow-up prompt with their result,
// the code → tests map written for the agents (`writeTestMap`, #219), the affected test files of a
// `scope: affected` suite step (`affectedSelection`), the leftover test files a step commits
// (`commitLeftoverTests`, #209), and the prompts that send back a turn that edited test files or
// protected files (`testsRefusedPrompt`, `protectedRefusedPrompt`, #220) or production code
// (`productionRefusedPrompt`, #283).

'use strict';

const { suiteDidNotRun } = require('@craftorio/shared/suite-result');
const fs = require('fs');
const path = require('path');
const { git } = require('../worktree');
const capabilities = require('../capabilities');
const { buildCommitMessage } = require('../conventional-commits');
const { testMapMarkdown } = require('../affected-tests');
const { testMap } = require('../import-graph'); // #657: off the engine's thread
const testPaths = require('../test-paths');
const { render } = require('./templates');
const {
  extractJson,
  MAX_TEST_REQUESTS,
  parseTestRequest,
  validateSchema,
} = require('./outputs');
const { blockedScriptsOf } = require('../suite-environment');

// #232: a native module missing because its install script was blocked: not the agent's to fix
const environmentLines = (output) => (output.failure_kind === 'environment' ? [`Environment problem, not your code (do not change the code for it): ${output.cause}`] : []);

const methods = {
  // The test files the run's change can break (#212, packages/engine/engine/affected-tests.js), plus the files
  // that failed in an earlier round (`this.suiteFailedFiles`): { mode, files, reasons, why, ... }.
  // Simulation: two simulated files. A run without a worktree or a base: the whole suite (the
  // machine adapter's affectedTests, packages/engine/engine/machine-actions.js). #553 `since`: a commit (the run's
  // whole suite) the changes are taken from instead of the base. #234 `failed`: the failed files to add
  // instead of every file that failed in the run (a red round's own failures). #175 `scope`: 'module' selects
  // by module (affected-tests.js moduleSelection), 'affected' (default) by the import graph. #657: it takes
  // seconds on a big repository; Stop pressed meanwhile rejects with 'Cancelled', so no test starts after it.
  async affectedSelection({ since = '', failed = null, scope = 'affected' } = {}) {
    const base = since || this.worktree?.base || render(this.wf.orchestrator?.worktree?.base || '', this.ctx).trim();
    const selection = await this.machine.affectedTests({ root: this.ctx.worktree_dir, base, failed: failed || this.suiteFailedFiles, remote: this.worktree?.remote !== false, scope });
    if (this.abort.signal.aborted) throw new Error('Cancelled');
    return selection;
  },

  // The numbers of the run's issues, for the engine's own commits (`(#n)`, #279; also run/format-check-step.js)
  issueNumbers() {
    return (this.issues || []).map((i) => i?.number ?? (/(\d+)\/?$/.exec(String(i?.url ?? i)) || [])[1]).filter(Boolean);
  },

  // `commit_tests: true` on the test writer's step (#209): the run never goes on (build, evidence,
  // verify, the local merge) with its files uncommitted. Only the run's own worktree is touched.
  // Leftovers that are all test files (tests_paths) are committed by the engine, without a model
  // call; other changed files (production code, generated files) are never committed: the step goes
  // back to its agent once with the list, then a gate asks the owner.
  async commitLeftoverTests(step, st, output) {
    const dir = this.worktree?.workDir;
    if (!dir) return output;
    const agentName = step.agent;
    if (output?.committed === false) {
      this.emitEvent('log', { level: 'warn', kind: 'tests_uncommitted', step_id: step.id, agent: agentName, message: `[${agentName}] answered committed: false in ${step.id}; the orchestrator checks the worktree for files left uncommitted.` });
    }
    const isTest = testPaths.testMatcher(this.wf.tests_paths);
    const leftovers = async () => {
      const root = await git(['rev-parse', '--show-toplevel'], dir);
      const files = (await testPaths.localChanges(root)).sort();
      return { root, tests: files.filter(isTest), others: files.filter((f) => !isTest(f)) };
    };
    const commit = async ({ root, tests }) => {
      await git(['add', '-A', '--', ...tests], root);
      // #279: a Conventional Commit, `test: add tests left uncommitted (#n)`
      await git(['commit', '-m', buildCommitMessage({ type: 'test', subject: 'add tests left uncommitted', issues: this.issueNumbers() })], root);
      const hash = await git(['rev-parse', 'HEAD'], root);
      this.testsAutocommitted.push({ step_id: step.id, files: tests, commit: hash });
      this.emitEvent('tests.autocommitted', { step_id: step.id, agent: agentName, files: tests, commit: hash });
      this.emitEvent('log', { level: 'warn', kind: 'tests_autocommitted', step_id: step.id, agent: agentName, files: tests, commit: hash, message: `Tests committed by the orchestrator (${tests.length} file${tests.length === 1 ? '' : 's'}, ${hash.slice(0, 8)}): ${agentName} left them uncommitted in ${step.id}.` });
      return { ...output, committed: true, autocommitted: { files: tests, commit: hash } };
    };
    let left = await leftovers();
    if (!left.others.length) return left.tests.length ? commit(left) : output;

    const list = (files) => files.map((f) => `- ${f}`).join('\n');
    this.emitEvent('log', { level: 'warn', kind: 'tests_uncommitted', step_id: step.id, agent: agentName, files: left.others, message: `[${agentName}] left files that are not tests uncommitted in ${step.id}: ${left.others.join(', ')}; the step goes back to it once.` });
    const fix = `The orchestrator found uncommitted changes in the worktree after your turn. Files that are not tests (tests_paths), which you may not leave changed:\n${list(left.others)}\n`
      + `${left.tests.length ? `Test files, still to commit:\n${list(left.tests)}\n` : ''}`
      + 'Commit your test files; revert the others (`git checkout -- <file>`, or delete a new generated file) or, when a change of production code is needed, revert it and report it in your answer. '
      + 'Then answer again in full, in the format you were asked for, with `committed: true`.';
    const hint = { stepId: step.id, visit: st.visits, schema: step.output_schema, agent: agentName, sequences: this.mockSequences };
    const res = await this.sendToAgent(agentName, fix, { stepId: step.id, hint, retry: true });
    st.lastAnswer = res.text;
    try {
      const out = extractJson(res.text);
      if (!step.output_schema || !validateSchema(out, step.output_schema).length) output = out;
    } catch { /* the first answer stays the step's output */ }

    left = await leftovers();
    if (left.others.length) {
      const gate = {
        id: step.id,
        raw: true,
        message: `${agentName} left files that are not tests uncommitted in ${step.id}, after being asked once to commit its tests and revert the others:\n${list(left.others)}\n\n`
          + `Worktree: ${left.root}. Commit or revert them there, then continue (test files still uncommitted are committed by the orchestrator); or stop the run.`,
        choices: [{ id: 'continue', label: 'Continue' }, { id: 'stop', label: 'Stop the run' }],
      };
      const { answer } = await this.requestApproval(gate);
      if (answer !== 'continue') throw new Error(`Stopped at ${step.id}: files that are not tests were left uncommitted (${left.others.join(', ')}).`);
      left = await leftovers();
    }
    return left.tests.length ? commit(left) : output;
  },

  // The code → tests map of an agent's checkout (#219, a step's `test_map: true`), written to
  // <run_dir>/test-map.md for each turn (the graph of packages/engine/engine/affected-tests.js) → its path.
  // A mock run builds it once per folder: its agents never change the checkout, and the graph of a
  // whole repository takes seconds per turn (#705). The cache holds the promise: agents of a fan-out share it.
  async writeTestMap(agentName) {
    const agent = { ...(this.wf.defaults || {}), ...this.wf.agents[agentName] };
    const file = path.join(this.runDir, 'test-map.md');
    const root = this.workingDir(agent);
    const cache = this.machine.simulated ? (this.mockTestMaps ||= new Map()) : null;
    let building = cache?.get(root);
    if (!building) {
      building = testMap({ root }).catch((e) => ({ mode: 'none', why: e.message.split('\n')[0], sources: {} }));
      cache?.set(root, building);
    }
    const map = await building;
    fs.mkdirSync(this.runDir, { recursive: true });
    fs.writeFileSync(file, testMapMarkdown(map));
    return file;
  },

  // Agents ask, the orchestrator runs (#212): a turn that ends with a ```run-tests block (one test
  // file per line, or `affected` for the affected tests of the run's change) has them run by the
  // engine in the agent's working folder (suite-step.js runSuite with files, log
  // logs/tests-<step>-<n>.log), and the agent resumes in the same step with a summary only: the
  // passed / failed counts, each failure's test, file and first lines, and the log's path. At most
  // MAX_TEST_REQUESTS per turn; after that the last answer stands.
  async serveTestRequests(agentName, prompt, res, opts) {
    for (let n = 1; ; n++) {
      const request = parseTestRequest(res?.text);
      if (!request) return res;
      if (n > MAX_TEST_REQUESTS) {
        this.emitEvent('log', { level: 'warn', kind: 'test_request', agent: agentName, message: `[${agentName}] asked to run tests more than ${MAX_TEST_REQUESTS} times in ${opts.stepId || 'a delegated turn'}: its last answer stands` });
        return res;
      }
      const summary = await this.runTestRequest(agentName, opts.stepId, request);
      res = await this.agentTurn(agentName, this.testResultsPrompt(agentName, prompt, res.text, summary), { ...opts, retry: true });
    }
  },

  // Runs one request → the summary for the agent's prompt (never the output itself).
  async runTestRequest(agentName, stepId, request) {
    const agent = { ...(this.wf.defaults || {}), ...this.wf.agents[agentName] };
    const cwd = render(agent.working_dir || '', this.ctx).trim() || this.ctx.worktree_dir;
    // #657: this request's own number: another agent's request may come while this one awaits its selection
    const n = this.testRequests = (this.testRequests || 0) + 1;
    const root = path.dirname(path.dirname(this.runDir));
    let files = this.machine.existingFiles(cwd, request.files);
    const missing = request.files.filter((f) => !files.includes(f));
    const reasons = Object.fromEntries(files.map((f) => [f, `asked by ${agentName}`]));
    let why = `asked by ${agentName}`;
    if (request.affected) {
      const sel = await this.affectedSelection();
      if (sel.mode !== 'affected') {
        return `The orchestrator did not run the affected tests: ${sel.why}. The whole suite runs in the workflow's suite step, not in your turn; ask for given test files instead (one per line in the run-tests block).`;
      }
      for (const f of sel.files) if (!files.includes(f)) { files.push(f); reasons[f] = sel.reasons[f]; }
      why = sel.why;
    }
    if (!files.length) return `The orchestrator ran no test: ${missing.length ? `these files do not exist in ${cwd}: ${missing.join(', ')}` : 'no test file reaches your change'}.`;
    const name = `tests-${String(stepId || agentName).replace(/[^\w-]/g, '_')}-${n}`;
    this.emitEvent('log', { level: 'info', kind: 'test_request', agent: agentName, step_id: stepId || null, message: `[${agentName}] asked to run ${files.length} test file(s): the orchestrator runs them (log logs/${name}.log)` });
    const output = await this.machine.runSuite({
      command: this.suiteCommand(), cwd, runDir: this.runDir, round: n, logName: name,
      env: { ...process.env, ...capabilities.agentEnv(null, null, { scripts: true }), ...(this.buildEnv || {}) }, passthrough: this.envPassthrough(), testWorkers: this.workers?.suite /* #272 */, preexisting: this.preexisting, signal: this.abort.signal,
      base: () => this.suiteBase(), lastGreenBase: () => this.suiteLastGreenBase(root), baseCacheDir: path.join(root, 'cache', 'base-tests'),
      confirmedOnBase: this.confirmedOnBase(root),
      files, selection: { mode: 'affected', files, reasons, why }, testsPaths: this.wf?.tests_paths,
      log: (level, message) => this.emitEvent('log', { level, message }),
      // #390: what the tests leave running in the run's own worktree is stopped (never in a folder it does not own)
      sweep: !!this.worktree?.dir,
      // #232: the install scripts the run's dependencies were installed without
      blockedScripts: blockedScriptsOf(this),
    }).catch((e) => ({ status: 'blocked', reason: e.message, failures: [], preexisting: [] }));
    if (output.log) this.emitEvent('file.saved', { step_id: stepId || null, path: path.join(this.runDir, output.log) });
    this.suiteRuns.requests = (this.suiteRuns.requests || 0) + 1;
    if (suiteDidNotRun(output.status)) return `The orchestrator could not run the tests: ${output.reason}`;
    const lines = [
      `The orchestrator ran ${files.length} test file(s) for you (\`${output.command}\`): ${output.status === 'pass' ? 'they passed' : 'they failed'}.`,
      `Passed: ${output.passed ?? '?'}, failed: ${output.failed ?? '?'}${output.timed_out ? ' (timed out)' : ''}. Log: ${path.join(this.runDir, output.log)} (read only the lines you need).`,
    ];
    if (missing.length) lines.push(`Not found, not run: ${missing.join(', ')}.`);
    if (output.failures.length) lines.push('Failures:', ...output.failures.map((f) => `- ${f.test}${f.file ? ` (${f.file})` : ''}${f.error ? `\n  ${String(f.error).split('\n').slice(0, 3).join('\n  ')}` : ''}`));
    if (output.preexisting?.length) lines.push('Also failing on the base (not yours, leave them):', ...output.preexisting.map((f) => `- ${f.test}${f.file ? ` (${f.file})` : ''}`));
    lines.push(...environmentLines(output));
    return lines.join('\n');
  },

  // The follow-up turn with a test request's summary. As in retryPrompt, a handoff or ephemeral
  // agent answers in a fresh session, so the task and its previous answer go along.
  testResultsPrompt(agentName, prompt, previous, summary) {
    const next = `${summary}\n\nGo on with your task from here. Answer in full, in the format you were asked for (another run-tests block only if you need another run).`;
    return this.followUpPrompt(agentName, prompt, previous, next);
  },

  // A turn refused because it changed test files (followUpPrompt, run/outputs.js).
  testsRefusedPrompt(agentName, prompt, previous, files, head) {
    const fix = 'The orchestrator refused your last turn: it changed test files, and you never create, edit or delete tests'
      + ' (only the test writer does):\n' + files.map((f) => `- ${f}`).join('\n') + '\n'
      + `Put them back as they were before your turn (\`git checkout ${head} -- <file>\` for a changed or deleted file, \`git rm\` for a new one)`
      + ' and commit, keeping your production changes. Describe what should be tested in your answer instead (in `test_notes` when the answer has it).'
      + ' Then answer again in full, in the format you were asked for.';
    return this.followUpPrompt(agentName, prompt, previous, fix);
  },

  // #495: a turn refused under `edits_tests: paths` (the Refactor workflow's `move` kind): it changed test
  // files beyond their paths. Same shape as testsRefusedPrompt; says what a move allows.
  testsPathsRefusedPrompt(agentName, prompt, previous, files, head) {
    const fix = 'The orchestrator refused your last turn: it changed test files beyond their paths, and in a move'
      + ' refactor (edits_tests: paths) a test may only move:\n' + files.map((f) => `- ${f}`).join('\n') + '\n'
      + 'A move allows two things in tests: moving or renaming a test file (content unchanged apart from its'
      + ' require/import lines) to a path the suite runs (tests_paths), and changing only the module path of a'
      + ' `require(...)` or `import ... from` line. Nothing else: no changed assertion, no new or deleted test,'
      + ' no `.skip`, no changed imported names (a renamed export is a contract change).\n'
      + `Put the rest back as it was before your turn (\`git checkout ${head} -- <file>\` for a changed or deleted file, \`git rm\` for a new one)`
      + ' and commit, keeping your production changes and the moves. Describe what should change in the tests in your answer'
      + ' instead (in `test_notes` when the answer has it). Then answer again in full, in the format you were asked for.';
    return this.followUpPrompt(agentName, prompt, previous, fix);
  },

  // A turn refused because it changed protected files (#220, protect_files: e.g. the acceptance
  // tests written before the code). Same shape as testsRefusedPrompt.
  protectedRefusedPrompt(agentName, prompt, previous, files, head) {
    const fix = 'The orchestrator refused your last turn: it changed files you may not change (written before your'
      + ' turn, e.g. the acceptance tests your code must pass):\n' + files.map((f) => `- ${f}`).join('\n') + '\n'
      + `Put them back as they were before your turn (\`git checkout ${head} -- <file>\` for a changed or deleted file)`
      + ' and commit, keeping your other changes; make the code pass them instead. If one contradicts the task,'
      + ' say why in your answer (the reviewer decides).'
      // #380: after a rebase, the file must combine both sides: checking out the old head would drop the base's side
      + ' If you rebased or merged and resolved a conflict in one of them, keep only lines of the two sides'
      + ' (the branch\'s and the base\'s versions, dropping none either side added) instead, or answer the'
      + ' conflict as one that needs new test lines when the step lets you hand it over.'
      + ' Then answer again in full, in the format you were asked for.';
    return this.followUpPrompt(agentName, prompt, previous, fix);
  },

  // #283: a turn refused because it changed production code (edits_code: false, the test writer of
  // workflows/test.yaml). Same shape as testsRefusedPrompt.
  productionRefusedPrompt(agentName, prompt, previous, files, head) {
    const fix = 'The orchestrator refused your last turn: it changed production code, and this step writes tests only'
      + ' (files outside the test paths):\n' + files.map((f) => `- ${f}`).join('\n') + '\n'
      + `Put them back as they were before your turn (\`git checkout ${head} -- <file>\` for a changed or deleted file, \`git rm\` for a new one)`
      + ' and commit, keeping your test changes. A test that fails because of a real bug is not fixed here:'
      + ' drop it or leave it out, and describe the bug in your answer (the step files a `fix` issue for it).'
      + ' Then answer again in full, in the format you were asked for.';
    return this.followUpPrompt(agentName, prompt, previous, fix);
  },
};

module.exports = {
  methods,
};
