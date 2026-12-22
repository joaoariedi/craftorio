// @ts-check
// #598 The probe's machine steps (workflows/probe.yaml; any workflow may use them), mixed into the run through
// its step registry (domains/run/run-steps.js, #177), as refactor_proposals' are:
// - throwaway_copy: a copy of the input repo_path under <workspace>/probe-copies/<run id>
//   (engine/run/throwaway-copy.js, through the run's makeRunThrowawayCopy: this module requires nothing of the
//   run, scripts/module-cycle-edges.json); the run's later checks and suites work in it (ctx.worktree_dir). Its output
//   says where the tests point (test-target-guard.js: the guard gate reads test_targets.safe) and the limits
//   said before (the project's last probe's time and cost, report.js estimateLimits); #610 and the install and
//   build commands the copy's files say (the run's runThrowawayCopyCommands, engine/run/project-commands.js:
//   `install_command`, `build_command`), which probe.yaml runs when none was given;
// (break_on_purpose, the third step the probe adds, has no domain need: its method is the run's own,
// engine/run/break-on-purpose.js.)
// - probe_report: the report as data (report.js) from the run's steps: the copy, each check, suite (those before
//   the break) and agent step whose output has a status, with its tries (one per visit: the command and how it
//   ended, so the command that worked is the one recorded) and its time (the run's progress); a step that did not
//   run is skipped (the copy failed, the guard stopped it) or not asked for; the tests that failed before the
//   break; whether a suite after the break noticed it (a failure that was not there before). #610: how each step
//   ended is step-outcome.js's (a suite that ran no test could not run, a missing tool is said as such): already
//   broken holds only the tests that ran and failed; the break counts only after a suite that really ran (else
//   noticed: null, "could not check"); a suite's wait for the machine's slot (`slot_waited_ms`) is its row's
//   `waited_ms`, out of its time; the summary is in the interface language. Compared with the last probe, kept for the project (report-store.js) and
//   the copy thrown away. A run that ends before it (stopped, the app closed) loses its copy at the run's end
//   (engine/run/checkout.js finishWorktree) or at the service's next cleanup pass.
// The project: the run's projectId, the input project_id, else the repository folder's name.

'use strict';

const fs = require('fs');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const {
  breakNoticed,
  buildReport,
  compareReports,
  estimateLimits,
} = require('./report');
const { lastReport, saveReport } = require('./report-store');
const { stepOutcome, testsRan } = require('./step-outcome');
const { checkTestTargets } = require('./test-target-guard');

// the copy's own environment files the tests read, and the variables of the app's environment the guard looks at
const ENV_FILES = ['.env', '.env.test', '.env.testing'];
const GUARDED_ENV = /^(APP_ENV|ENV|NODE_ENV|RAILS_ENV)$|^(DATABASE|MONGO|REDIS|PG|MYSQL|POSTGRES)/i;
const REPORTED_TYPES = ['check', 'suite', 'throwaway_copy'];

/** KEY=VALUE lines of the copy's environment files (later files win) */
function copyEnv(dir) {
  const env = {};
  for (const name of ENV_FILES) {
    let text;
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*)$/.exec(line);
      if (m) env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return env;
}

const minutes = (ms) => `${Math.max(1, Math.round(ms / 60e3))} min`;

const methods = {
  // where the probe works: { repo, wsRoot, projectId }
  // (the run's place, engine/workflow.js runPlace; with no project, the folder's name)
  probePlace() {
    const { folder, wsRoot, projectId } = this.runPlace();
    const repo = folder || '';
    return { repo, wsRoot, projectId: projectId || (repo ? path.basename(path.resolve(repo)) : 'project') };
  },

  async runThrowawayCopyStep(step) {
    const { repo, wsRoot, projectId } = this.probePlace();
    const log = (level, message) => this.emitEvent('log', { level, kind: 'throwaway_copy', step_id: step.id, message: `${step.id}: ${message}` });
    const limits = estimateLimits(lastReport(wsRoot, projectId));
    log('info', limits.known ? `the last probe of ${projectId} took ${minutes(limits.duration_ms)} and cost $${(limits.cost_usd || 0).toFixed(2)}; a long suite is told, never cut by a clock.` : `the first probe of ${projectId}: its time and cost are not known yet.`);
    const root = path.join(wsRoot, 'probe-copies');
    let dir;
    try {
      if (this.machine?.simulated && !fs.existsSync(path.join(repo, '.git'))) {
        dir = path.join(root, this.runId || 'simulated');
        fs.mkdirSync(dir, { recursive: true });
      } else {
        dir = await this.makeRunThrowawayCopy(repo, root);
      }
    } catch (e) {
      log('warn', `no copy of ${repo || 'the repository (no repo_path)'}: ${e.message}`);
      return { status: 'fail', message: e.message, limits, test_targets: { safe: true, reasons: [] } };
    }
    this.throwawayCopy = dir;
    this.ctx.worktree_dir = dir;
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => GUARDED_ENV.test(k)));
    const test_targets = checkTestTargets({ env: { ...env, ...copyEnv(dir) } });
    log(test_targets.safe ? 'info' : 'warn', `copy of ${repo} in ${dir}${test_targets.safe ? '' : `; the tests point to: ${test_targets.reasons.join(' ')}`}`);
    // #610: the install and build commands the copy's files say, for the steps given none (probe.yaml); a simulated
    // run looks for none (a check step runs its command even then: no install from the network in a simulation)
    const found = this.machine?.simulated ? {} : this.runThrowawayCopyCommands(dir);
    if (found.install_command || found.build_command) log('info', `found in the project's files: ${[found.install_command && `install \`${found.install_command}\``, found.build_command && `build \`${found.build_command}\``].filter(Boolean).join(', ')}`);
    return { status: 'pass', dir, limits, test_targets, ...found };
  },

  // the steps the report shows, in the workflow's order, and the suites that ran after the break
  probeSteps() {
    const brk = this.wf.steps.findIndex((s) => s.type === 'break_on_purpose');
    const after = (i) => brk >= 0 && i > brk;
    const shown = this.wf.steps.filter((s, i) => (REPORTED_TYPES.includes(s.type) && !(s.type === 'suite' && after(i)))
      || ((!s.type || s.type === 'agent') && s.output_schema?.properties?.status));
    const afterBreak = this.wf.steps.filter((s, i) => s.type === 'suite' && after(i));
    return { shown, afterBreak, brk: brk >= 0 ? this.wf.steps[brk] : null };
  },

  async runProbeReportStep(step) {
    const { wsRoot, projectId } = this.probePlace();
    const { shown, afterBreak, brk } = this.probeSteps();
    const stateOf = (id) => this.ctx.steps[id] || { outputs: [], visits: 0 };
    const stopped = String(this.ctx.vars?.probe_stopped || '') === 'yes';
    // a step that did not run: skipped when the copy failed or the guard stopped the probe, else not asked for
    // (no install or build command, open_pr off)
    const copyFailed = this.wf.steps.some((s) => s.type === 'throwaway_copy' && stateOf(s.id).output?.status === 'fail');
    // each visit's time, from the run's progress (shared/run-progress-model.js: step.finished's duration)
    const durationOf = (id) => (this.ctx.trail || []).filter((t) => t.step === id).reduce((a, t) => a + (Number(t.durationMs) || 0), 0);
    const kindOf = (s) => (s.type === 'throwaway_copy' ? 'copy' : s.type || 'agent');
    const steps = shown.map((s) => {
      const st = stateOf(s.id);
      const outputs = (st.outputs?.length ? st.outputs : st.output ? [st.output] : []).filter(Boolean);
      const last = outputs.at(-1);
      // #610: how it ended (step-outcome.js): could not run, a missing tool and nothing to run are not failures
      const outcome = last ? stepOutcome(s.type || 'agent', last) : null;
      const status = !st.visits || !outcome ? (copyFailed || stopped ? 'skipped' : 'not_asked') : outcome.status;
      // #601: a suite's command as given (step_command), not the one the engine wrapped (--maxWorkers, --no-fail-fast)
      const tries = outputs.map((o) => ({ command: o.step_command || o.command || '', status: o.status === 'pass' ? 'pass' : 'fail' }));
      // #610: the time waited for the machine's suite slot is not the step's
      const waited = outputs.reduce((a, o) => a + (Number(o.slot_waited_ms) || 0), 0);
      const why = outcome?.why || (status === 'fail' && last?.message && s.type !== 'suite' ? String(last.message) : '');
      return {
        id: s.id, label: s.display || s.id, kind: kindOf(s), status, duration_ms: Math.max(0, durationOf(s.id) - waited), waited_ms: waited, tries,
        ...(why ? { why } : {}), ...(outcome?.tool ? { tool: outcome.tool } : {}), ...(outcome?.broken ? { broken: outcome.broken } : {}),
        // #1139: environment, code or unknown, read the same way as the gates
        ...(st.visits && outcome?.failure_kind ? { failure_kind: outcome.failure_kind } : {}),
      };
    });
    const firstSuite = shown.find((s) => s.type === 'suite');
    const firstOut = stateOf(firstSuite?.id).output;
    const before = firstOut ? stepOutcome('suite', firstOut) : null;
    // #610: already broken: only the tests that ran and failed, by name
    const broken_before = before?.status === 'fail' ? before.broken || [] : [];
    const brokeOut = brk ? stateOf(brk.id).output : null;
    const checkedOut = afterBreak.map((s) => stateOf(s.id).output).filter(Boolean).at(-1);
    const after = checkedOut ? stepOutcome('suite', checkedOut) : null;
    // noticed: a failure after the break that was not there before (or a red suite after a green one); #610 only
    // when the suite really ran before it, else nobody could notice (null)
    const afterFailed = after?.status === 'fail' ? after.broken || [] : ['(the suite could not run)'];
    const noticed = !testsRan(before, firstOut) ? null
      : breakNoticed({ status: before?.status, failed: broken_before }, after && { status: after.status === 'pass' ? 'pass' : 'fail', failed: afterFailed });
    const broken = brokeOut?.status === 'pass' && checkedOut ? { file: brokeOut.file, description: brokeOut.description, noticed } : null;
    const previous = lastReport(wsRoot, projectId);
    const report = {
      ...buildReport({ steps, broken_before, break: broken, stopped }),
      run_id: this.runId || null,
      project_id: projectId,
      started_at: new Date(this.startedAt || Date.now()).toISOString(),
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - (this.startedAt || Date.now()),
      cost_usd: typeof this.runCostUsd === 'function' ? this.runCostUsd() : 0,
      ...(this.machine?.simulated ? { simulated: true } : {}),
    };
    const comparison = compareReports(previous, report);
    const file = saveReport(wsRoot, projectId, { ...report, comparison });
    // a probe branch the pull request step left on the remote goes before the copy that knows it
    await this.dropRunProbeBranches();
    const removed = this.removeRunThrowawayCopy();
    const asked = report.steps.filter((s) => s.asked !== false);
    const worked = asked.filter((s) => s.worked).length;
    const breakSaid = report.unnoticed.length ? I18n.t('engine.probe_break_unnoticed', { file: report.unnoticed[0].file })
      : broken?.noticed ? I18n.t('engine.probe_break_noticed')
        : broken ? I18n.t('engine.probe_break_unchecked')
          : brokeOut?.status === 'none' ? I18n.t('engine.probe_break_no_source') : I18n.t('engine.probe_break_none');
    const since = comparison.first ? '' : I18n.t('engine.probe_since_last', { newly: comparison.newly_failing.length, fixed: comparison.fixed.length });
    const message = I18n.t('engine.probe_summary', { worked, asked: asked.length, broken: report.broken_before.length, break: breakSaid, since });
    this.emitEvent('log', { level: 'info', kind: 'probe_report', step_id: step.id, message: `${step.id}: ${message} Saved in ${file}${removed ? '; the copy was thrown away' : '; the copy stays until the next cleanup'}.` });
    // the run's result carries the comparison too, as the saved file does
    return { status: 'pass', report: { ...report, comparison }, comparison, file, message };
  },
};

module.exports = {
  methods,
};
