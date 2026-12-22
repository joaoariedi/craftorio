// @ts-check
// What a suite round tested and what the next round narrows from (from run/machine-steps.js, #250's
// 800-line cap): `testedTree` (the commit a round tests and whether the worktree was clean, #364,
// one `git status` #737), `lastWholeRound` (the last round that ran the whole suite to the end, #364)
// and `redRoundOf` (a red round's failed files for the next affected round, #234); the round log's name
// (`roundLogName`, #223 / #276's environment reruns); the `runs: n` stability check's runs and
// their combined output (`stabilityRuns`, `stabilityOutput`, #283).

'use strict';

const { suiteDidNotRun } = require('@craftorio/shared/suite-result');
const { git } = require('../git-exec');

// The name of a suite step's round log (logs/<name>.log): suite-<visit> for the `suite` step, else
// <step>-<visit> (an e2e step, #223); an environment rerun adds -env, -env-2… (#276)
function envSuffix(reruns) {
  return reruns ? `-env${reruns > 1 ? `-${reruns}` : ''}` : '';
}

function roundLogName(stepId, visit, reruns) {
  const env = envSuffix(reruns);
  return stepId === 'suite' && !env ? `suite-${visit}` : `${stepId}-${visit}${env}`;
}

// #364: the commit a suite round tests and whether the worktree was clean when it started (no
// uncommitted or untracked change), or { commit: null, clean: false } without a git checkout.
// #737: both from one `git status` (HEAD's commit is its `# branch.oid` line, "(initial)" without one).
// #657: awaited, a `git status` reads the whole worktree (seconds in a large one, with the disk busy).
/** @param {string | null | undefined} dir @returns {Promise<{ commit: string | null, clean: boolean }>} */
async function testedTree(dir) {
  if (!dir) return { commit: null, clean: false };
  try {
    const out = await git(['status', '--porcelain=v2', '--branch'], dir, { timeout: 30000 });
    const lines = out.split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean);
    const commit = lines.map((l) => /^# branch\.oid ([0-9a-f]{40,64})$/.exec(l)?.[1]).find(Boolean) || null;
    return { commit, clean: !!commit && lines.every((l) => l.startsWith('#')) };
  } catch {
    return { commit: null, clean: false };
  }
}

// #364: a step's last round that ran the whole suite to the end (not focused, not blocked, not timed
// out, every failure in a known file), so its result stands for the files a focused rerun leaves out
function lastWholeRound(outputs) {
  return (outputs || []).findLast((o) => o && o.scope !== 'files' && (o.status === 'pass' || o.status === 'fail') && !o.timed_out && (o.failures || []).every((f) => f.file)) || null;
}

// #234: a red round with a file list ({ round, commit, failed }) the next affected round narrows from;
// null for a green round, a round without a commit, or one whose failures are not all in known files
// (a runner crash, a timeout)
function redRoundOf(output, round, tested) {
  const failures = output?.failures || [];
  if (output?.status !== 'fail' || output.timed_out || !tested?.commit || !failures.length || !failures.every((f) => f.file)) return null;
  return { round, commit: tested.commit, failed: [...new Set(failures.map((f) => f.file))] };
}

// #283 `runs: n` (the stability check, from run/machine-steps.js listedFilesRound): the listed files
// run n times, alone, without a base check (logs <step>-<visit>-run<i>), until a stop. Simulation: run
// i of execution e takes entry (e-1)*n+i of mockSequences.suite.<step> (the last one past its end),
// else the round's own mock.
/** @param {(opts: any) => Promise<any>} once @param {{ files: string[], selection: any, logName: string, runs: number, seq?: any, execution: number, mockResult: any, signal?: AbortSignal }} opts */
async function stabilityRuns(once, { files, selection, logName, runs, seq, execution, mockResult, signal }) {
  const results = [];
  for (let i = 1; i <= runs; i++) {
    const mock = Array.isArray(seq) && seq.length ? seq[Math.min((execution - 1) * runs + i, seq.length) - 1] : mockResult;
    results.push(await once({ files, selection, logName: `${logName}-run${i}`, mockResult: mock, base: null }));
    if (signal?.aborted) break;
  }
  return stabilityOutput(results, files, runs);
}

// #283: the stability check's output from its runs of the listed files: a pass only when every run
// passed; `runs` the runs made; `flaky` the files that failed in one run and passed in another (a
// failed run that names none of the listed files fails them all: the runner cannot tell which).
// A file runSuite reran alone after it failed (#146, the run's own `flaky`) failed in that run, even
// when the run says pass. A run that could not run (blocked, not_run) tells nothing about a file: it
// neither fails nor passes one, and only stops the check when no run failed.
// The last failed run's output carries the failures (else the last run's).
/** @param {any[]} results @param {string[]} files @param {number} runs */
function stabilityOutput(results, files, runs) {
  const stopped = (r) => suiteDidNotRun(r.status);
  const failedIn = results.map((r) => {
    if (stopped(r)) return new Set();
    const alone = (r.flaky || []).map((f) => f.file).filter((f) => files.includes(f));
    if (r.status === 'pass') return new Set(alone.length || !r.flaky?.length ? alone : files);
    const named = [...(r.failures || []).map((f) => f.file), ...alone].filter((f) => files.includes(f));
    return new Set(named.length ? named : files);
  });
  const passedIn = results.map((r, i) => (stopped(r) ? new Set() : new Set(files.filter((f) => !failedIn[i].has(f)))));
  const flaky = files.filter((f) => failedIn.some((s) => s.has(f)) && passedIn.some((s) => s.has(f)));
  const failed = results.filter((r, i) => r.status === 'fail' || failedIn[i].size);
  const bad = results.filter((r, i) => r.status !== 'pass' || failedIn[i].size);
  const base = failed[failed.length - 1] || bad[bad.length - 1] || results[results.length - 1];
  // a run that failed wins; else the last run that could not run says why (blocked, not_run)
  const status = !bad.length ? 'pass' : failed.length || flaky.length ? 'fail' : base.status;
  const summary = `${results.length - bad.length} of ${results.length} run(s) passed`
    + (results.length < runs ? ` (stopped before run ${results.length + 1} of ${runs})` : '')
    + (flaky.length ? `; flaky (passed in one run, failed in another): ${flaky.join(', ')}. Fix or drop them.` : '.')
    + (results.some((r, i) => r.status === 'pass' && failedIn[i].size) ? ' A file that failed and then passed alone (rerun) counts as failed in that run.' : '');
  return {
    ...base,
    status,
    runs: results.length,
    flaky,
    run_results: results.map((r, i) => ({ run: i + 1, status: r.status === 'pass' && failedIn[i].size ? 'fail' : r.status, log: r.log || null, failed: r.failed ?? null })),
    message: `Stability check: ${summary}${bad.length ? ` ${base.message || ''}`.trimEnd() : ''}`,
  };
}

module.exports = {
  envSuffix,
  lastWholeRound,
  redRoundOf,
  roundLogName,
  stabilityOutput,
  stabilityRuns,
  testedTree,
};
