// @ts-check
// Builds the Oracle's bounded, deterministic briefing from a run's saved evidence (#714). #1103: it opens with the
// progress evidence pack (oracle-gate-evidence.js: HEAD, commits since the previous review, SHA-tied results).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { adviceLevel } = require('@craftorio/shared/oracle-advice-contract');
const { issueKey } = require('@craftorio/shared/roadmap-model');
const { effectiveWorktreeBase } = require('../../engine/base-ref');
const {
  prefixed,
  splitTestCommands,
} = require('../../engine/suite-command-parts');
const { failuresIn } = require('../../engine/suite-failures');
const { resolveWorktreeBaseRef } = require('../../engine/worktree');
const { parentTasks } = require('../po/po-split');
const {
  carriedSteps,
  readEvents,
  timelineLine,
} = require('../supervisor/supervisor');
const {
  branchCi,
  collectGateEvidence,
  previousReview,
} = require('./oracle-gate-evidence');
const {
  git,
  insidePath,
} = require('./oracle-read');
// #1103: shared with the evidence pack; re-exported below for the brief's other readers
const {
  clipBytes,
  latestSuite,
  openGateIndex,
  runWorktree,
} = require('./oracle-run-saved');

/** @param {string} runDir */
async function runBase(runDir, events = readEvents(runDir)) {
  const wt = runWorktree(runDir, events);
  if (!wt?.repo) return null;
  const first = events.find((e) => e.type === 'worktree.ready' && e.repo === wt.repo && e.base === wt.base);
  const legacyRef = !first.reused && (!first.recreated || first.ref === first.base ||
    first.ref === `origin/${first.base}` || first.ref === `upstream/${first.base}`) ? first.ref : null;
  const inputs = events.find((e) => e.type === 'workflow.started')?.inputs;
  const saved = effectiveWorktreeBase(events, first);
  const ref = saved.ref || (legacyRef === 'HEAD' ? null : legacyRef) || await resolveWorktreeBaseRef(wt.repo, wt.base, {
    remote: wt.remote ?? (inputs?.mode !== 'local'),
    fork: wt.fork,
    parentBranch: wt.parent_branch || inputs?.parent_branch,
  });
  if (!ref) return null;
  const tip = await git(wt.repo, 'rev-parse', ['--verify', '--end-of-options', `${ref}^{commit}`]).then((s) => s.trim()).catch(() => saved.commit);
  if (!tip) return null;
  return { ref, tip, initial: first.base_commit || (legacyRef ? first.commit : null) };
}

/** @param {any} output */
function suiteEntries(output) {
  const command = output?.step_command || output?.command;
  const split = splitTestCommands(command);
  if (Array.isArray(output?.commands) && output.commands.length) return output.commands.filter((entry) => typeof entry?.folder === 'string').map((entry) => {
    // Older entries lack step_command. The log ordinal refers to the original command
    // even when a files round skipped some entries or two commands used the same folder.
    const ordinal = /-(\d+)\.log$/.exec(entry.log || '')?.[1];
    const original = ordinal ? split?.[Number(ordinal) - 1] : null;
    return { ...entry, command: entry.step_command || (original && original.folder === entry.folder ? original.command : entry.command) };
  });
  if (split?.length === 1) return [{ ...output, ...split[0] }];
  return [{ ...output, folder: '.', command }];
}

/** @param {string} runDir @param {any} entry */
function readSuiteLog(runDir, entry, diagnostics) {
  try {
    if (diagnostics && entry.human_log) {
      const human = insidePath(runDir, entry.human_log);
      if (fs.existsSync(human)) return fs.readFileSync(human, 'utf8');
    }
    // the entry's own log only (#1103): never the newest suite log of another round
    if (!entry.log) return '';
    const file = insidePath(runDir, entry.log);
    return fs.readFileSync(file, 'utf8');
  } catch { return ''; }
}

/** @param {string} runDir */
function latestSuiteFailures(runDir, events = readEvents(runDir), diagnostics = false) {
  const suite = latestSuite(runDir, events);
  const failures = suiteEntries(suite.output).flatMap((entry) => {
    // #1103: an entry without its own log (a round that ran no test: blocked, not_run) reads no log, never an
    // earlier round's newest suite log
    if (!suite.dir || !entry.log) return [];
    const cwd = suite.cwd && path.join(suite.cwd, entry.folder);
    return failuresIn(readSuiteLog(suite.dir, entry, diagnostics), cwd, entry.command, diagnostics)
      .map((failure) => ({ ...failure, file: prefixed(entry.folder, failure.file), suiteLog: entry.log }));
  });
  return failures.length || !Array.isArray(suite.output?.failures) ? failures
    : suite.output.failures.filter((failure) => typeof failure?.test === 'string' && typeof failure?.error === 'string');
}

/** @param {any} gate */
function gateLines(gate) {
  const shape = gate.shape || gate.gate || {};
  const recommendation = shape.recommend || gate.brief?.recommendation;
  const choice = (c) => typeof c === 'string' ? c : `${c?.id ?? c?.key ?? ''} ${c?.label || ''}`.trim();
  return [
    gate.step_id,
    clipBytes(shape.what || gate.brief?.headline || gate.message, 450),
    ...(gate.choices || []).map(choice),
    ...(shape.options || []).filter(Boolean).map((o) => `${choice(o)}: ${o.consequence || o.description || ''}`),
    !gate.choices && !shape.options?.length && `Approve: ${gate.approve?.label || 'Approve'} / Reject: ${gate.reject?.label || 'Reject'}`,
    recommendation && `Recommendation ${recommendation.option ?? recommendation.id ?? recommendation.answer ?? ''}: ${recommendation.reason || recommendation.why || ''}`,
    shape.no_recommendation,
    shape.before || gate.brief?.user_action,
    ...(shape.details || []),
  ];
}

// #729: the gate's real options for the Oracle's advice ([{ id, label, consequence, landsRed }]), the same
// sources gateLines reads (shape.options, else choices, else approve/reject). landsRed marks the choice the
// gate's step declares with `lands_red:` (the event's `lands_red`, whatever language its texts are in); a
// record from before it falls back to its English consequence ("not tested green").
const RED_LANDING = /not tested green|red suite|failing tests?|tests? (?:still )?fail/i;
/** @param {any} gate */
function gateOptions(gate) {
  const shape = gate.shape || gate.gate || {};
  const list = shape.options?.length ? shape.options
    : gate.choices?.length ? gate.choices.map((c) => typeof c === 'string' ? { id: c, label: c } : { ...c, id: c?.id ?? c?.key })
      : [{ id: 'approve', label: gate.approve?.label || 'Approve' }, { id: 'reject', label: gate.reject?.label || 'Reject' }];
  const declared = typeof gate.lands_red === 'string' ? gate.lands_red : null;
  return list.filter((o) => o && o.id != null && o.id !== '').map((o) => {
    const consequence = String(o.consequence || o.description || o.help || '');
    const landsRed = declared ? String(o.id) === declared : RED_LANDING.test(consequence);
    return { id: String(o.id), label: String(o.label || o.id), consequence, ...(landsRed ? { landsRed: true } : {}) };
  });
}

// #729: a gate's decision level (1-5, #730 sets it on the gate); until then a gate without one is level 2,
// so its advice keeps the cheaper gate model (oracle-advice.js adviceModel)
/** @param {any} gate */
const gateLevel = (gate) => adviceLevel(gate.level) ?? adviceLevel(gate.shape?.level) ?? 2;

// #1103: `ci` (the service's read of the branch's CI runs: undefined when not read, null when unreadable) goes to the
// progress evidence pack (oracle-gate-evidence.js), returned as `evidence` and opening the brief; `readCi(branch)`
// reads it for the run's branch (branchCi) only when the gate still needs a brief
/** @param {{runDir: string, approvalId: string, issues?: any[], restored?: boolean, ci?: any[] | null, readCi?: (branch: string) => Promise<any[] | null | undefined>}} input */
async function gateEvidence({ runDir, approvalId, issues, restored, ci, readCi }) {
  const events = readEvents(runDir);
  const at = openGateIndex(events, approvalId);
  if (at < 0) return { brief: '', failures: [] };
  // a failed analysis (#1103's audit of a failed triage) does not count: the restored gate is analysed again
  if (restored && events.some((e) => e.type === 'oracle.gate_analysis' && e.approvalId === approvalId && e.outcome !== 'failed')) return { brief: '', failures: [] };
  const gate = events[at];
  const earlier = events.slice(0, at);
  const started = earlier.find((e) => e.type === 'workflow.started') || {};
  const steps = new Map(Object.entries(carriedSteps(runDir, started))
    .map(([id, step]) => [id, { step_id: id, output: step.output }]));
  for (const event of earlier) {
    if (event.type !== 'step.finished') continue;
    steps.delete(event.step_id);
    steps.set(event.step_id, event);
  }
  const step = [...steps.values()].at(-1);
  const requirements = new Map([...steps.values()].flatMap((e) => Array.isArray(e.output?.requirements) ? e.output.requirements : [])
    .filter((r) => typeof r?.criterion === 'string' && r.criterion.trim()).map((r) => {
      const id = /^\[(?:L-)?\d+:\d+\](?=\s|$)/.exec(r.criterion)?.[0];
      return [id || r.criterion, r];
    }));
  const matched = new Set();
  const savedIssues = Array.isArray(started.issues) ? started.issues.filter(Boolean) : started.issue ? [started.issue] : [];
  const issueList = Array.isArray(issues) ? issues.filter(Boolean) : savedIssues;
  const tasks = issueList.flatMap((issue) => {
    const key = issueKey(issue);
    const saved = started.issue_tasks?.[key];
    const legacy = savedIssues.find((i) => issueKey(i) === key && typeof i.body === 'string');
    return (saved ?? parentTasks(legacy?.body ?? issue.body)).map(({ n, text: task }) => {
      const id = `[${key}:${n}]`;
      const numbered = requirements.get(id);
      // A position identifies a task only in the original checklist. If that was not saved,
      // require the criterion to name the task itself before linking fresh issue text.
      const r = (saved || legacy || numbered?.criterion.slice(id.length).trim() === task ? numbered : null) || requirements.get(task);
      if (r) matched.add(r);
      return r?.evidence && !r.left_out_reason
        ? `[x] ${task} ${id} — ${r.evidence}`
        : r?.left_out_reason ? `[ ] ${task} ${id} — pending: ${r.left_out_reason}`
          : `? ${task} ${id} — No linked evidence; status unverified`;
    });
  });
  const unmatched = [...requirements.values()].filter((r) => !matched.has(r))
    .map((r) => `${r.criterion} — ${r.left_out_reason || r.evidence || 'No evidence'}`);
  const requests = new Map(earlier.filter((e) => e.type === 'approval.requested').map((e) => [e.approval_id, e]));
  const answers = earlier.filter((e) => e.type === 'approval.resolved').map((e) =>
    `${requests.get(e.approval_id)?.message || e.step_id || e.approval_id} — ${timelineLine(e)?.trim()} ${e.feedback || ''}`.trim());
  const wt = runWorktree(runDir, earlier);
  const failures = latestSuiteFailures(runDir, earlier);
  const base = await runBase(runDir, earlier);
  const stat = wt && base ? await git(wt.dir, 'diff', ['--stat', `${base.tip}...HEAD`, '--']).catch(() => '') : '';
  const motion = base?.initial ? (base.tip === base.initial ? 'unchanged' : 'moved') : 'initial commit unavailable';
  const review = previousReview(earlier);
  // the branch the CI was read for: the ci item's source (a ci_runs read of another ref never settles it)
  /** @type {string | null} */
  let ciRef = null;
  const readBranch = readCi && ((/** @type {string} */ branch) => { ciRef = branch; return readCi(branch); });
  const evidence = await collectGateEvidence({ runDir, approvalId, events, ci: readBranch ? await branchCi(runDir, readBranch, earlier) : ci, ciRef,
    sinceSha: review?.sha || wt?.commit || null, since: review?.label || 'the run started', analysisSha: review?.analysis || null });
  // the sections share the 8 KB budget (#714); the full pack travels as `evidence`
  /** @type {[string, number, unknown[]][]} */
  const sections = [
    ['Progress evidence', 1100, [`State: ${evidence.state}`, evidence.text]],
    ['Open gate', 1500, gateLines(gate)],
    ['Issue tasks', 950, tasks],
    ['Unlinked step evidence', 450, unmatched],
    ['Earlier gate answers', 1100, answers],
    ['Last completed step', 800, [step?.step_id, step?.output?.status, step?.output?.message || step?.output?.summary ||
      (step ? JSON.stringify(step.output) : '')]],
    ['Latest suite failures', 1250, failures.map((f) => `${f.test} — ${f.file}: ${f.error.split('\n')[0]}`)],
    ['Branch diff and base', 950, [base ? `Base ${motion} (${base.ref})` : 'Base status unavailable', stat]],
  ];
  return {
    failures, options: gateOptions(gate), level: gateLevel(gate), recommend: gate.shape?.recommend || null, evidence,
    brief: sections.map(([label, max, lines]) =>
      clipBytes(`## ${label}\n${lines.filter(Boolean).join('\n') || 'None recorded'}`, max)).join('\n\n'),
  };
}

/** @param {Parameters<typeof gateEvidence>[0]} input */
async function buildGateBrief(input) {
  return (await gateEvidence(input)).brief;
}

module.exports = {
  buildGateBrief,
  clipBytes,
  gateEvidence,
  gateLevel,
  gateOptions,
  latestSuite,
  latestSuiteFailures,
  openGateIndex,
  runBase,
  runWorktree,
  suiteEntries,
};
