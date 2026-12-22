// @ts-check
// #613: closing the issues a feature's PR/MR delivered into a work branch that is not the repository's default
// (split from transitions.js, #250's 800-line cap; endPrMonitor calls it once the PR/MR merged).
// transitions.js spreads `deliveredIssuesMethods` into its methods.

'use strict';

const path = require('path');
const { mergeClosingIssues } = require('./closing-issues');

const deliveredIssuesMethods = {
  // #613: a feature's PR/MR merged into a work branch that is not the repository's default (develop, with main the
  // default): the platform does not close its issues, so Craftorio comments and closes them (release-production.js
  // closeDeliveredIssues), or keeps them open until the version goes up (the project's `close_issues_at: release`). Not for
  // the version's own pull request (ctx.release.waiting), nor a simulation. Never fails the step: it logs.
  // Not in Fork mode either: origin is the fork, the issue numbers are the upstream's (closing #n would close the fork's).
  async closeDeliveredIssues(step, commit) {
    const wt = this.worktree;
    if (!wt?.repo || !wt.base || !this.machine?.closeDeliveredIssues || this.ctx.release?.waiting) return;
    if (wt.fork || this.ctx.inputs?.mode === 'fork') return;
    try {
      const issues = await mergeClosingIssues(this);
      if (!issues.length) return;
      // the project's setting (runSettings.close_issues_at, setup.js resolveRunSettings) or the run's own input
      const until = [this.runSettings?.close_issues_at, this.ctx.inputs?.close_issues_at].some((v) => String(v || '').trim() === 'release') ? 'release' : 'merge';
      // the default branch is read from origin by closeDeliveredIssues (never the clone's checked-out branch)
      const r = await this.machine.closeDeliveredIssues({ repo: wt.repo, branch: wt.base, issues, commit: commit || '', dir: path.join(this.runDir || wt.dir, 'tmp'), until, language: this.repositoryLanguageCode?.() || 'en' });
      const said = r.skipped || [r.closed.length ? `closed ${r.closed.map((c) => `#${c.number}`).join(', ')} (delivered into ${wt.base})` : '', r.kept.length ? `kept ${r.kept.map((n) => `#${n}`).join(', ')} open until the version goes up` : '', r.failed.length ? `could not close ${r.failed.map((f) => `#${f.number} (${f.error})`).join(', ')}` : ''].filter(Boolean).join('; ');
      if (said) this.emitEvent('log', { level: r.failed.length ? 'warn' : 'info', step_id: step.id, message: `issues: ${said}` });
    } catch (e) {
      this.emitEvent('log', { level: 'warn', step_id: step.id, message: `issues: could not close the delivered issues (${String(e?.message || e).split('\n')[0]})` });
    }
  },
};

module.exports = {
  deliveredIssuesMethods,
};
