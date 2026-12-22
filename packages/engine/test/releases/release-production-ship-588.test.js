// #588 the Ship of a two-branch project, through release-production.js's public functions on a real clone with a
// bare origin (env-branches-helpers.js): shipVersion (the release workflow's Ship: the local work branch pushed, then
// the same commit up to production, by a merge or a pull request), shipToProduction after a version's pull request
// was merged (a merge commit, a squash) and when production holds a merge with changes of its own, and
// openProductionPullRequest (the platform's CLI is a fake `gh` first on the PATH: no network, no real CLI).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { commit } = require('../worktree-helpers');
const { twoBranchRepo, remoteHead, remoteTag, onWork, onProduction, protect, isAncestor, git } = require('./env-branches-helpers');
const { shipVersion, shipToProduction, openProductionPullRequest } = require('../../domains/releases/release-production');

// a commit on the local work branch, not pushed (what the release run merged and tested); its sha
function localWork(f, file, msg) {
  git(f.repo, 'checkout', '-q', f.work);
  return commit(f.repo, file, `${file}\n`, msg);
}

// someone merges the version's pull request on the platform: a merge commit of origin/<work> into production
function mergePullRequest(f, extra = null) {
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.production, `origin/${f.production}`);
  git(f.other, 'merge', '-q', '--no-ff', '--no-commit', `origin/${f.work}`);
  if (extra) {
    fs.writeFileSync(path.join(f.other, extra), `${extra}\n`);
    git(f.other, 'add', extra);
  }
  git(f.other, 'commit', '-q', '-m', `Merge pull request #1 from ${f.work}`);
  git(f.other, 'push', '-q', 'origin', `${f.production}:${f.production}`);
  return git(f.other, 'rev-parse', 'HEAD');
}

// the same pull request merged with a squash: one commit on what production had, with the work branch's files
function squashPullRequest(f) {
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.production, `origin/${f.production}`);
  git(f.other, 'merge', '-q', '--squash', `origin/${f.work}`);
  git(f.other, 'commit', '-q', '-m', 'Release 1.0.0 (#1)');
  git(f.other, 'push', '-q', 'origin', `${f.production}:${f.production}`);
  return git(f.other, 'rev-parse', 'HEAD');
}

const treeOf = (f, sha) => git(f.origin, 'rev-parse', `${sha}^{tree}`);

test('#588 shipVersion pushes the tested local work commit and takes that same commit up to production, tagged there', async (t) => {
  const f = twoBranchRepo(t, { work: 'hml', production: 'prod' });
  if (!f) return;
  const c = localWork(f, 'feature.txt', 'feat: feature');
  const out = await shipVersion({ repo: f.repo, base: 'hml', production: 'prod', tag: 'v1.0.0', expect: c });
  assert.equal(remoteHead(f, 'hml'), c);
  assert.equal(remoteHead(f, 'prod'), c);
  assert.equal(remoteTag(f, 'v1.0.0'), c);
  assert.equal(out.production, 'prod');
});

test('#588 shipVersion with production changed by hand refuses before the work branch is pushed', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const before = remoteHead(f, 'develop');
  const hand = onProduction(f, 'hand.txt', 'fix: changed by hand');
  const c = localWork(f, 'feature.txt', 'feat: feature');
  await assert.rejects(shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c }), (e) => e.code === 'diverged');
  assert.equal(remoteHead(f, 'develop'), before, 'the work branch was not pushed');
  assert.equal(remoteHead(f, 'main'), hand, 'production as it was');
  assert.equal(remoteTag(f, 'v1.0.0'), '');
});

test('#588 shipVersion with a tag already naming another commit ships nothing', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const old = remoteHead(f, 'main');
  git(f.other, 'tag', 'v1.0.0', old);
  git(f.other, 'push', '-q', 'origin', 'refs/tags/v1.0.0');
  const before = remoteHead(f, 'develop');
  const c = localWork(f, 'feature.txt', 'feat: feature');
  await assert.rejects(shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c }));
  assert.equal(remoteHead(f, 'develop'), before, 'the work branch was not pushed');
  assert.equal(remoteHead(f, 'main'), old);
  assert.equal(remoteTag(f, 'v1.0.0'), old, 'the tag still names its own commit');
});

test('#588 shipVersion by pull request opens it from the work branch to production and stops with its URL, nothing tagged', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const old = remoteHead(f, 'main');
  const c = localWork(f, 'feature.txt', 'feat: feature');
  const asked = [];
  const openPullRequest = async (o) => { asked.push(`${o.head}->${o.base}`); return { url: 'https://github.com/o/r/pull/9' }; };
  await assert.rejects(
    shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c, landing: 'pull_request', openPullRequest }),
    (e) => e.code === 'pull_request' && e.url === 'https://github.com/o/r/pull/9',
  );
  assert.deepEqual(asked, ['develop->main']);
  assert.equal(remoteHead(f, 'develop'), c, 'the work branch is pushed for the pull request');
  assert.equal(remoteHead(f, 'main'), old, 'production waits for the pull request');
  assert.equal(remoteTag(f, 'v1.0.0'), '');
});

test('#621 shipVersion says the version\'s pull request is a draft until its checks pass, or that it opened ready where there are no drafts', async (t) => {
  for (const [more, said, not] of [[{}, /It is a draft until its checks pass/, /no draft pull requests/], [{ drafts_unavailable: true }, /no draft pull requests: it opened ready for review/, /It is a draft/]]) {
    const f = twoBranchRepo(t);
    if (!f) return;
    const c = localWork(f, 'feature.txt', 'feat: feature');
    const openPullRequest = async () => ({ url: 'https://github.com/o/r/pull/9', ...more });
    await assert.rejects(
      shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c, landing: 'pull_request', openPullRequest }),
      (e) => e.code === 'pull_request' && said.test(e.message) && !not.test(e.message),
    );
  }
});

test('#588 shipVersion on a protected production opens the pull request when origin refuses the merge', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  protect(f);
  const old = remoteHead(f, 'main');
  const c = localWork(f, 'feature.txt', 'feat: feature');
  const openPullRequest = async () => ({ url: 'https://github.com/o/r/pull/10' });
  await assert.rejects(
    shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c, openPullRequest }),
    (e) => e.code === 'pull_request' && e.url === 'https://github.com/o/r/pull/10',
  );
  assert.equal(remoteHead(f, 'main'), old);
  assert.equal(remoteTag(f, 'v1.0.0'), '');
});

test('#588 shipVersion again once the version\'s pull request was merged only puts the tag, on the merge', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const c = localWork(f, 'feature.txt', 'feat: feature');
  const openPullRequest = async () => ({ url: 'https://github.com/o/r/pull/9' });
  await assert.rejects(shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c, landing: 'pull_request', openPullRequest }));
  const merge = mergePullRequest(f);
  const out = await shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c, landing: 'pull_request', openPullRequest });
  assert.equal(out.resumed, true);
  assert.equal(remoteHead(f, 'main'), merge, 'production as the pull request left it');
  assert.equal(remoteTag(f, 'v1.0.0'), merge);
});

test('#588 a version whose pull request was squashed counts as landed: only the tag is put, on the squash', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const c = onWork(f, 'feature.txt', 'feat: feature');
  const squash = squashPullRequest(f);
  const out = await shipToProduction({ repo: f.repo, work: 'develop', production: 'main', tag: 'v1.0.0', expect: c });
  assert.equal(out.resumed, true);
  assert.equal(remoteHead(f, 'main'), squash);
  assert.equal(remoteTag(f, 'v1.0.0'), squash);
});

test('#588 the next version after a pull request merge lands as a merge holding exactly the tested files', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  onWork(f, 'one.txt', 'feat: one');
  mergePullRequest(f);
  const c = onWork(f, 'two.txt', 'feat: two');
  const out = await shipToProduction({ repo: f.repo, work: 'develop', production: 'main', tag: 'v1.1.0', expect: c });
  const head = remoteHead(f, 'main');
  assert.equal(out.landed, true);
  assert.equal(isAncestor(f, c, 'main'), true, 'production holds the tested commit');
  assert.equal(treeOf(f, head), treeOf(f, c), 'with exactly its files');
  assert.equal(remoteTag(f, 'v1.1.0'), head, 'the tag on what landed');
});

test('#588 production holding a merge with changes of its own is never merged over', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  onWork(f, 'one.txt', 'feat: one');
  const own = mergePullRequest(f, 'own.txt');
  const c = onWork(f, 'two.txt', 'feat: two');
  await assert.rejects(shipToProduction({ repo: f.repo, work: 'develop', production: 'main', tag: 'v1.1.0', expect: c }), (e) => e.code === 'diverged');
  assert.equal(remoteHead(f, 'main'), own);
  assert.equal(remoteTag(f, 'v1.1.0'), '');
});

test('#588 a restart after the version landed only tags it, even when the work branch moved on since', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const c = onWork(f, 'feature.txt', 'feat: feature');
  git(f.repo, 'push', '-q', 'origin', `${c}:refs/heads/main`);
  onWork(f, 'next.txt', 'feat: next, after the version');
  const out = await shipToProduction({ repo: f.repo, work: 'develop', production: 'main', tag: 'v1.0.0', expect: c });
  assert.equal(out.resumed, true);
  assert.equal(remoteHead(f, 'main'), c);
  assert.equal(remoteTag(f, 'v1.0.0'), c);
});

test('#588 shipVersion restarted after the version landed only tags it, with the local work branch behind origin', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const c = onWork(f, 'feature.txt', 'feat: feature');
  git(f.repo, 'push', '-q', 'origin', `${c}:refs/heads/main`);
  // someone else's work lands on origin's work branch after the version: the workspace clone is not fetched
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', 'develop', 'origin/develop');
  const next = commit(f.other, 'next.txt', 'next\n', 'feat: next, after the version');
  git(f.other, 'push', '-q', 'origin', 'develop:develop');
  const out = await shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.0.0', expect: c });
  assert.equal(out.resumed, true);
  assert.equal(remoteHead(f, 'main'), c, 'production as the first Ship left it');
  assert.equal(remoteTag(f, 'v1.0.0'), c, 'the tag on the version, not on the newer work');
  assert.equal(remoteHead(f, 'develop'), next, 'origin\'s work branch is never moved back');
});

// --- openProductionPullRequest: the platform's CLI answered by a fake gh (not on Windows: a shell script) ---

function repoWithOrigin(t, url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-588-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  git(dir, 'remote', 'add', 'origin', url);
  return dir;
}

let cliDir = null;
let realPath = null;
const fakeGh = (exitCode, output) => {
  fs.writeFileSync(path.join(cliDir, 'gh'), `#!/bin/sh\necho "${output}"\nexit ${exitCode}\n`, { mode: 0o755 });
};
const posix = process.platform !== 'win32';
if (posix) {
  test.before(() => {
    const { resolveCommand } = require('../../engine/providers');
    resolveCommand('sh');
    cliDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-588-'));
    fakeGh(0, '');
    realPath = process.env.PATH;
    process.env.PATH = [cliDir, realPath].join(path.delimiter);
  });
  test.after(() => {
    process.env.PATH = realPath;
    fs.rmSync(cliDir, { recursive: true, force: true });
  });
}

test('#588 openProductionPullRequest with an origin of no known platform says to open it by hand', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  await assert.rejects(openProductionPullRequest({ repo: f.repo, head: 'develop', base: 'main', title: 'Release 1.0.0' }), (e) => e.code === 'pull_request_failed');
});

test('#588 openProductionPullRequest returns the URL the platform\'s CLI printed', { skip: !posix && 'a fake gh is a shell script' }, async (t) => {
  fakeGh(0, 'https://github.com/o/r/pull/21');
  const repo = repoWithOrigin(t, 'https://github.com/o/r.git');
  const out = await openProductionPullRequest({ repo, head: 'develop', base: 'main', title: 'Release 1.0.0' });
  assert.equal(out.url, 'https://github.com/o/r/pull/21');
});

test('#621 openProductionPullRequest opens a draft; where the repository has none it opens ready and says so', { skip: !posix && 'a fake gh is a shell script' }, async (t) => {
  const repo = repoWithOrigin(t, 'https://github.com/o/r.git');
  const calls = path.join(repo, 'calls');
  const open = async (refusal) => {
    fs.writeFileSync(calls, '');
    const onDraft = refusal ? `echo "${refusal}" >&2; exit 1` : ':';
    fs.writeFileSync(path.join(cliDir, 'gh'), `#!/bin/sh\ncase "$*" in\n*--draft*) echo draft >> "${calls}"; ${onDraft};;\n*) echo ready >> "${calls}";;\nesac\necho https://github.com/o/r/pull/21\n`, { mode: 0o755 });
    const out = await openProductionPullRequest({ repo, head: 'develop', base: 'main', title: 'Release 1.0.0' });
    return [out.url, !!out.drafts_unavailable, fs.readFileSync(calls, 'utf8').trim().split('\n')];
  };
  assert.deepEqual(await open(''), ['https://github.com/o/r/pull/21', false, ['draft']]);
  assert.deepEqual(await open('pull request create failed: GraphQL: Draft pull requests are not supported in this repository. (createPullRequest)'), ['https://github.com/o/r/pull/21', true, ['draft', 'ready']]);
});

test('#588 openProductionPullRequest reuses the pull request the CLI says is already open', { skip: !posix && 'a fake gh is a shell script' }, async (t) => {
  fakeGh(1, 'a pull request for branch develop into branch main already exists: https://github.com/o/r/pull/12');
  const repo = repoWithOrigin(t, 'https://github.com/o/r.git');
  const out = await openProductionPullRequest({ repo, head: 'develop', base: 'main', title: 'Release 1.0.0' });
  assert.equal(out.url, 'https://github.com/o/r/pull/12');
});

test('#588 openProductionPullRequest refuses a failed CLI whose only link is not a pull request', { skip: !posix && 'a fake gh is a shell script' }, async (t) => {
  fakeGh(1, 'GraphQL error, see https://docs.github.com/rest/overview');
  const repo = repoWithOrigin(t, 'https://github.com/o/r.git');
  await assert.rejects(openProductionPullRequest({ repo, head: 'develop', base: 'main', title: 'Release 1.0.0' }), (e) => e.code === 'pull_request_failed');
});
