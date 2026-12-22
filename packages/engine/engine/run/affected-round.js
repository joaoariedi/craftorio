// @ts-check
// The selection of a `scope: affected` suite round (#250 area module, split from machine-steps.js, whose
// affectedRound uses both): `affectedRoundSelection` (the affected files since the run's whole suite, plus the
// slow files the changes reach, #736) and `cratesFirstRound` (#200, cargo-affected.js: a Cargo workspace's
// whole-suite round runs the crates the change reaches first).
// #614: `changedTestsRound`, the round of a run whose tests are left to its pull request (docs/agents/engine/tests-on-ci.md).
// #521: the selection is the run's gate; a selection that reaches most of the suite or none of the changed
// code (mostOfSuite), or cannot be computed, runs the whole suite instead.
// #578: `selectedRound`, a listed selection's round: with no file to run it is a pass only when there was nothing to
// test (documents and images only, or an earlier round of the run that ran the tests still stands), else `not_run`.
// #578: `greenCheckOutput`, the result of a listed round's `expect: green` check (moved from machine-steps.js, #250 size cap).

'use strict';

const fs = require('fs');
const path = require('path');
const { isTest, selectionLines } = require('../affected-tests');
const { isBuildFile } = require('../e2e-wide');
const { render } = require('./templates');

// #521: a selection listing more than this share of the project's test files runs the whole suite
// (one command, no list to pass, the same tests); below it, the selection is the run's gate
const MOST_OF_SUITE = 0.5;

// #521: changed files no test can cover (prose, images): an empty selection for these only is a real "nothing to run"
const NOT_CODE = /(^|\/)(docs?)\/|\.(md|mdx|txt|rst|png|jpe?g|gif|svg|webp|ico)$/i;
// #578: a requirements.txt or a CMakeLists.txt is no prose
const notCode = (/** @type {string} */ f) => NOT_CODE.test(f) && !isBuildFile(f);

// #521: the reasons machine-actions.js affectedTests gives the files it adds to every selection
const NOT_REACHED = /^(repository-wide guard|failed in an earlier round$)/;

/** #521: a listed selection that reaches most of the suite (`total`, affected-tests.js), or none of the changed code, becomes the whole suite @param {any} selection */
function mostOfSuite(selection) {
  if (!selection || selection.mode === 'all') return selection;
  // nothing selected while code changed: the import graph missed it (a file read only by a .vue, another language), not a gate;
  // a changed test file left out of the selection was deleted (#234): nothing to run for it
  const code = (selection.changed || []).filter((f) => !notCode(f) && !isTest(f));
  // the guards and an earlier round's failures (machine-actions.js affectedTests) run in every selection: they do not reach the change
  const reached = selection.files.filter((f) => !NOT_REACHED.test(selection.reasons?.[f] || ''));
  if (!reached.length && !(selection.slow || []).length && code.length) {
    return { ...selection, mode: 'all', files: [], slow: [], why: `no test file reaches the ${code.length} changed code file(s) (${code.slice(0, 3).join(', ')}${code.length > 3 ? ', …' : ''}): the whole suite` };
  }
  const total = Number(selection.total) || 0;
  if (!total) return selection;
  const count = selection.files.length;
  if (count / total <= MOST_OF_SUITE) return selection;
  return { ...selection, mode: 'all', files: [], slow: [], why: `${count} of the ${total} test files are selected (most of the suite): the whole suite` };
}

// a green round with no test file to run: nothing here needed one, and the message says why
const noFileRound = (round, selection, message) => ({ kind: 'suite', status: 'pass', round, scope: 'files', command: null, log: null, exit_code: 0, duration_ms: 0, timed_out: false, failures: [], preexisting: [], passed: 0, failed: 0, selection, message });

const methods = {
  // #578: the selected files' round. whole, red: the earlier rounds it narrows from (affectedRound), or null
  async selectedRound(st, once, selection, whole, red) {
    if (!selection.files.length) {
      const changed = selection.changed || [];
      if (changed.length && changed.every(notCode)) return noFileRound(st.visits, selection, `No test to run: only documents or images changed (${selection.why}).`);
      // no code changed since the round the selection counts from (mostOfSuite) and none of its failed files is left:
      // what passed there stands for the run
      const from = red || whole;
      const ran = from && st.outputs?.find((o) => o.round === from.round && ['pass', 'fail'].includes(o.status));
      const gone = (f) => f.file && !fs.existsSync(path.resolve(this.ctx.worktree_dir, f.file));
      if (ran && (ran.failures || []).every(gone)) return noFileRound(st.visits, selection, `No test to run: no code changed since round ${from.round}, whose other tests passed (${selection.why}).`);
    }
    return once({ files: selection.files, selection, wholeTests: whole?.tests || 0 });
  },

  // #614 `scope: changed` (tests on the project's CI): the test files the run wrote or changed plus the guards
  // (machine.changedTests), never the whole suite; none to run is a pass that says the CI runs the suite.
  async changedTestsRound(step, st, once) {
    const selection = await this.changedTestsSelection();
    this.emitEvent('log', { level: 'info', kind: 'suite', step_id: step.id, message: `${step.id}: ${selectionLines(selection).slice(0, 6).join('\n')}` });
    if (selection.files.length) return once({ files: selection.files, selection });
    return noFileRound(st.visits, selection, `No test file to run here (${selection.why}).`);
  },

  // the test files the run wrote or changed plus the guards (machine.changedTests), `scope: changed`'s selection
  async changedTestsSelection() {
    const base = this.worktree?.base || render(this.wf.orchestrator?.worktree?.base || '', this.ctx).trim();
    try { return await this.machine.changedTests({ root: this.ctx.worktree_dir, base, remote: this.worktree?.remote !== false }); } catch (e) { return { mode: 'changed', files: [], reasons: {}, changed: [], why: `the changed files could not be listed (${String(e.message).split('\n')[0]})` }; }
  },

  // #787 `full_fallback: false` (fix.yaml's hotfix_tests): a whole-suite selection never widens; the test files the
  // run wrote or changed (its regression test) run instead, and with none the round is `not_run`, saying why
  async noWideningRound(step, st, once, selection) {
    const why = `${String(selection.why || '').replace(/: the whole suite$/, '')}; this step never widens to the whole suite (full_fallback: false), the whole suite runs after the merge`;
    const changed = await this.changedTestsSelection();
    if (changed.files?.length) {
      const narrowed = { ...changed, why: `${why}: the ${changed.files.length} test file(s) the change wrote or changed run instead` };
      this.emitEvent('log', { level: 'info', kind: 'suite', step_id: step.id, message: `${step.id}: ${narrowed.why}` });
      return once({ files: changed.files, selection: narrowed });
    }
    const message = `No test file run: ${why}; the change wrote or changed no test file.`;
    return { ...noFileRound(st.visits, selection, message), status: 'not_run', no_test_ran: true, reason: message };
  },

  // affectedRound's selection: the affected files (since the run's whole suite, when one ran) plus the
  // slow files the changes reach (#736); a failed listing falls back to the whole suite
  // #234 `red` ({ round, commit, failed }, newer than `whole`): the latest red round with a file list;
  // the changes count from its commit and only its failed files run again with them.
  // #175 `scope`: 'module' selects by module; its selection (mode 'module') is a file list as an affected one.
  /** @param {any} whole @param {{ round: number, commit: string, failed: string[] } | null} [red] @param {string} [scope] */
  async affectedRoundSelection(whole, red = null, scope = 'affected') {
    const from = red || whole;
    let selection;
    try { selection = await this.affectedSelection({ ...(red ? { since: red.commit, failed: red.failed } : whole ? { since: whole.commit } : {}), scope }); } catch (e) { selection = { mode: 'all', files: [], reasons: {}, changed: [], slow: [], why: `the affected tests could not be listed (${e.message}): the whole suite` }; }
    selection = mostOfSuite(selection);
    const listed = selection.mode !== 'all';
    const slow = listed ? (selection.slow || []).filter((f) => !selection.files.includes(f)) : [];
    const why = slow.length ? `${selection.why.replace(/; \d+ slow file\(s\) reach it too/, '')}; ${slow.length} slow file(s) run with them` : selection.why;
    const since = red ? `round ${red.round}'s red run (${red.commit.slice(0, 7)})` : whole ? `round ${whole.round}'s whole suite (${whole.commit.slice(0, 7)})` : '';
    const reasons = { ...selection.reasons, ...Object.fromEntries(slow.map((f) => [f, 'slow, reaches the change'])) };
    // #234: the files that failed in that round, named as such (and why they are affected too, when they are)
    const again = red && listed ? red.failed.filter((f) => reasons[f]) : [];
    for (const f of again) reasons[f] = reasons[f] === 'failed in an earlier round' ? `failed in round ${red?.round}` : `failed in round ${red?.round}; ${reasons[f]}`;
    // named in the reason itself: the log shows only the first file lines, alphabetical
    const named = again.length ? ` (${again.slice(0, 5).join(', ')}${again.length > 5 ? ', …' : ''})` : '';
    const redWhy = red ? `; ${again.length} file(s) that failed in round ${red.round} run again${named}, plus the files the commits since then reach` : '';
    return {
      ...selection,
      files: [...selection.files, ...slow],
      reasons,
      why: !from ? why : listed ? `since ${since}: ${why}${redWhy}` : `${selection.why} again, after ${since}`,
    };
  },

  // #200 (cargo-affected.js): a Cargo workspace's whole-suite selection (no JS test file to select) runs
  // `cargo test -p …` for the crates the change touches and their dependents first; red there, that output
  // (with `crates`, no `affected`) is the round's result (fail fast); green, the whole workspace runs, as
  // before, and its output carries the crates' run in `affected`. null: nothing to narrow (not a Cargo
  // project, Cargo.lock or the root Cargo.toml changed, no crate touched, a simulation).
  async cratesFirstRound(step, st, once, selection) {
    const command = step.command ? render(String(step.command), this.ctx).trim() : '';
    let narrowed = null;
    try { narrowed = await this.machine.affectedCrates?.({ root: this.ctx.worktree_dir, base: this.worktree?.base, command, env: this.buildEnv, remote: this.worktree?.remote !== false }); } catch { narrowed = null; }
    if (!narrowed) return null;
    const names = narrowed.crates.join(', ');
    const why = `${narrowed.crates.length} crate(s) the change reaches (${names}) first, then the whole workspace`;
    this.emitEvent('log', { level: 'info', kind: 'suite', step_id: step.id, message: `${step.id}: ${why}` });
    const first = await once({ command: narrowed.command, selection: { ...selection, why }, logName: `suite-${st.visits}-crates` });
    if (first.status !== 'pass') return { ...first, crates: narrowed.crates };
    if (first.log) this.emitEvent('file.saved', { step_id: step.id, path: path.join(this.runDir, first.log) });
    const output = await once({ selection: { ...selection, why: `the ${narrowed.crates.length} affected crate(s) passed (${names}); the whole workspace runs before the merge` }, logName: `suite-${st.visits}-full` });
    output.affected = { command: first.command, log: first.log, passed: first.passed, failed: first.failed, duration_ms: first.duration_ms, crates: narrowed.crates };
    return output;
  },

  // A green check (machine-steps.js listedFilesRound) whose listed files are not all on disk proves nothing (#355):
  // never a pass (the disk is read even when simulated). #578: nor do listed files that hold no test the command
  // runs (`no_test_ran`): both are the test writer's to fix
  greenCheckOutput(output, cwd, given, files, missing) {
    if (output.status !== 'pass' && !output.no_test_ran) return output;
    const absent = cwd && fs.existsSync(cwd) ? given.filter((f) => !fs.existsSync(path.join(cwd, f))) : missing;
    if (!absent.length && files.length && !output.no_test_ran) return output;
    const noneRan = !absent.length && files.length > 0;
    const why = absent.length ? `the listed test file(s) are not in the worktree: ${absent.join(', ')}` : noneRan ? output.reason : 'no test file to check';
    const todo = noneRan ? `Write tests this command runs in ${files.join(', ')}, and commit them.` : 'Write and commit them, then list them in tests_added.';
    return { ...output, status: 'fail', reason: why, message: `Green check: ${why}. ${todo}` };
  },
};

module.exports = {
  methods,
  MOST_OF_SUITE,
  mostOfSuite,
  noFileRound,
};
