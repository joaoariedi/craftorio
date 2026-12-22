// @ts-check
// The `ship:` transition (#260, the release workflow's Ship; split from transitions.js, #588, which calls it
// after the transition's `merge: local`): `shipGuard` (only the owner's own answer ships, and only the commit the
// suites ran on) and `shipRelease` (the machine adapter's ship: the local base pushed, the tag put; #588 the
// project's production branch and how a version lands there, `production:` / `landing:`).
// transitions.js spreads `shipMethods` into its methods.

'use strict';

const { gitSync } = require('../engine-git');
const I18n = require('@craftorio/shared/i18n');
const { worktreeTarget } = require('./checkout');
const { evalExpr, render } = require('./templates');

// #613: how many commits origin/<base> has that neither the worktree's HEAD nor the local base has; 0 without an
// origin/<base> (a project with no remote) or when git fails
function originAhead(wt) {
  try {
    const out = gitSync(wt.workDir || wt.dir, ['rev-list', '--count', `refs/remotes/origin/${wt.base}`, '--not', 'HEAD', `refs/heads/${wt.base}`, '--'], { timeout: 10000 });
    return Number(out.trim()) || 0;
  } catch { return 0; }
}

// #613: whether the run's version is origin's work branch (Remote and Fork modes). A simulation has no worktree: the
// workflow's own `remote:` says it, so its Remote version waits for the team too
function shipsFromOrigin(run) {
  if (run.worktree) return run.worktree.remote === true;
  const cfg = run.wf.orchestrator?.worktree;
  return !!(run.machine.simulated && cfg && worktreeTarget(cfg, run.ctx).remote);
}

const shipMethods = {
  // What a `ship:` transition needs before it does anything, its `merge: local` included (#260). Only
  // the owner's own answer ships: a gate answered by anything else (the supervisor, a timeout,
  // --auto-approve) ends the run as failed (`fatal`: no `on_error` gate to try it again). And the
  // local base must still be what the suites ran on: when it moved (another run merged meanwhile), the
  // release would hold commits nobody checked, so the transition fails (to its `on_error`).
  // A simulated run (its machine adapter) has no guard: nothing ships.
  // #613: the version's pull request merged by the team (a pr_monitor step watching ctx.release.pr_url, which the
  // owner's Ship opened) only puts the tag: that step ships with no gate answer. In Remote and Fork modes the version
  // was made on origin's work branch, so the person's local base is not compared (shipRemoteVersion checks origin).
  shipGuard(step) {
    this.machine.guardShip(() => {
      const afterMerge = step.type === 'pr_monitor' && !!this.ctx.release?.waiting;
      const by = this.ctx.steps[step.id]?.answeredBy;
      if (by !== 'user' && !afterMerge) throw Object.assign(new Error(`ship: only the owner's own answer at the gate ships a release (${step.id} was answered by ${by || 'nobody'}); nothing was merged or pushed.`), { fatal: true });
      const wt = this.worktree;
      if (!wt) throw new Error('ship needs the run\'s git worktree (orchestrator.worktree on a git repository).');
      // prepareWorktree records `remote` (a boolean): a worktree without it is a local one, checked as before
      if (wt.remote === true) return;
      try {
        gitSync(wt.workDir || wt.dir, ['merge-base', '--is-ancestor', `refs/heads/${wt.base}`, 'HEAD'], { timeout: 10000 });
      } catch {
        throw new Error(`ship: the local ${wt.base} has commits this run did not check (it moved since the suites ran). Stop this run and check the release again; nothing was merged or pushed.`);
      }
      // #613 Local mode: the push of the local base is refused while origin's work branch has commits neither the
      // version nor the local base has; say it before the merge, so the local base is not changed for nothing
      const ahead = originAhead(wt);
      if (ahead) throw Object.assign(new Error(`ship: origin/${wt.base} has ${ahead} commit(s) this version has not: Test again brings them and runs the suites again; nothing was merged or pushed.`), { code: 'origin_ahead' });
    });
  },

  // The `ship: { tag, build? }` transition (#260, the release workflow's Ship), after `shipGuard` and
  // the transition's merge: pushes the local base to origin, never forced, and tags that commit
  // (shipRelease in packages/engine/domains/releases/releases.js), which must be the worktree's (what the suites ran on). A
  // simulation pushes nothing. A failure (origin moved, the tag exists elsewhere) goes to the
  // transition's `on_error`, like a failed merge.
  async shipRelease(step, ship, scope, next = '') {
    const tag = render(String(ship.tag), scope).trim();
    // #588: `production:` the project's production branch (a template; empty or the base: one branch, as before)
    const production = ship.production ? render(String(ship.production), scope).trim() : '';
    // #588 `landing:` pull_request when the team takes a version up by pull request (else a merge)
    const landing = ship.landing ? render(String(ship.landing), scope).trim() : '';
    const wt = this.worktree;
    const r = await this.machine.ship({ repo: wt?.repo, base: wt?.base, tag, expect: this.worktreeHead(), ...this.shipOptions(production, landing) });
    // #613: the version's pull request is open: the run waits for the team (wait_approval, a pr_monitor on its link,
    // which comes from the platform's CLI, never from an agent)
    if (r.waiting) {
      // a transition that does not wait (a protected production reached by a `landing: merge`): the #588 stop
      if (this.wf.steps.find((s) => s.id === next)?.type !== 'pr_monitor') {
        throw Object.assign(new Error(`the version waits for its pull request to ${production || wt?.base}${r.url ? `: ${r.url}` : ''}. Merge it, then Try again: the tag goes on ${production || wt?.base} once it landed; nothing was tagged.`), { code: 'pull_request', url: r.url || '' });
      }
      // `tested`, never `commit`: a release with a commit is a shipped one (settleRelease), and nothing is shipped yet
      const release = { tag: r.tag || tag, ...(production ? { production } : {}), waiting: r.waiting, pr_url: r.url || '', tested: r.commit || null, ...(r.skipped ? { simulated: true } : {}) };
      this.ctx.release = release;
      // recorded in the log's `vars` (#606): a recovery during the wait, which lasts hours or days, rebuilds
      // ctx.release from it (resume.js seedRecovery)
      this.ctx.vars.release_wait = release;
      const said = I18n.t('engine.release_pr_waiting', null, 'en');
      this.emitEvent('log', { level: 'info', kind: 'release', step_id: step.id, message: `${step.id}: ${release.tag}: ${said}${r.url ? `: ${r.url}` : ''}`, vars: { release_wait: release } });
      return { waiting: true };
    }
    this.endReleaseWait(step);
    if (r.skipped) {
      this.emitEvent('action.executed', { command: `ship: ${tag}`, skipped: true, output: r.output });
      this.ctx.release = { tag, simulated: true, ...(production ? { production } : {}) };
      return { waiting: false };
    }
    const to = r.production ? { production: r.production } : {};
    this.emitEvent('release.shipped', { tag: r.tag, base: r.base, ...to, commit: r.commit, pushed: r.pushed, commits: (r.commits || []).length, issues: r.issues });
    this.ctx.release = { tag: r.tag, base: r.base, ...to, commit: r.commit, pushed: r.pushed, issues: r.issues };
    // `build:` an optional command run once the release is out (a template; empty: none)
    const build = ship.build ? render(String(ship.build), scope).trim() : '';
    if (build) await this.runAction(build);
    return { waiting: false };
  },

  // The machine's ship options beyond the base and the tag. #613: a remote run ships from its own copy (origin's work
  // branch), `remote` for one branch too (shipRemoteRelease: the local base is not needed in Remote and Fork modes);
  // the suites' counts and the repository's language write the version's pull request; a second Ship after the
  // team's merge only tags (`resumed`). #687 a one-branch Remote version by pull request (`landing`) too.
  shipOptions(production, landing) {
    const fromOrigin = shipsFromOrigin(this);
    const byRequest = production || (fromOrigin && landing === 'pull_request');
    return {
      ...(production ? { production } : {}),
      ...(byRequest && landing ? { landing } : {}),
      remote: fromOrigin,
      ...(byRequest ? { steps: this.ctx.steps, language: this.repositoryLanguageCode?.() || 'en', resumed: !!this.ctx.release?.waiting } : {}),
    };
  },

  // #613: the wait recorded for a recovery is over (the version shipped): a later recovery does not wait again
  endReleaseWait(step) {
    if (!this.ctx.vars.release_wait) return;
    this.ctx.vars.release_wait = null;
    this.emitEvent('log', { level: 'info', kind: 'release', step_id: step.id, message: `${step.id}: the version is no longer waiting for its pull request`, vars: { release_wait: null } });
  },

  // #613: a Ship that did not wait (a Try again after the version's pull request merged: it only tagged) going to a
  // pr_monitor step: there is no pull request to wait for, so the run goes where that monitor goes once merged
  // (its first transition whose `when` holds for output.state 'merged'), without its ship (already done).
  afterLandedShip(target, scope) {
    const monitor = this.wf.steps.find((s) => s.id === target);
    if (monitor?.type !== 'pr_monitor') return target;
    const merged = { ...scope, output: { state: 'merged' } };
    const t = (monitor.transitions || []).find((x) => evalExpr(x.when, merged));
    const to = t?.goto || 'end';
    this.emitEvent('log', { level: 'info', kind: 'release', step_id: monitor.id, message: `${monitor.id}: the version already landed, nothing to wait for: going to ${to}` });
    return to;
  },
};

module.exports = { shipMethods };
