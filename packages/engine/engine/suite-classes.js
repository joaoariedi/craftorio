// @ts-check
// In or outside the change (#396, split out of suite-step.js for #684): runSuite's counted failures get
// `class` and `class_reason` (classifyOutput) from the import graph (affected-tests.js classifyFailures),
// from the base check in an E2E round (#619), or from the simulated graph in mock runs (MOCK_OUTSIDE_FILE
// is the one simulated file outside the change); `in_change` / `outside_change` count them and
// `cannot_tell` (#684) the ones counted in only because their class could not be told. classesNote: the
// step message's " (1 in the change, cannot tell for 1)".

'use strict';

const { IN_CHANGE, OUTSIDE_CHANGE } = require('./affected-tests');
const { classifyFailures } = require('./import-graph'); // #657: off the engine's thread

const MOCK_OUTSIDE_FILE = 'test/simulated-outside.test.js';

// The counted failures with their class (#396): in mock runs the simulated import graph (every
// simulated test file reaches the change but MOCK_OUTSIDE_FILE), else classifyFailures from cwd and
// the run's changed files (when they cannot be listed, every failure counts as in the change).
// command (#684): the suite's command, whose `cd <dir> &&` names the folder its failures are named from.
async function classify(failures, { mock, cwd, changedFiles, command = null }) {
  if (mock) {
    return failures.map((f) => (f.class ? f : f.file === MOCK_OUTSIDE_FILE
      ? { ...f, class: OUTSIDE_CHANGE, class_reason: '(simulated) reaches none of the changed files' }
      : { ...f, class: IN_CHANGE, class_reason: '(simulated) imports src/simulated.js' }));
  }
  let changed = null;
  try { changed = typeof changedFiles === 'function' ? changedFiles() : changedFiles; } catch { changed = null; }
  return classifyFailures({ root: cwd, changed: Array.isArray(changed) ? changed : null, failures, command });
}

// #619: an E2E round (step `e2e`, `stable_e2e`…): a scenario drives the app, it imports no production code,
// so the import graph cannot place it; a failure left once the base check took the ones red on the base too
// is the change's own (only those red or hanging on the base stay outside). checkedOnBase: the base check
// ran to its end; skipped or cut, the reason does not say the scenario is green there.
const E2E_STEP = /(^|_)e2e(_|$)/;
function classifyE2e(failures, checkedOnBase) {
  const reason = checkedOnBase ? 'an E2E scenario red on the branch, not on the base' : 'cannot tell: an E2E scenario is not in the import graph';
  return failures.map((f) => (f.class ? f : { ...f, class: IN_CHANGE, class_reason: reason }));
}

// #684: a failure counted in the change only because its class could not be told
const cannotTell = (f) => f.class === IN_CHANGE && /^cannot tell\b/.test(String(f.class_reason || ''));
// The message's classes: " (1 in the change, 2 outside the change, cannot tell for 1)", '' without classes
function classesNote(out) {
  if (out.in_change == null) return '';
  const unknown = out.cannot_tell || 0;
  const known = out.in_change - unknown;
  return ` (${[known ? `${known} ${IN_CHANGE}` : '', out.outside_change ? `${out.outside_change} ${OUTSIDE_CHANGE}` : '', unknown ? `cannot tell for ${unknown}` : ''].filter(Boolean).join(', ')})`;
}

// runSuite's failures with their class and `in_change` / `outside_change` (#396), when the caller
// gives the run's changed files (the engine does).
async function classifyOutput(out, { mock, cwd, changedFiles, stepId = null }) {
  if (!out.failures.length || changedFiles == null) return;
  out.failures = !mock && E2E_STEP.test(String(stepId || ''))
    ? classifyE2e(out.failures, out.base_check?.status === 'done' && !out.base_check.reason)
    : await classify(out.failures, { mock, cwd, changedFiles, command: out.step_command || out.command });
  out.in_change = out.failures.filter((f) => f.class === IN_CHANGE).length;
  out.outside_change = out.failures.length - out.in_change;
  // #684: of those in the change, the ones whose class could not be told (counted in, named apart in the message)
  out.cannot_tell = out.failures.filter(cannotTell).length;
}

module.exports = {
  classesNote,
  classifyOutput,
  MOCK_OUTSIDE_FILE,
};
