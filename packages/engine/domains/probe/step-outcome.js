// @ts-check
// #610 How one step of the probe ended, read from its last output (pure): the report (report.js) tells a project
// that could not run apart from a broken one.
// - stepOutcome(type, output) → { status, why, tool?, broken? } where status is
//   pass | fail (it ran and found something: `broken`, the tests that ran and failed, by name) |
//   could_not_run (a suite that ended without running a test: a missing module, a build error; a check stopped by
//   its environment) | missing_tool (a program missing on this computer, `tool`) | none (nothing to run: no tests);
//   `why` is the one line of the log that says why ('' when none does).
// - testsRan(outcome, output): the suite really ran, with a test passing (a green suite whose counts are unknown
//   counts; a red one without counts counts when it names its failures): only then can a break be noticed.
// - programOf(command): the first program a command line runs (`cd x && go test` → go).
// - installHint(tool): where a missing tool comes from (its official download page), or null.

'use strict';

const path = require('path');

// the failures the engine or the runner make up when no test can be named (engine/suite-text.js SYNTHETIC_FAILURE,
// repeated here: the probe requires nothing of the suite's module, scripts/module-cycle-edges.json)
const SYNTHETIC = /^\((unrecognized failure|the whole suite|the test runner|full flow in mock mode)\)$/;

// a test file that could not load or a project that could not build: no test of it ran
const LOAD_ERROR = /Cannot find (?:module|package)|MODULE_NOT_FOUND|ModuleNotFoundError|No module named|ImportError while importing|could not compile|error\[E\d{4}\]|no required module provides package|cannot find package|Failed to (?:load url|resolve import)|build failed|BUILD FAILURE|compilation failed/i;
// a runner that found no test to run
const NO_TESTS = /No test files? found|no tests? (?:ran|found|to run)|collected 0 items|no test specified/i;
// the shell's own line for a program that does not exist (sh, bash, zsh, cmd): shared/failure-kind.cjs's (#1139)
const { environmentSignal, NOT_FOUND } = require('@craftorio/shared/failure-kind.cjs');
// lines that never say why: a stack trace's, a runner's banner
const NOISE = /^\s*(?:at |Require stack|- \/|- [A-Za-z]:\\|\^+\s*$|code: |requireStack|throw |Node\.js v|[{}[\]]+,?\s*$|>\s|npm (?:ERR!|error) (?:A complete log|Lifecycle|code|path|command|errno|signal)|node:internal)/;
const TELLING = /error|cannot|can't|could not|not found|missing|no module|failed|denied|refused|unable/i;
const LINE_MAX = 200;

const { installHint } = require('@craftorio/shared/project-toolchains.cjs');

/** @param {string} command */
function programOf(command) {
  const parts = String(command || '').split(/&&|\|\||;/).map((s) => s.trim().replace(/^\(+/, '').trim()).filter(Boolean);
  const first = parts.find((p) => !/^cd\s/.test(p)) || '';
  const word = first.split(/\s+/).find((w) => !/^\w+=/.test(w)) || '';
  return path.basename(word.replace(/\\/g, '/')).replace(/\.(exe|cmd|bat)$/i, '');
}

// the one line of a text that says why (a missing module, a build error first), without the exit code's prefix
function lineOf(text) {
  const lines = String(text || '').replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)
    .map((l) => l.trim().replace(/^exit -?\d+: /, '').trim()).filter((l) => l && !NOISE.test(l));
  const line = lines.find((l) => LOAD_ERROR.test(l)) || lines.find((l) => NO_TESTS.test(l)) || lines.find((l) => TELLING.test(l)) || lines[0] || '';
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
}

// a program missing on this computer, named by the shell's line or by the command (exit 127, "not found")
function missingTool(type, out) {
  const text = [...(out.failures || []).map((f) => f.error), ...(out.findings || []), out.reason, out.cause].filter(Boolean).join('\n');
  const named = NOT_FOUND.exec(text);
  if (named) return named[1] || named[2] || named[3];
  if (out.environment?.reason === 'command_missing') return programOf(out.environment.command) || null;
  const notFound = type === 'suite' && out.status === 'blocked' && /command was not found|could not start/.test(String(out.reason || ''));
  if (notFound || out.exit_code === 127) return programOf(out.command) || null;
  return null;
}

/** @typedef {{ status: string, why: string, tool?: string, broken?: string[], failure_kind?: string }} Outcome */

// #1139: a failure's kind (failure-kind.js's words): the machine (a missing tool or module, a check stopped by its
// environment), the project's code as it is (it ran and found something), or unknown (a timeout, a suite that could
// not start for no named reason, an agent's step)
/** @param {Outcome} o @param {string} type @param {any} out @returns {Outcome} */
function withKind(o, type, out) {
  if (['pass', 'none'].includes(o.status)) return o;
  if (o.status === 'missing_tool') return { ...o, failure_kind: 'environment' };
  if (type === 'check' && out.failure_kind === 'environment') return { ...o, failure_kind: 'environment' };
  if (o.status === 'fail' && (type === 'check' ? out.exit_code != null : type === 'suite')) return { ...o, failure_kind: 'code' };
  return { ...o, failure_kind: environmentSignal(o.why) ? 'environment' : 'unknown' };
}

// a red or stopped suite: the tests that ran and failed, by name; none ran: could not run, or no tests
/** @param {any} out @returns {Outcome} */
function suiteOutcome(out) {
  if (out.status === 'blocked') return { status: 'could_not_run', why: lineOf(out.reason || out.cause || '') };
  const failures = Array.isArray(out.failures) ? out.failures : [];
  const ran = failures.filter((f) => f?.test && !SYNTHETIC.test(String(f.test)) && !LOAD_ERROR.test(String(f.error || '')));
  const all = failures.map((f) => f?.error).filter(Boolean).join('\n') || out.reason || out.cause || '';
  if (!ran.length && !(out.passed > 0)) return { status: NO_TESTS.test(all) ? 'none' : 'could_not_run', why: lineOf(all) };
  return { status: 'fail', why: ran.length ? '' : lineOf(all), broken: ran.map((f) => String(f.test)) };
}

/**
 * @param {string} type the step's type (check, suite, throwaway_copy, agent)
 * @param {any} out its last output
 * @returns {Outcome | null}
 */
function stepOutcome(type, out) {
  if (!out) return null;
  return withKind(outcomeOf(type, out), type, out);
}

/** @param {string} type @param {any} out @returns {Outcome} */
function outcomeOf(type, out) {
  // a runner told to pass with no tests (`--passWithNoTests`, 0 passed): nothing ran
  if (out.status === 'pass') return { status: type === 'suite' && out.passed === 0 && !out.failed ? 'none' : 'pass', why: '' };
  if (['not_run', 'skipped', 'none'].includes(out.status)) return { status: 'none', why: lineOf(out.reason || '') };
  const tool = missingTool(type, out);
  if (tool) return { status: 'missing_tool', tool, why: '' };
  if (type === 'suite') return suiteOutcome(out);
  if (type === 'check') {
    const why = lineOf(out.cause || (out.findings || []).join('\n') || out.message || '');
    return { status: out.failure_kind === 'environment' ? 'could_not_run' : 'fail', why };
  }
  return { status: 'fail', why: lineOf(out.message || out.summary || '') };
}

/**
 * @param {Outcome | null} outcome the suite's
 * @param {any} out its output
 */
function testsRan(outcome, out) {
  if (!outcome) return false;
  if (outcome.status === 'pass') return true;
  if (outcome.status !== 'fail') return false;
  return out?.passed > 0 || (out?.passed == null && (outcome.broken || []).length > 0);
}

module.exports = {
  installHint,
  programOf,
  stepOutcome,
  testsRan,
};
