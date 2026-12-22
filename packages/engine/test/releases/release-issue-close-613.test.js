// #613 an issue delivered into the work branch (a pull request merged into develop, not the default branch) stays
// open on GitHub/GitLab: the platform closes issues only from its default branch. Craftorio closes it, with a comment
// naming the branch and the commit, or leaves it open until the release, per project setting; the default is closed
// at merge. On the default branch the platform does it and Craftorio touches nothing. Acceptance tests, written first;
// the platform CLI is faked (exec: gh / glab), git on a throwaway clone (test/worktree-helpers.js).
//
// Contract (the seam these tests assume):
// - release-production.js closeDeliveredIssues({ repo, branch, defaultBranch, issues: number[], commit, dir, exec,
//   until = 'merge' }) → { closed: [{ number, commit }], already: number[], kept: number[], failed: [], skipped? }:
//   branch === defaultBranch: nothing called, `skipped` says the platform closes them; until 'release': nothing
//   called, the issues in `kept`; else each issue the platform shows open gets a comment naming <branch> and <commit>
//   (gh issue comment --body-file / glab issue note --message), then is closed (gh/glab issue close).
//   The project setting (e.g. project.issueClose: 'merge' | 'release', default 'merge') chooses `until`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fixture, git } = require('../worktree-helpers');

const SHA = 'b'.repeat(40);
const GH_ISSUE = (n, state) => JSON.stringify({ number: n, title: 't', state, labels: [], url: `https://github.com/o/r/issues/${n}`, author: { login: 'a' }, assignees: [], body: '' });
const GL_ISSUE = (n, state) => JSON.stringify({ iid: n, title: 't', state, labels: [], web_url: `https://gitlab.com/g/r/-/issues/${n}`, author: { username: 'a' }, assignees: [], description: '' });

function fakeCli(views = {}) {
  const calls = [];
  const exec = async (cli, args) => {
    calls.push([cli, ...args]);
    if (args[1] === 'view') return views[args[2]];
    return '';
  };
  return { calls, exec };
}

function repoWithOrigin(t, url) {
  const f = fixture(t);
  git(f.repo, 'remote', 'set-url', 'origin', url);
  return f;
}

// the text of the comment call: a --body-file's content, else --body / --message
function commentText(call) {
  const at = (flag) => call.indexOf(flag);
  if (at('--body-file') > 0) return fs.readFileSync(call[at('--body-file') + 1], 'utf8');
  if (at('--body') > 0) return call[at('--body') + 1];
  return call[at('--message') + 1];
}

const close = (o) => require('../../domains/releases/release-production').closeDeliveredIssues(o);

test('#613 (GitHub) an issue delivered into develop is commented with the branch and the commit, then closed', async (t) => {
  const f = repoWithOrigin(t, 'https://github.com/o/r.git');
  const { calls, exec } = fakeCli({ 12: GH_ISSUE(12, 'OPEN') });
  const r = await close({ repo: f.repo, branch: 'develop', defaultBranch: 'main', issues: [12], commit: SHA, dir: path.join(f.tmp, 'issues'), exec });
  assert.deepEqual(r.closed, [{ number: 12, commit: SHA }]);
  assert.deepEqual(calls.map((c) => c.slice(0, 3)), [['gh', 'issue', 'view'], ['gh', 'issue', 'comment'], ['gh', 'issue', 'close']]);
  const text = commentText(calls[1]);
  assert.match(text, /\bdevelop\b/);
  assert.ok(text.includes(SHA), text);
});

test('#613 (GitLab) an issue delivered into develop is noted with the branch and the commit, then closed', async (t) => {
  const f = repoWithOrigin(t, 'git@gitlab.com:g/r.git');
  const { calls, exec } = fakeCli({ 9: GL_ISSUE(9, 'opened') });
  const r = await close({ repo: f.repo, branch: 'develop', defaultBranch: 'main', issues: [9], commit: SHA, dir: path.join(f.tmp, 'issues'), exec });
  assert.deepEqual(r.closed, [{ number: 9, commit: SHA }]);
  assert.deepEqual(calls.map((c) => c.slice(0, 3)), [['glab', 'issue', 'view'], ['glab', 'issue', 'note'], ['glab', 'issue', 'close']]);
  const text = commentText(calls[1]);
  assert.match(text, /\bdevelop\b/);
  assert.ok(text.includes(SHA), text);
});

test('#613 delivered into the default branch: the platform closes it, Craftorio calls nothing', async (t) => {
  const f = repoWithOrigin(t, 'https://github.com/o/r.git');
  const { calls, exec } = fakeCli({ 12: GH_ISSUE(12, 'OPEN') });
  const r = await close({ repo: f.repo, branch: 'main', defaultBranch: 'main', issues: [12], commit: SHA, dir: f.tmp, exec });
  assert.deepEqual(r.closed, []);
  assert.ok(r.skipped, 'says why nothing was closed');
  assert.deepEqual(calls, []);
});

test('#613 a project that keeps issues open until the release: nothing is closed at the merge', async (t) => {
  const f = repoWithOrigin(t, 'https://github.com/o/r.git');
  const { calls, exec } = fakeCli({ 12: GH_ISSUE(12, 'OPEN') });
  const r = await close({ repo: f.repo, branch: 'develop', defaultBranch: 'main', issues: [12], commit: SHA, dir: f.tmp, exec, until: 'release' });
  assert.deepEqual(r.closed, []);
  assert.deepEqual(r.kept, [12]);
  assert.deepEqual(calls, []);
});
