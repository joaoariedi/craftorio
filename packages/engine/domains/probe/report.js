// @ts-check
// #598 The probe's report as data (pure): what each step did (worked, time, what to do), what was broken
// before the probe, what was broken on purpose and no test noticed, the commands that work, and the
// comparison with the project's last probe. The probe_report step (probe-steps.js) builds it from the run's
// steps; report-store.js keeps it for the project.
// - buildReport({ steps, broken_before, break, stopped }): a step is { id, kind?, status: pass | fail | none |
//   skipped | not_asked | could_not_run | missing_tool, duration_ms, waited_ms?, tries: [{ command, status }],
//   why?, tool?, message? }; a not_asked row has `asked: false` and nothing to do. #610: each row keeps its
//   `status`; `what_to_do` is in the interface language (packages/shared/i18n, `engine.probe_*`), its own for each
//   kind of step (a check that found nothing suggests a linter, a suite tests), with the one line of the log that
//   says why and never a run's words (a round, its log); a tool missing on this computer says where it comes from
//   (step-outcome.js installHint) and is not the project's fault; `waited_ms` is the time in the machine's queue,
//   apart from `duration_ms`. A break is { file, description, noticed: true | false | null }: null when the tests
//   could not run before it (nobody could notice: never counted as unnoticed). #627: each row keeps `tries`, how many commands it took
//   (a report saved before has none). #1139: a row that did not work and has a `failure_kind` (step-outcome.js:
//   environment | code | unknown) also gives `failure_kind`, `evidence` (one line) and `recovery` (the next step).
// - breakNoticed(before, after): two suite results { status, failed }; noticed only with a new failure;
// - canTryAgain(tries): another command is proposed only while no try passed and fewer than MAX_TRIES were made
//   (workflows/probe.yaml's transitions repeat its limit: at most MAX_TRIES visits of a step);
// - compareReports(previous, current) → { first, newly_failing, fixed } (step ids, sorted; not_asked rows ignored);
// - estimateLimits(previous) → the time and cost said before a probe starts (the last probe's), or unknown.

'use strict';

const I18n = require('@craftorio/shared/i18n');
const { recoveryOf } = require('@craftorio/shared/failure-kind.cjs');
const { installHint } = require('./step-outcome');

const MAX_TRIES = 3;
const BROKEN_SHOWN = 5;

// what to do about a step that did not work, by its status (s: the step as given)
const lastCommand = (s) => (s.tries.at(-1)?.command || I18n.t('engine.probe_default_command'));
const WHAT_TO_DO = {
  fail: (s) => (s.broken?.length
    ? I18n.t('engine.probe_tests_failed', { step: s.label, count: s.broken.length, tests: s.broken.slice(0, BROKEN_SHOWN).join('; ') })
    : I18n.t('engine.probe_failed', { step: s.label, command: lastCommand(s) })),
  could_not_run: (s) => I18n.t(s.kind === 'suite' ? 'engine.probe_tests_could_not_run' : 'engine.probe_could_not_run', { step: s.label, command: lastCommand(s) }),
  missing_tool: (s) => I18n.t('engine.probe_missing_tool', { step: s.label, tool: s.tool, how: installHint(s.tool) || I18n.t('engine.probe_install_hint_other') }),
  none: (s) => I18n.t(s.kind === 'check' ? 'engine.probe_no_checks' : s.kind === 'suite' ? 'engine.probe_no_tests' : 'engine.probe_nothing_to_run', { step: s.label }),
  skipped: (s) => I18n.t('engine.probe_skipped', { step: s.label }),
  // not asked for (no command given or found, a pull request not allowed): nothing to do
  not_asked: () => '',
};

// the step's advice, then the one line that says why
function whatToDo(s) {
  const advice = (WHAT_TO_DO[s.status] || WHAT_TO_DO.fail)(s);
  const why = String(s.why || (s.status === 'fail' && !s.broken?.length ? s.message || '' : '')).split(/\r?\n/)[0].trim();
  return why && s.status !== 'missing_tool' ? `${advice} ${I18n.t('engine.probe_why', { why })}` : advice;
}

// #1139: a failure's kind (environment | code | unknown), its evidence (the one line of the log, the missing tool)
// and its recovery step: an environment failure is the machine's to fix, never a code change; unknown is never
// called environment
const KINDS = ['code', 'environment', 'unknown'];
/** @param {any} s @param {string} what */
function failureOf(s, what) {
  const evidence = s.tool ? I18n.t('engine.failure_evidence_tool', { tool: s.tool }) : String(s.why || '').split(/\r?\n/)[0].trim();
  const recovery = s.failure_kind === 'unknown'
    ? recoveryOf('unknown', null, I18n.t('engine.failure_again_probe'))
    : s.failure_kind === 'environment' && s.tool ? recoveryOf('environment', { reason: 'command_missing', tool: s.tool }, I18n.t('engine.failure_again_probe')) : what;
  return { failure_kind: s.failure_kind, evidence, recovery };
}

/** @param {{ command?: string, status?: string }[]} tries */
const canTryAgain = (tries = []) => !tries.some((t) => t.status === 'pass') && tries.length < MAX_TRIES;

/**
 * Did a test notice the break? Only a failure after it that was not there before counts (a red suite from the
 * start stays red with the same failures: nobody noticed).
 * @param {{ status?: string, failed?: string[] } | null | undefined} before
 * @param {{ status?: string, failed?: string[] } | null | undefined} after
 */
function breakNoticed(before, after) {
  if (!after || after.status !== 'fail') return false;
  if (!before || before.status === 'pass') return true;
  const was = new Set(before.failed || []);
  return (after.failed || []).some((t) => !was.has(t));
}

/**
 * @param {{ steps?: any[], broken_before?: string[], break?: { file?: string, description?: string, noticed?: boolean | null } | null, stopped?: boolean }} input
 */
function buildReport({ steps = [], broken_before = [], break: broken = null, stopped = false } = {}) {
  const commands = {};
  const rows = steps.map((s) => {
    const tries = Array.isArray(s.tries) ? s.tries : [];
    const worked = s.status === 'pass';
    const good = tries.find((t) => t.status === 'pass');
    if (good?.command) commands[s.id] = good.command;
    const what = worked ? '' : whatToDo({ ...s, tries, label: s.label || s.id });
    const waited = Number(s.waited_ms) || 0;
    return {
      id: s.id,
      status: s.status,
      worked,
      ...(s.status === 'not_asked' ? { asked: false } : {}),
      tries: tries.length,
      duration_ms: Number(s.duration_ms) || 0,
      ...(waited > 0 ? { waited_ms: waited } : {}),
      ...(s.tool ? { tool: s.tool } : {}),
      what_to_do: what,
      ...(!worked && KINDS.includes(s.failure_kind) ? failureOf(s, what) : {}),
    };
  });
  const unnoticed = broken?.file && broken.noticed === false ? [{ file: broken.file, description: broken.description || '' }] : [];
  const noticed = broken?.noticed == null ? null : broken.noticed !== false;
  return {
    steps: rows,
    broken_before: [...broken_before],
    ...(broken?.file ? { break: { file: broken.file, description: broken.description || '', noticed } } : {}),
    unnoticed,
    commands,
    complete: !stopped,
  };
}

/** @param {any} previous @param {any} current */
function compareReports(previous, current) {
  if (!previous || !Array.isArray(previous.steps)) return { first: true, newly_failing: [], fixed: [] };
  // a step not asked for (on either side) is neither broken nor fixed
  const worked = (r) => new Map((r?.steps || []).filter((s) => s.asked !== false).map((s) => [s.id, !!s.worked]));
  const before = worked(previous);
  const now = worked(current);
  const newly_failing = [...now].filter(([id, ok]) => !ok && before.get(id) === true).map(([id]) => id).sort();
  const fixed = [...now].filter(([id, ok]) => ok && before.get(id) === false).map(([id]) => id).sort();
  return { first: false, newly_failing, fixed };
}

/** @param {any} previous */
function estimateLimits(previous) {
  if (!previous || previous.duration_ms == null) return { known: false };
  return { known: true, duration_ms: Number(previous.duration_ms) || 0, cost_usd: Number(previous.cost_usd) || 0 };
}

module.exports = {
  breakNoticed,
  buildReport,
  canTryAgain,
  compareReports,
  estimateLimits,
  MAX_TRIES,
};
