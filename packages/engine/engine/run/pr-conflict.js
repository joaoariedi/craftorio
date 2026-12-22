// @ts-check
// #667 the run's own PR/MR in conflict with its base while it waits for its merge (split from transitions.js like
// pr-fix.js): pollPrMonitor asks `conflictStep` before the auto-merge. On by default; the project's
// `resolve_conflicts: false` (run setting `ctx.resolve_conflicts`, run/setup.js resolveRunSettings) turns it off.
// - only the run's own PR (its target is the pr_open / ci output), Remote mode (never Fork + PR, Local, a stacked
//   run, a simulated run) and a PR otherwise ready (shared/pr-auto-merge.js conflictToResolve: checks green or
//   running);
// - git first: origin/<base> is merged into the branch (worktree.js mergeInto, a merge commit, never a rebase) and
//   pushed (never a force push); the push starts the checks again and the merge follows its usual rule;
// - a conflict git cannot solve: one turn of the pr_monitor's delegate agent (the developer) per conflict, which
//   merges the base, resolves it and pushes; the engine checks the pushed branch contains the base's tip read before
//   the turn; at most MAX_CONFLICT_TURNS engine-given turns per monitor (`prConflictTurns`), then it asks first;
// - git failing without a conflict (no network, a refused push): a warning, no agent, tried again at the next read;
// - not resolved: a question in the run with the files ("Resolve again" / "I'll resolve it" / "Stop the run").
// One conflict is the PR's head (`prConflict.key`): after "I'll resolve it" nothing more happens for it; a new head
// that still conflicts is a new conflict. Each outcome is a `pr.conflict` event and a log line of the timeline
// ("conflict with main in <files>, resolved by git / by the developer / asked you"); prMonitorSeed reads them back
// after a restart. transitions.js spreads `prConflictMethods` into its methods.

'use strict';

const fs = require('fs');
const I18n = require('@craftorio/shared/i18n');
const { conflictToResolve } = require('@craftorio/shared/pr-auto-merge');
const { FETCH_TIMEOUT_MS, git, mergeInto } = require('../worktree');
const {
  developerOutput,
  render,
} = require('./templates');

// #667: the developer's turns on a monitor's conflicts before the engine asks first (each new head that conflicts
// would otherwise get another paid turn)
const MAX_CONFLICT_TURNS = 3;
// #667: who answers a gate without a person (gates.js resolveApproval's `by`)
const AUTOMATIC = ['auto', 'timeout'];

const prConflictMethods = {
  // #667: one read's conflict → true when the run worked on it this read (the auto-merge and the fix note wait for
  // the next read, which sees the pushed branch), false when it stays out
  async conflictStep(step, r, target) {
    const branch = String(this.ctx.run_branch || this.worktree?.branch || '').trim();
    if (!this.conflictOwn(target) || !conflictToResolve(r) || !branch) return false;
    const base = (step.base ? render(step.base, this.ctx).trim() : '') || this.worktree?.base || this.ctx.inputs?.base_branch || '';
    if (!base) return false;
    const key = String(r.head || 'unknown');
    const same = this.prConflict?.key === key ? this.prConflict : null;
    if (same && ['mine', 'resolved_git', 'resolved_developer'].includes(same.phase)) return false;
    // a question a restart cut (prMonitorSeed: `asked` or `stopped` last): asked again, with no other developer turn
    const askFirst = !!same && ['asked', 'stopped'].includes(same.phase);
    const files = askFirst && Array.isArray(same.files) ? same.files : [];
    await this.waitForSlot?.(); // #423: the run waited without a slot; work takes one again (as runPrFix)
    this.prConflict = { key, phase: 'working', files };
    this.prMonitor = null; // no merge, close or fix from the app meanwhile
    try {
      if (askFirst) return await this.askConflict(step, { key, base, branch, files, dir: this.worktree.workDir || this.worktree.dir, ask: true });
      return await this.resolveConflict(step, { key, base, branch });
    } finally {
      this.prMonitor = step.id;
    }
  },

  // #667: whether this read's PR is one the run may bring its base into: the run's own, Remote, not stacked
  conflictOwn(target) {
    const s = this.ctx.steps || {};
    const own = s.ci?.output?.pr_url || s.pr_open?.output?.pr_url || '';
    const mode = this.ctx.inputs?.mode;
    return this.ctx.resolve_conflicts !== false && !this.machine?.simulated && !!own && own === target
      && mode !== 'fork' && mode !== 'local' && this.worktree?.remote !== false && !!this.worktree?.dir && !this.stackedRun();
  },

  async resolveConflict(step, { key, base, branch }) {
    const wt = this.worktree;
    const dir = wt.workDir || wt.dir;
    let files = [];
    try {
      if (!fs.existsSync(dir)) {
        this.emitEvent('log', { level: 'info', step_id: step.id, message: `worktree: ${wt.dir} was removed while the run waited: recreating it on its branch to bring ${base} in` });
        await this.setupWorktree?.({ again: { dir: wt.dir, branch: branch || developerOutput(this.ctx.steps).branch || wt.branch || null } });
      }
      // the pushed branch first (a commit pushed from elsewhere): the push below is never refused for being behind
      await this.fetchBase(dir, base, [`+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
      const caught = await mergeInto(dir, `origin/${branch}`, wt.repo);
      if (!caught.ok) throw new Error(`the worktree could not take origin/${branch}: ${caught.error}`);
      const merged = await mergeInto(dir, `origin/${base}`, wt.repo);
      if (merged.ok) {
        await git(['push', 'origin', `HEAD:${branch}`], dir, { auth: true, timeout: FETCH_TIMEOUT_MS });
        this.noteConflict(step, { key, base, files: [], status: 'resolved_git' });
        return true;
      }
      files = merged.files;
      if (!files.length) throw new Error(merged.error || 'the merge failed');
    } catch (e) {
      // git itself failed, not a conflict (no network, a refused push, the worktree not recreated): no agent and no
      // question for it; the next read tries again (the phase is not one conflictStep skips)
      this.prConflict = { key, phase: 'retry', files: [] };
      this.emitEvent('log', { level: 'warn', step_id: step.id, message: `conflict with ${base}: git could not bring it in (${String(e?.message || e).split('\n')[0]}); tried again at the next read` });
      return false;
    }
    this.prConflict.files = files;
    return this.askConflict(step, { key, base, branch, files, dir, ask: false });
  },

  // #667: a developer turn, then the question while it did not resolve it (`ask`: the question first) → true, or
  // throws 'Cancelled' when the owner stops the run. The engine gives the developer MAX_CONFLICT_TURNS turns per
  // monitor (prConflictTurns, seeded after a restart); past them it asks first. "Resolve again" is one more turn
  // only from a person: an automatic answer (scripts/run.js --auto-approve, a gate's timeout) leaves it to the owner.
  async askConflict(step, { key, base, branch, files, dir, ask }) {
    /** @type {false | 'engine' | 'owner'} the owner's "Resolve again" is a turn past the cap too */
    let turn = ask ? false : 'engine';
    for (;;) {
      if (turn === 'engine' && (this.prConflictTurns || 0) >= MAX_CONFLICT_TURNS) {
        turn = false;
        this.emitEvent('log', { level: 'warn', step_id: step.id, message: `conflict with ${base}: the developer already had ${MAX_CONFLICT_TURNS} turns on this PR's conflicts; asking you without another one` });
      }
      if (turn && (await this.conflictTurn(step, { base, branch, files, dir }))) {
        this.noteConflict(step, { key, base, files, status: 'resolved_developer' });
        return true;
      }
      this.noteConflict(step, { key, base, files, status: 'asked' });
      const { answer, by } = await this.requestApproval(conflictGate(step.id, { base, branch, files, url: this.prMonitorUrl || '' }));
      if (answer === 'again' && !AUTOMATIC.includes(by)) {
        turn = 'owner';
        continue;
      }
      if (answer === 'again') this.emitEvent('log', { level: 'warn', step_id: step.id, message: `conflict with ${base}: an automatic "Resolve again" (${by}) gives the developer no other turn; you resolve it` });
      if (answer === 'mine' || answer === 'again') {
        this.noteConflict(step, { key, base, files, status: 'mine' });
        return true;
      }
      this.noteConflict(step, { key, base, files, status: 'stopped' });
      this.stop?.();
      throw new Error('Cancelled');
    }
  },

  // #667: `git fetch origin <base>` into origin/<base> (the platform's credentials)
  async fetchBase(dir, base, extra = []) {
    await git(['fetch', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`, ...extra], dir, { auth: true, timeout: FETCH_TIMEOUT_MS });
  },

  // #667: one turn of the pr_monitor's delegate agent (the developer) → whether the pushed branch now contains the base
  async conflictTurn(step, { base, branch, files, dir }) {
    const delegate = (step.transitions || []).find((/** @type {any} */ t) => t.delegate)?.delegate;
    const agent = (delegate?.agent ? render(delegate.agent, this.ctx).trim() : '') || 'developer';
    const listed = files.length ? files.map((f) => `- ${f}`).join('\n') : '- (git did not list them: run the merge to see them)';
    const prompt = [
      `The pull/merge request ${this.prMonitorUrl || ''} of this run has a merge conflict with its base branch \`${base}\`, which git could not resolve by itself. The files in conflict:`,
      listed,
      '',
      `Work on the run's branch \`${branch}\` (if the worktree is not on it: \`git fetch origin ${branch}\` and check it out). Bring the base in with a merge, never a rebase: \`git fetch origin ${base}\` then \`git merge origin/${base}\`. Resolve each conflict keeping what both sides meant, check it with a focused test (only the tests that cover the files, never the whole suite), commit the merge, then push it (\`git push origin HEAD:${branch}\`; never force-push).`,
      'Do not reply on the pull request. Report the merge commit; if you could not resolve it, say why, abort the merge (`git merge --abort`) and push nothing.',
    ].join('\n');
    // the base's tip this turn brings in, read before it: a base that moves during the turn (another PR merged) does
    // not make a pushed merge look unresolved
    let baseTip = '';
    try {
      await this.fetchBase(dir, base);
      baseTip = String(await git(['rev-parse', `origin/${base}`], dir) || '').trim();
    } catch (e) {
      this.emitEvent('log', { level: 'warn', step_id: step.id, message: `conflict with ${base}: could not read origin/${base} before the developer's turn (${String(e?.message || e).split('\n')[0]})` });
    }
    this.prConflictTurns = (this.prConflictTurns || 0) + 1;
    this.lastDelegation = null;
    try {
      this.emitEvent('log', { level: 'info', step_id: step.id, message: `${step.id} delegated to ${agent}: conflict with ${base} in ${files.join(', ') || 'the branch'}` });
      const res = await this.sendToAgent(agent, prompt, { stepId: `${step.id}:delegate` });
      this.lastDelegation = { agent, text: res?.text || '', usage: res?.usage || null };
    } catch (e) {
      if (this.abort?.signal?.aborted) throw e;
      this.emitEvent('log', { level: 'warn', step_id: step.id, message: `conflict with ${base}: the ${agent} turn failed (${String(e?.message || e).split('\n')[0]})` });
    } finally {
      await this.stopWorktreeProcesses?.(`${step.id} conflict with ${base}`);
    }
    try {
      await git(['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`, ...(baseTip ? [] : [`+refs/heads/${base}:refs/remotes/origin/${base}`])], dir, { auth: true, timeout: FETCH_TIMEOUT_MS });
    } catch (e) {
      this.emitEvent('log', { level: 'warn', step_id: step.id, message: `conflict with ${base}: could not read the pushed origin/${branch} after the developer's turn (${String(e?.message || e).split('\n')[0]}); counted as not resolved` });
      return false;
    }
    try {
      await git(['merge-base', '--is-ancestor', baseTip || `origin/${base}`, `origin/${branch}`], dir);
      return true;
    } catch {
      return false;
    }
  },

  // #667: the outcome on the run's timeline (a log line) and as `pr.conflict` (prMonitorSeed after a restart)
  noteConflict(step, { key, base, files, status }) {
    this.prConflict = { key, phase: status, files };
    const where = `conflict with ${base}${files.length ? ` in ${files.join(', ')}` : ''}`;
    const said = {
      resolved_git: `${where}, resolved by git: the base was merged into the branch and pushed; the checks run again`,
      resolved_developer: `${where}, resolved by the developer: the merge was pushed; the checks run again`,
      asked: `${where}, asked you: the developer could not resolve it`,
      mine: `${where}: you resolve it; the run keeps waiting for the merge`,
      stopped: `${where}: the run stops, its branch as it was`,
    }[status];
    this.emitEvent('pr.conflict', { step_id: step.id, url: this.prMonitorUrl || null, status, base, files, key, turns: this.prConflictTurns || 0 });
    this.emitEvent('log', { level: status === 'asked' ? 'warn' : 'info', step_id: step.id, message: said });
  },
};

// #667: the question when the developer did not resolve the conflict (#438 shape, like gate-shape.js stackedGate)
function conflictGate(stepId, { base, branch, files, url }) {
  const t = I18n.t;
  const list = files.join(', ') || '(unknown files)';
  return {
    id: `${stepId}:conflict`,
    raw: true,
    message: `The pull/merge request ${url} has a conflict with ${base} in ${list} that neither git nor the developer resolved.\n\nResolve again (one more developer turn), resolve it yourself on ${branch} (the run keeps waiting for the merge), or stop the run (its branch stays as it is).`,
    choices: [
      { id: 'again', label: t('engine.conflict_again') },
      { id: 'mine', label: t('engine.conflict_mine') },
      { id: 'stop', label: t('engine.gate_stop_label') },
    ],
    shape: {
      what: t('engine.conflict_what', { base }),
      recommend: { option: 'mine', reason: t('engine.conflict_recommend') },
      options: [
        { id: 'again', consequence: t('engine.conflict_again_help') },
        { id: 'mine', consequence: t('engine.conflict_mine_help', { branch }) },
        { id: 'stop', consequence: t('engine.gate_stop_help') },
      ],
      details: [url, ...files].filter(Boolean),
    },
  };
}

module.exports = {
  conflictGate,
  MAX_CONFLICT_TURNS,
  prConflictMethods,
};
