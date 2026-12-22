// @ts-check
// #425 the run's history before it lands: `squash_history: true` (the clean_history step) squashes the run's
// branch into the merge agent's commits after its turn (`squashRunHistory`), and `wip_guard: true` (pr-pipeline's
// ci and pr_open) skips a turn that would push work-in-progress commits (`wipGuardOutput`, `agentAnswerUnlessWip`).
// `runCommitRange` reads the run's own commits as the commit check does. The git work lives in
// packages/engine/engine/worktree.js (cleanHistory, wipCommits) and history-clean.js.
// #467 `ensureRunPrCloses`: once a `wip_guard` step answers with its pr_url, the PR/MR's description closes the run's
// issues (packages/engine/engine/pr-closing.js). #612 with the agent's `pr_text` parts the engine writes the whole
// body itself (`runPrBody`, run/pr-footer.js buildPrBody) and sets it from a file through the platform's REST API.
// #616 the body also carries the run's evidence (`runPrEvidence`, run/pr-evidence.js): written into the first body,
// replaced in the description read on a later round (pr-closing.js `evidence`).

'use strict';

const fs = require('fs');
const path = require('path');
const Language = require('@craftorio/shared/language');
const secretScan = require('../secret-scan');
const { runClosingIssues } = require('./closing-issues');
const { buildPrBody, prTemplate } = require('./pr-footer');
const { evidenceFingerprint, withEvidenceSection } = require('./pr-evidence');

const methods = {
  // #425 `squash_history: true` (the clean_history step, run by the merge agent): after its turn the engine
  // squashes the run's branch into output.commits (worktree.js cleanHistory: deterministic git, the tree
  // checked identical) → the output with `history` { status: cleaned | unchanged | refused | skipped, reason? },
  // which the step's transitions read (refused: the agent writes the messages again).
  async squashRunHistory(step, output) {
    const wt = this.worktree;
    if (!step.squash_history || !wt?.dir || !output || typeof output !== 'object') return output;
    const log = (level, message) => this.emitEvent('log', { level, message: `${step.id}: ${message}` });
    let r;
    try {
      r = await this.machine.cleanHistory({ dir: wt.dir, base: wt.base, commits: output.commits, own: await this.runCommitRange(), log });
    } catch (e) {
      r = { status: 'refused', reason: String(e?.message || e).split('\n')[0] };
      log('warn', `clean history failed: ${r.reason}`);
    }
    const history = { status: r.status, ...(r.reason ? { reason: r.reason } : {}), ...(r.before ? { before: r.before, after: r.after, replaced: r.replaced } : {}) };
    if (r.status === 'cleaned') this.emitEvent('worktree.history_cleaned', { step_id: step.id, branch: r.branch, before: r.before, after: r.after, replaced: r.replaced, commits: r.commits });
    return { ...output, history };
  },

  // #425: the run's own commits { revs, from } (secret-scan.js commitRange over secretScanRefs, as the commit check
  // reads them: origin/<base> in Remote, never a stale local base; a stacked run's parent branch left out), null
  // when they cannot be read (worktree.js cleanHistory / wipCommits then fall back to base..HEAD)
  async runCommitRange() {
    const dir = this.worktree?.dir;
    if (!dir || this.machine.simulated) return null;
    try {
      const range = await secretScan.commitRange(dir, { refs: this.secretScanRefs() });
      return { revs: secretScan.rangeArgs(range), from: range.from };
    } catch {
      return null;
    }
  },

  // #425 `wip_guard: true` (pr-pipeline's ci and pr_open, in a workflow with a clean_history step): before the
  // agent's turn pushes anything, the engine reads the run's commits; a work-in-progress one (worktree.js
  // wipCommits) skips the turn → { wip_commits: true, wip }, which the step's transitions send back to
  // clean_history. null: not a guarded step or nothing found, the turn runs.
  async wipGuardOutput(step) {
    const wt = this.worktree;
    if (!step.wip_guard || !wt?.dir || !this.wf.steps.some((s) => s.squash_history)) return null;
    const wip = await this.machine.wipCommits({ dir: wt.dir, base: wt.base, own: await this.runCommitRange() }).catch(() => []);
    if (!wip.length) return null;
    this.emitEvent('log', { level: 'warn', message: `${step.id}: ${wip.length} work-in-progress commit(s) on the branch (${wip.map((c) => `${c.sha.slice(0, 8)} "${c.subject}"`).join(', ')}): nothing pushed, back to the history step` });
    return { wip_commits: true, wip };
  },

  // The agent's answer for a step, unless wipGuardOutput skips the turn (#425); #467 then the PR's closing lines.
  async agentAnswerUnlessWip(step, st) {
    const skipped = await this.wipGuardOutput(step);
    if (skipped) return skipped;
    return this.ensureRunPrCloses(step, await this.agentStepAnswer(step, st));
  },

  // #467: the step that opens or updates the run's PR/MR (`wip_guard`: pr-pipeline's ci and pr_open) answered with
  // its pr_url: the engine makes sure the description closes the run's issues (pr-closing.js through the machine
  // adapter; none when the run keeps its issue open, closing-issues.js). A read or save that fails is a warning, never
  // the step's failure: the safety net is the issue, the PR stays as the agent wrote it.
  // #612: with the parts of the text (`pr_text`), the engine writes the whole body (run/pr-footer.js buildPrBody: for
  // the team, in the repository's language, its template filled, the issues closed) and sets it through the REST API;
  // a body that could not be set is remembered (runDir/pr/failures.json, so a run resumed in another process keeps it)
  // and said again at the end of the run; a later save of that PR/MR that works takes it off the list. The body is
  // written once per PR/MR (runDir/pr/pr-body.md, kept after the save, is the mark): a later visit (a CI fix, a review
  // comment) only adds the `Closes #n` lines it lacks, so what the team edited in the description stays.
  async ensureRunPrCloses(step, output) {
    const url = output && typeof output === 'object' ? String(output.pr_url || '').trim() : '';
    if (!url || !step.wip_guard) return output;
    // the PR/MR's own repository: its `Closes #n` closes #n there (origin may be a fork)
    const issues = runClosingIssues({ issues: this.issues, inputs: this.inputs, vars: this.ctx.vars }, { repo: url });
    // an issue the run keeps open (vars.issue_stays_open) is still linked, without closing it
    const refs = this.ctx.vars?.issue_stays_open ? runClosingIssues({ issues: this.issues, inputs: this.inputs, vars: {} }, { repo: url }) : [];
    const dir = path.join(this.runDir, 'pr');
    const written = path.join(dir, 'pr-body.md');
    const log = (level, message) => this.emitEvent('log', { level, step_id: step.id, message: `${step.id}: ${message}` });
    // #616: the run's evidence (screens before and after, commands): a section of the body, null when unchanged
    const evidence = await runPrEvidence(this, url, log);
    const built = fs.existsSync(written) ? null : runPrBody(this, output, issues, refs);
    const body = built && evidence ? withEvidenceSection(built, evidence.section) : built;
    if ((!issues.length && !body && !evidence) || !this.machine.ensurePrCloses) return output;
    const ofUrl = (/** @type {string} */ m) => m.startsWith('could not ') && m.includes(` ${url}`);
    try {
      const r = await this.machine.ensurePrCloses({ url, issues, dir, ...(body ? { body } : evidence ? { evidence: evidence.section } : {}) });
      evidence?.saved();
      if (r.evidence) log('info', `the evidence section of ${url} was ${r.evidence}`);
      if (body) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(written, body);
      }
      if (r.written) log('info', `the description of ${url} was written from the parts of its text`);
      else if (r.added?.length) log('info', `the description of ${url} did not close ${r.added.map((n) => `#${n}`).join(', ')}: added ${r.added.map((n) => `"Closes #${n}"`).join(', ')}`);
      prTextFailuresSave(this, prTextFailuresRead(this).filter((m) => !ofUrl(m)));
    } catch (e) {
      const what = body ? 'write the description of' : 'check that';
      const message = `could not ${what} ${url}${issues.length ? ` (closing ${issues.map((n) => `#${n}`).join(', ')})` : ''}: ${String(e?.message || e).split('\n')[0]}`;
      log('warn', message);
      prTextFailuresSave(this, [...prTextFailuresRead(this).filter((m) => !ofUrl(m)), message]);
    }
    evidence?.report();
    return output;
  },

  // #612: at the end of the run, each PR/MR text or closing link that could not be set, logged again and kept in the
  // summary (`pr_text_failures`); nothing when every one was set.
  prTextSummary() {
    const failures = prTextFailuresRead(this);
    for (const message of failures) this.emitEvent('log', { level: 'warn', message: `not done before the end of the run: ${message}` });
    return failures.length ? { pr_text_failures: failures } : {};
  },
};

// #612 the PR/MR texts that could not be set, in the run's folder (runDir/pr/failures.json; [] when none)
/** @param {any} run @returns {string[]} */
function prTextFailuresRead(run) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(run.runDir, 'pr', 'failures.json'), 'utf8'));
    return Array.isArray(list) ? list.map(String) : [];
  } catch { return []; }
}

/** @param {any} run @param {string[]} list */
function prTextFailuresSave(run, list) {
  const file = path.join(run.runDir, 'pr', 'failures.json');
  try {
    if (!list.length) { fs.rmSync(file, { force: true }); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list, null, 2));
  } catch { /* the warning was logged already */ }
}

// #616: the run's evidence for the body of the PR/MR at `url` (run/pr-evidence.js through the machine adapter: the
// images published, the section written) → { section, saved(), report() }, null when there is nothing new to say (the
// same evidence as the last publication, runDir/pr/evidence.json) or no adapter for it (a simulated run).
// saved(): the body was set, the fingerprint is kept (not after warnings: the next visit publishes again); report(): what could not be published (no permission, no
// network) is logged and said again at the end of the run (pr/failures.json), the text published without it.
/** @param {any} run @param {string} url @param {(level: string, message: string) => void} log */
async function runPrEvidence(run, url, log) {
  if (!run.machine?.publishPrEvidence || !run.runDir) return null;
  const result = run.ctx?.steps?.evidence?.output;
  const evidence = Array.isArray(result?.evidence) ? result.evidence : [];
  const note = typeof result?.note === 'string' ? result.note : '';
  // the project's on | text | off (run/setup.js resolveRunSettings), null: by the repository's visibility
  const setting = run.runSettings?.pr_evidence ?? null;
  const file = path.join(run.runDir, 'pr', 'evidence.json');
  const key = evidenceFingerprint({ runDir: run.runDir, evidence, note, setting, prUrl: url });
  let last = null;
  try { last = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { last = null; }
  if (last?.key === key) return null;
  /** @type {{ section?: string, published?: string[], warnings?: string[], skipped?: string }} */
  let r;
  try {
    r = await run.machine.publishPrEvidence({
      runDir: run.runDir,
      dir: run.worktree?.dir || null,
      prUrl: url,
      setting,
      language: Language.issuesLanguage({ language: run.languageSetting?.() || null }),
      evidence,
      ...(note ? { note } : {}),
    });
  } catch (e) {
    r = { section: '', published: [], warnings: [`could not publish: ${String(e?.message || e).split('\n')[0]}`] };
  }
  if (!r || r.skipped) return null;
  const prefix = `the evidence of ${url}: `;
  const warnings = (r.warnings || []).map((w) => `${prefix}${w}`);
  return {
    section: String(r.section || ''),
    // a publication with warnings (push refused, no network) is not kept: the next visit of the PR tries again
    saved() {
      try {
        if (warnings.length) { fs.rmSync(file, { force: true }); return; }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ key, url, published: r.published || [], warnings }, null, 2));
      } catch { /* published again next time */ }
    },
    report() {
      for (const w of warnings) log('warn', w);
      prTextFailuresSave(run, [...prTextFailuresRead(run).filter((m) => !m.startsWith(prefix)), ...warnings]);
    },
  };
}

// #612: the PR/MR body from the agent's `pr_text` parts (the run's pr_footer choice, language, template), null without them
/** @param {any} run @param {any} output @param {number[]} issues @param {number[]} refs */
function runPrBody(run, output, issues, refs) {
  const parts = output?.pr_text;
  if (!parts || typeof parts !== 'object' || !String(parts.summary || '').trim()) return null;
  const footer = run.ctx?.pr_footer || { enabled: true };
  const on = footer.enabled !== false;
  const ci = run.ctx?.inputs?.ci ?? run.inputs?.ci;
  const ciOnPrs = ci !== 'none' && ci !== 'release' && output.ci_status !== 'untested';
  let costUsd = null;
  try { costUsd = on && footer.cost === true ? run.runCostUsd() : null; } catch { costUsd = null; }
  return buildPrBody({
    parts,
    issues,
    refs,
    ciOnPrs,
    language: Language.issuesLanguage({ language: run.languageSetting?.() || null }),
    template: prTemplate(run.worktree?.dir || run.ctx?.worktree_dir),
    runId: on ? run.runId : '',
    footerText: on ? footer.text || '' : '',
    showCost: on && footer.cost === true,
    costUsd,
  });
}

module.exports = {
  methods,
};
