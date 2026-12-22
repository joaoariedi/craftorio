// #613 a version going up by pull request (Remote/Fork mode, a team working by pull request) waits for the team's
// approval: a wait, not a failure ("waiting for the team to approve the version", with the platform's link), the merge
// is detected by itself and the tag put, and a closed/refused pull request is asked about. Its description tells what
// goes up: the changes and issues since production, and the test counts. Links come from the platform (the
// openPullRequest answer: the platform CLI's output), never from a model's answer. GitHub and GitLab.
// Acceptance tests, written first, on a real clone with a bare origin (env-branches-helpers.js); the platform is the
// injected openPullRequest (the system boundary: gh pr create / glab mr create).
//
// Contract (the seams these tests assume):
// - release-production.js shipVersion({ repo, base, production, tag, expect, remote: true, landing: 'pull_request',
//   openPullRequest, tests?, language? }) RESOLVES (no longer rejects with code pull_request) with
//   { waiting: 'pull_request', url: <the URL openPullRequest returned>, landed: false, tagged: false }; origin/<base> is
//   the tested commit, production and the tag untouched.
// - openPullRequest receives `body`: the commit subjects origin/<production>..tested, the issues they close (#n) and
//   the test counts given in `tests` ({ unit: { passed, failed }, e2e: { passed, failed } }), in `language` (default en).
// - Once the team merged it, shipVersion again (remote: true) only tags the merge: { resumed: true }.
// - release.yaml: a step of type pr_monitor reached from a ship transition (the wait); its `target:` reads no agent's
//   output (steps.<agent step>); `output.state == 'merged'` → a transition with `ship:` (puts the tag);
//   `output.state == 'closed'` → a human_approval step (asked, not ended).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { commit } = require('../worktree-helpers');
const { twoBranchRepo, remoteHead, remoteTag, git } = require('./env-branches-helpers');
const { prepareWorktree } = require('../../engine/worktree');

const ROOT = path.join(__dirname, '..', '..', '..', '..');

function onWorkClosing(f, file, subject, issue) {
  git(f.repo, 'checkout', '-q', f.work);
  fs.writeFileSync(path.join(f.repo, file), `${file}\n`);
  git(f.repo, 'add', file);
  git(f.repo, 'commit', '-q', '-m', subject, '-m', `Closes #${issue}`);
  git(f.repo, 'push', '-q', 'origin', f.work);
}

// develop with two changes, then a merge on the remote the local develop does not have, then the version commit made
// in the run's copy of origin/develop: the tested sha
async function remoteVersion(f) {
  onWorkClosing(f, 'cart.txt', 'feat: cart', 12);
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.work, `origin/${f.work}`);
  onWorkOther(f, 'totals.txt', 'fix: totals', 13);
  const dir = path.join(f.tmp, 'worktrees', 'pr-613');
  await prepareWorktree({ repo: f.repo, base: f.work, dir, remote: true });
  return commit(dir, 'VERSION', '1.1.0\n', 'chore: version 1.1.0');
}
function onWorkOther(f, file, subject, issue) {
  fs.writeFileSync(path.join(f.other, file), `${file}\n`);
  git(f.other, 'add', file);
  git(f.other, 'commit', '-q', '-m', subject, '-m', `Closes #${issue}`);
  git(f.other, 'push', '-q', 'origin', `${f.work}:${f.work}`);
}

// the team merges the version's pull request on the platform
function mergePullRequest(f) {
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.production, `origin/${f.production}`);
  git(f.other, 'merge', '-q', '--no-ff', '-m', `Merge pull request #9 from ${f.work}`, `origin/${f.work}`);
  git(f.other, 'push', '-q', 'origin', `${f.production}:${f.production}`);
  return git(f.other, 'rev-parse', 'HEAD');
}

const PLATFORMS = [['GitHub', 'https://github.com/o/r/pull/9'], ['GitLab', 'https://gitlab.com/g/r/-/merge_requests/9']];

for (const [platform, url] of PLATFORMS) {
  test(`#613 (${platform}) a version by pull request waits for the team's approval with the platform's link; nothing tagged`, async (t) => {
    const { shipVersion } = require('../../domains/releases/release-production');
    const f = twoBranchRepo(t);
    if (!f) return;
    const mainBefore = remoteHead(f, 'main');
    const tested = await remoteVersion(f);
    const asked = [];
    const openPullRequest = async (o) => { asked.push(`${o.head}->${o.base}`); return { url }; };
    const out = await shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.1.0', expect: tested, remote: true, landing: 'pull_request', openPullRequest });
    assert.deepEqual({ waiting: out.waiting, url: out.url, landed: out.landed, tagged: out.tagged }, { waiting: 'pull_request', url, landed: false, tagged: false });
    assert.deepEqual(asked, ['develop->main']);
    assert.equal(remoteHead(f, 'develop'), tested, 'the tested commit is on origin/develop for the pull request');
    assert.equal(remoteHead(f, 'main'), mainBefore, 'production waits for the approval');
    assert.equal(remoteTag(f, 'v1.1.0'), '');
  });
}

test('#613 the release pull request\'s description tells the changes, their issues and the test counts', async (t) => {
  const { shipVersion } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  const tested = await remoteVersion(f);
  let body = null;
  const openPullRequest = async (o) => { body = String(o.body || ''); return { url: 'https://github.com/o/r/pull/9' }; };
  const tests = { unit: { passed: 120, failed: 0 }, e2e: { passed: 8, failed: 0 } };
  await shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.1.0', expect: tested, remote: true, landing: 'pull_request', openPullRequest, tests, language: 'en' })
    .catch(() => null);
  assert.ok(body, 'the pull request was opened with a description');
  assert.match(body, /feat: cart/);
  assert.match(body, /fix: totals/);
  assert.match(body, /#12\b/);
  assert.match(body, /#13\b/);
  assert.match(body, /\b120\b/);
  assert.match(body, /\b8\b/);
});

test('#613 once the team merged the version\'s pull request, Ship again only puts the tag, on the merge', async (t) => {
  const { shipVersion } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  const tested = await remoteVersion(f);
  const openPullRequest = async () => ({ url: 'https://github.com/o/r/pull/9' });
  const args = { repo: f.repo, base: 'develop', production: 'main', tag: 'v1.1.0', expect: tested, remote: true, landing: 'pull_request', openPullRequest };
  await shipVersion(args).catch(() => null);
  const merge = mergePullRequest(f);
  const out = await shipVersion(args);
  assert.equal(out.resumed, true);
  assert.equal(remoteHead(f, 'main'), merge);
  assert.equal(remoteTag(f, 'v1.1.0'), merge);
});

// the team pushes to the work branch from the other clone (it may be on production after mergePullRequest)
function teamPushesToWork(f, file, subject, issue) {
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.work, `origin/${f.work}`);
  onWorkOther(f, file, subject, issue);
}

test('#613 the work branch moved while the version waited and its pull request merged both: Ship again says production got untested changes, tags nothing, opens nothing', async (t) => {
  const { shipVersion } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  const tested = await remoteVersion(f);
  const asked = [];
  const openPullRequest = async (o) => { asked.push(`${o.head}->${o.base}`); return { url: 'https://github.com/o/r/pull/9' }; };
  const args = { repo: f.repo, base: 'develop', production: 'main', tag: 'v1.1.0', expect: tested, remote: true, landing: 'pull_request', openPullRequest };
  const first = await shipVersion(args);
  assert.equal(first.waiting, 'pull_request');
  teamPushesToWork(f, 'untested.txt', 'feat: untested', 14);
  const developBefore = remoteHead(f, 'develop');
  const merge = mergePullRequest(f);
  await assert.rejects(shipVersion({ ...args, resumed: true }), (e) => {
    assert.equal(e.code, 'landed_with_more');
    assert.match(e.message, /feat: untested/);
    assert.deepEqual((e.commits || []).map((c) => c.subject).filter((s) => /untested/.test(s)), ['feat: untested']);
    return true;
  });
  assert.equal(remoteTag(f, 'v1.1.0'), '', 'nothing tagged');
  assert.equal(remoteHead(f, 'main'), merge, 'production as the team left it');
  assert.equal(remoteHead(f, 'develop'), developBefore, 'the work branch not pushed');
  assert.equal(remoteHead(f, 'release/v1.1.0'), '', 'no release branch pushed');
  assert.deepEqual(asked, ['develop->main'], 'no second pull request');
});

test('#613 a second version whose pull request was closed: Try again (resumed) opens it again, although production sits on the first version\'s merge', async (t) => {
  const { shipVersion } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  // v1.1.0 goes up by pull request and is tagged on its merge (a merge commit the work branch has not)
  const first = await remoteVersion(f);
  const openPullRequest = async () => ({ url: 'https://github.com/o/r/pull/9' });
  const v1 = { repo: f.repo, base: 'develop', production: 'main', tag: 'v1.1.0', expect: first, remote: true, landing: 'pull_request', openPullRequest };
  await shipVersion(v1);
  const merge1 = mergePullRequest(f);
  await shipVersion({ ...v1, resumed: true });
  assert.equal(remoteTag(f, 'v1.1.0'), merge1);
  // v1.2.0: one more change on develop, the version made in a new copy of origin/develop
  teamPushesToWork(f, 'pay.txt', 'feat: pay', 15);
  const dir = path.join(f.tmp, 'worktrees', 'pr-613-v2');
  await prepareWorktree({ repo: f.repo, base: f.work, dir, remote: true });
  const tested = commit(dir, 'VERSION', '1.2.0\n', 'chore: version 1.2.0');
  const asked = [];
  const reopen = async (o) => { asked.push(`${o.head}->${o.base}`); return { url: 'https://github.com/o/r/pull/10' }; };
  const v2 = { repo: f.repo, base: 'develop', production: 'main', tag: 'v1.2.0', expect: tested, remote: true, landing: 'pull_request', openPullRequest: reopen };
  const out = await shipVersion(v2);
  assert.equal(out.waiting, 'pull_request');
  // the team closed the pull request without merging; the owner presses Try again (the run still waits: resumed)
  const again = await shipVersion({ ...v2, resumed: true });
  assert.deepEqual({ waiting: again.waiting, url: again.url, tagged: again.tagged }, { waiting: 'pull_request', url: 'https://github.com/o/r/pull/10', tagged: false });
  assert.equal(asked.length, 2, 'the pull request is opened again');
  assert.equal(remoteHead(f, 'main'), merge1, 'production untouched');
  assert.equal(remoteTag(f, 'v1.2.0'), '');
});

test('#613 release.yaml waits for the release pull request (pr_monitor): merged puts the tag, closed is asked about', () => {
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, 'workflows', 'release.yaml'), 'utf8'));
  const step = (id) => wf.steps.find((s) => s.id === id);
  const monitors = wf.steps.filter((s) => s.type === 'pr_monitor');
  const fromShip = ['ship', 'ship_failed'].flatMap((id) => step(id).transitions.map((tr) => tr.goto));
  const wait = monitors.find((s) => fromShip.includes(s.id));
  assert.ok(wait, `a pr_monitor step reached from Ship (pr_monitor steps: ${monitors.map((s) => s.id).join(', ') || 'none'})`);
  const agentSteps = wf.steps.filter((s) => s.agent).map((s) => s.id);
  for (const id of agentSteps) assert.doesNotMatch(String(wait.target), new RegExp(`steps\\.${id}\\.`), `the link is the platform's, not ${id}'s answer`);
  const merged = wait.transitions.find((tr) => /output\.state == 'merged'/.test(String(tr.when)));
  assert.ok(merged?.ship, 'merged: the tag is put (a ship: transition)');
  const closed = wait.transitions.find((tr) => /output\.state == 'closed'/.test(String(tr.when)));
  assert.ok(closed, 'a transition for a closed pull request');
  assert.equal(step(closed.goto)?.type, 'human_approval', 'a closed or refused pull request is asked about');
});

test('#846 a release request describes the tested version in the repository language', async (t) => {
  const { shipRemoteRelease } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  await remoteVersion(f);
  const dir = path.join(f.tmp, 'worktrees', 'pr-613');
  commit(dir, 'CHANGELOG.md', '# Changelog\n\n## [1.1.0]\n\n- The weekly report is on the side menu.\n', 'docs: write release notes');
  const tested = commit(dir, 'CHANGELOG.pt-BR.md', [
    '# Histórico', '', '## [1.1.0] - 2026-12-14', '',
    '### Adicionado', '- Relatórios semanais no menu lateral.', '',
    '## [1.0.0]', '', '- Versão anterior.',
  ].join('\n'), 'docs: translate the release notes');
  fs.writeFileSync(path.join(f.repo, 'CHANGELOG.pt-BR.md'), 'Edit outside the tested commit.\n');
  const template = '## Descrição do pacote\n\n## Testes do projeto\n\n- [ ] Conferência manual\n';
  fs.writeFileSync(path.join(f.repo, 'pull_request_template.md'), template);
  const asked = [];
  const openPullRequest = async (o) => { asked.push(o); return { url: 'https://github.com/o/r/pull/9' }; };
  await shipRemoteRelease({
    repo: f.repo, base: f.work, tag: 'v1.1.0', expect: tested, landing: 'pull_request',
    openPullRequest, tests: { unit: { passed: 33, failed: 0 } }, language: 'pt-BR',
  });
  assert.equal(asked.length, 1);
  const [{ body }] = asked;
  assert.match(body, /^## Descrição do pacote\n\n- Relatórios semanais no menu lateral\./);
  assert.match(body, /## Testes do projeto\n\n- unit: 33 passaram, 0 falharam/);
  assert.doesNotMatch(body, /Consulte as checagens deste PR\/MR/);
  assert.match(body, /- \[ \] Conferência manual/);
  assert.doesNotMatch(body, /Versão anterior|Edit outside|The weekly report|Closes #/);
  assert.equal(fs.readFileSync(path.join(f.repo, 'pull_request_template.md'), 'utf8'), template);
  assert.equal(remoteTag(f, 'v1.1.0'), '');
});

test('#846 a version description only points to checks when its tested CI files support them', async (t) => {
  const { releaseBody } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  const file = '.github/workflows/test.yml';
  fs.mkdirSync(path.join(f.repo, '.github', 'workflows'), { recursive: true });
  const tagOnly = 'on:\n  push:\n    tags: ["v*"]\n';
  const withoutPrCi = commit(f.repo, file, tagOnly, 'ci: test version tags');
  const args = {
    repo: f.repo, tag: 'v1.1.0', branch: 'release/v1.1.0', base: f.production,
    commits: [], issues: [], tests: { unit: { passed: 33, failed: 0 } },
  };
  const noChecks = await releaseBody({ ...args, commit: withoutPrCi });
  assert.match(noChecks, /unit: 33 passed, 0 failed/);
  assert.doesNotMatch(noChecks, /CI checks|See this request’s checks/);

  const withPrCi = commit(f.repo, file, 'on: pull_request\n', 'ci: test pull requests');
  assert.match(await releaseBody({ ...args, commit: withPrCi }), /See this request’s checks/);
  assert.doesNotMatch(await releaseBody({ ...args, commit: withoutPrCi }), /See this request’s checks/);
});
