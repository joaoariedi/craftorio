// @ts-check
// A run's base branch, without git (#394/#395/#444): whether a name is a branch name git would accept
// (validBranchName), the refs a branch base resolves to, in order (baseRefCandidates), and the first of them a
// checkout knows (knownBaseRef, its git given by the caller). worktree.js resolveBaseRef (the worktree's start, the
// dependency check), affected-tests.js changedFiles (the suite's changed files) and project-pages.js visualImpact
// (#1100) read the same order. Kept free of other engine modules: scripts/test.js loads affected-tests.js.

'use strict';

// A branch name git would accept (git check-ref-format --branch rules): the base comes from the
// run's inputs (base_branch), and one starting with `-` would reach `git fetch origin <base>` as an
// option (`--upload-pack=<program>` runs a program, SEC-23). #611: the rule lives in
// packages/shared/project-branches.js, shared with the Start panel.
const { validBranchName } = require('@craftorio/shared/project-branches');

// origin/<base> then the local <base> for a remote run, the local <base> then origin/<base> for a local one;
// [] for no valid branch name
/** @param {string | null | undefined} base @param {{ remote?: boolean }} [opts] @returns {string[]} */
function baseRefCandidates(base, { remote = true } = {}) {
  if (!base || !validBranchName(base)) return [];
  return remote ? [`origin/${base}`, base] : [base, `origin/${base}`];
}

// #444: the ref a base resolves to, as the run's worktree started from it: HEAD as it is, else the first of
// baseRefCandidates that `known` (a commit by that name in the checkout, the caller's git) accepts, else the base
// itself when known (a commit, HEAD^1); null when nothing resolves. affected-tests.js (the suite's changed files)
// and project-pages.js visualImpact (#1100) read the change from it.
/** @param {string | null | undefined} base @param {(ref: string) => boolean} known @param {{ remote?: boolean }} [opts] @returns {string | null} */
function knownBaseRef(base, known, { remote = true } = {}) {
  if (!base) return null;
  if (base === 'HEAD') return base;
  return baseRefCandidates(base, { remote }).find(known) || (known(base) ? base : null);
}

/** Latest recorded base, including across a worktree recreation. HEAD is pinned to its saved commit.
 * @param {any[]} events @param {any} ready */
function effectiveWorktreeBase(events, ready) {
  const saved = events.findLast((e) => e.type === 'worktree.rebased' && e.base_commit) || ready;
  const ref = saved?.base_ref || (saved?.ref === 'HEAD' && !saved.reused ? 'HEAD' : null);
  const commit = saved?.base_commit || (ref === 'HEAD' ? saved?.commit : null);
  return { ref: ref === 'HEAD' ? commit : ref, commit };
}

module.exports = {
  baseRefCandidates,
  effectiveWorktreeBase,
  knownBaseRef,
  validBranchName,
};
