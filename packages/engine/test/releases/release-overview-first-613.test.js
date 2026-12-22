// #613 the first version of a two-branch project: releases:overview no longer says "0 commits" / "0 issues" when
// develop has 8 commits main lacks; it counts what goes up (develop's commits not on main, the issues they close).
// Acceptance tests, written first: buildOverview (pure) and the releases:overview channel on a real clone with a bare
// origin (env-branches-helpers.js, test/service/helpers.js makeService).
//
// Contract (the seams these tests assume):
// - release-overview.js buildOverview({ ..., goesUp }): goesUp = { commits: [{ sha, subject }], issues: [{ number,
//   title }] } (what goes up: release-production.js whatGoesUp, with the issues' titles); with no shipped release the
//   indicator `queued` is the number of those issues (value) and of those commits (hintParams.count), and next.goesUp
//   carries them ({ commits: n, issues: [numbers] }).
// - service/areas/releases.js releasesOverview reads goesUp for a two-branch project (work: the release base,
//   production: the project's production branch) and passes it to buildOverview.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { twoBranchRepo, git } = require('./env-branches-helpers');
const { buildOverview } = require('../../domains/releases/release-overview');

const nothingYet = () => ({ projectId: 'p1', candidates: [], run: null, line: null, releases: [], next: { issues: [], commits: 0, runs: [], notes: '' } });
const eight = Array.from({ length: 8 }, (_, i) => ({ sha: String(i + 1).repeat(40).slice(0, 40), subject: `feat: change ${i + 1}` }));

test('#613 buildOverview before the first version counts the 8 commits and 2 issues that go up, not 0', () => {
  const o = buildOverview({ list: nothingYet(), ahead: null, goesUp: { commits: eight, issues: [{ number: 21, title: 'Cart' }, { number: 22, title: 'Totals' }] } });
  const queued = o.kpis.find((k) => k.id === 'queued');
  assert.equal(queued.value, 2);
  assert.equal(queued.hintParams.count, 8);
  assert.deepEqual(o.next.goesUp, { commits: 8, issues: [21, 22] });
});

test('#613 releases:overview of a two-branch project with no version yet counts develop\'s 8 commits main lacks and their issues', async (t) => {
  const { makeService } = require('../service/helpers');
  const f = twoBranchRepo(t);
  if (!f) return;
  git(f.repo, 'checkout', '-q', 'develop');
  for (let i = 1; i <= 8; i++) {
    fs.writeFileSync(path.join(f.repo, `c${i}.txt`), `${i}\n`);
    git(f.repo, 'add', `c${i}.txt`);
    git(f.repo, 'commit', '-q', '-m', `feat: change ${i}`, '-m', i === 3 ? 'Closes #21' : i === 6 ? 'Closes #22' : 'No issue.');
  }
  git(f.repo, 'push', '-q', 'origin', 'develop');
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const p = await api['projects:create']({ name: 'First613', folder: f.repo });
  await api['projects:update']({ id: p.id, patch: { runDefaults: { base_branch: 'develop' }, productionBranch: 'main' } });
  fs.mkdirSync(ws.backlog, { recursive: true });
  const issue = (number, title) => ({ number, title, state: 'open', labels: [], url: `https://github.com/o/r/issues/${number}` });
  fs.writeFileSync(path.join(ws.backlog, `${p.id}.json`), JSON.stringify({ projectId: p.id, platform: 'github', repo: 'https://github.com/o/r', issues: [issue(21, 'Cart'), issue(22, 'Totals')] }));
  const o = await api['releases:overview']({ projectId: p.id });
  const queued = o.kpis.find((k) => k.id === 'queued');
  assert.equal(queued.hintParams.count, 8, 'the commits that go up');
  assert.equal(queued.value, 2, 'the issues they close');
  assert.deepEqual(o.next.goesUp, { commits: 8, issues: [21, 22] });
});
