// #621 every pull request of a run is a draft until its whole pipeline passed: the platform adapters' commands
// (packages/shared/platforms/github.js, gitlab.js), the auto-merge's decision on a draft (shared/pr-auto-merge.js) and
// the run's PR state words (i18n run_badges.pr_draft). Acceptance tests, written before the code, on the { cli, args }
// each adapter returns (as the #422 / #588 commands).
//
// The interface these tests assume (`t` is the adapter's parseTargetUrl result { host, repo, id }):
//   requestCreateCommand({ head, base, title, body, draft = true }) → { cli, args }
//     a draft by default: GitHub `gh pr create … --draft`, GitLab `glab mr create … --draft`; `draft: false` opens it ready.
//   requestReadyCommand(t) → { cli, args } (new)
//     GitHub: `gh pr ready <n> --repo <host>/<repo>`; GitLab: `glab mr update <iid> --repo https://<host>/<repo> --ready`.
//   draftsUnavailable(message) → boolean (new, as olderCli / issuesDisabled): the platform refused a draft because the
//     repository cannot have one (GitHub: a private repository on the free plan); GitLab always has drafts → false.
const test = require('node:test');
const assert = require('node:assert/strict');

const github = () => require('../platforms/github');
const gitlab = () => require('../platforms/gitlab');
const autoMerge = () => require('../pr-auto-merge');

const GH = () => github().parseTargetUrl('https://github.com/acme/app/pull/42');
const GL = () => gitlab().parseTargetUrl('https://gitlab.com/acme/app/-/merge_requests/7');
const has = (c, ...flags) => flags.map((f) => !!c?.args?.includes(f));
const repoArg = (c) => String(c?.args?.[c.args.indexOf('--repo') + 1] ?? '');
const NEW = { head: 'feat/x', base: 'main', title: 'Add x', body: 'Adds x' };

// ---- opened as a draft -----------------------------------------------------------------------------
test('#621 GitHub: a pull request is created as a draft by default (gh pr create --draft)', () => {
  const c = github().requestCreateCommand(NEW);
  assert.deepEqual([c.cli, c.args.slice(0, 2).join(' '), ...has(c, '--draft')], ['gh', 'pr create', true]);
});

test('#621 GitLab: a merge request is created as a draft by default (glab mr create --draft)', () => {
  const c = gitlab().requestCreateCommand(NEW);
  assert.deepEqual([c.cli, c.args.slice(0, 2).join(' '), ...has(c, '--draft', '--yes')], ['glab', 'mr create', true, true]);
});

test('#621 GitHub: where a draft does not exist the pull request opens ready (draft: false → no --draft)', () => {
  const c = github().requestCreateCommand({ ...NEW, draft: false });
  assert.deepEqual([c.args.slice(0, 2).join(' '), ...has(c, '--draft')], ['pr create', false]);
});

test('#621 GitLab: draft: false opens the merge request ready (no --draft)', () => {
  const c = gitlab().requestCreateCommand({ ...NEW, draft: false });
  assert.deepEqual([c.args.slice(0, 2).join(' '), ...has(c, '--draft')], ['mr create', false]);
});

// ---- marked ready ----------------------------------------------------------------------------------
test('#621 GitHub: marking the PR ready is gh pr ready <n> --repo host/repo', () => {
  const c = github().requestReadyCommand(GH());
  assert.deepEqual([c.cli, c.args.slice(0, 3).join(' '), repoArg(c), ...has(c, '--undo')], ['gh', 'pr ready 42', 'github.com/acme/app', false]);
});

test('#621 GitLab: marking the MR ready is glab mr update <iid> --repo https://host/repo --ready', () => {
  const c = gitlab().requestReadyCommand(GL());
  assert.deepEqual([c.cli, c.args.slice(0, 3).join(' '), repoArg(c), ...has(c, '--ready', '--draft')], ['glab', 'mr update 7', 'https://gitlab.com/acme/app', true, false]);
});

// ---- no draft on this repository ---------------------------------------------------------------------
test('#621 GitHub: "Draft pull requests are not supported in this repository" means drafts are unavailable', () => {
  const p = github();
  assert.deepEqual(
    [
      p.draftsUnavailable('pull request create failed: GraphQL: Draft pull requests are not supported in this repository. (createPullRequest)'),
      p.draftsUnavailable('Draft pull requests are not supported in this repository.'),
      p.draftsUnavailable('pull request create failed: GraphQL: No commits between main and feat/x (createPullRequest)'),
      p.draftsUnavailable(''),
    ],
    [true, true, false, false],
  );
});

test('#621 GitLab: drafts always exist (draftsUnavailable is false for any message)', () => {
  const p = gitlab();
  assert.deepEqual([p.draftsUnavailable('Draft pull requests are not supported in this repository'), p.draftsUnavailable('403 Forbidden')], [false, false]);
});

// ---- auto-merge waits for "ready" (existing rule, guarded) -----------------------------------------------
const green = (extra = {}) => ({
  state: 'ready', ci: { status: 'passed', failed: [] }, review: { status: 'approved', by: ['bob'] },
  conflicts: { status: 'none' }, comments: { unanswered: 0 }, result: { ready: true, blockers: [] }, ...extra,
});

test('#621 auto-merge: a draft whose checks all passed is not merged (wait), the reason says draft', () => {
  const d = autoMerge().autoMergeDecision(green({ state: 'draft', result: { ready: false, blockers: ['draft'] } }), { enabled: true, method: 'squash' });
  assert.deepEqual([d.action, /draft/i.test(String(d.reason || ''))], ['wait', true]);
});

test('#621 auto-merge: once ready, the project\'s rules apply as today (green → merge)', () => {
  assert.equal(autoMerge().autoMergeDecision(green(), { enabled: true, method: 'squash' }).action, 'merge');
});

test('#621 auto-merge: once ready, a review score under the project\'s bar still waits', () => {
  assert.equal(autoMerge().autoMergeDecision(green(), { enabled: true, method: 'squash', require_review_score: 80, reviewScore: 50 }).action, 'wait');
});

// ---- the words: "draft, testing" then "ready" --------------------------------------------------------
const en = () => require('../i18n/en.json');
const pt = () => require('../i18n/pt-BR.json');

test('#621 i18n: the run\'s draft PR reads "draft, testing" in English', () => {
  const s = String(en()['run_badges.pr_draft'] || '');
  assert.deepEqual([/draft/i.test(s), /testing/i.test(s)], [true, true]);
});

test('#621 i18n: the draft and ready words exist in pt-BR too, translated', () => {
  const words = ['run_badges.pr_draft', 'run_badges.pr_ready'].map((k) => [k, String(pt()[k] || '').trim() !== '', pt()[k] !== en()[k]]);
  assert.deepEqual(words, [['run_badges.pr_draft', true, true], ['run_badges.pr_ready', true, true]]);
});
