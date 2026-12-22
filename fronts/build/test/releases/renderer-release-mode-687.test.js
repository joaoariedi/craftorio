// #687: the Releases screen says which mode the release will use before Run checks (rl-release-mode: the overview's
// next.mode, the project's runs' mode), so a team working by pull request sees its version will go through one.
// The page is the real one (test/renderer-app-harness.js, as renderer-release-from-500.test.js does).
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../roadmap-status-helpers');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const { buildOverview } = require('../../../../packages/engine/domains/releases/release-overview');

const LIST = {
  projectId: 'p1', candidates: [], run: null, line: null,
  releases: [{ version: '0.2.0', tag: 'v0.2.0', date: '2026-11-20T12:00:00.000Z', issues: [{ number: 100, title: 'Issue 100' }], runs: [], cost: 1 }],
  next: { issues: [{ number: 330, title: 'Fix the alert', labels: ['bug'] }], commits: 1, runs: [], notes: '' },
};

async function modeLine(mode) {
  const overview = buildOverview({ list: LIST, now: Date.parse('2026-12-04T00:00:00.000Z'), base: 'main', mode });
  const app = loadApp({ api: { listReleases: async () => LIST, releasesOverview: async () => overview, startRelease: async () => ({ runId: 'r1' }) } });
  await app.boot();
  app.run("showView('releases')");
  await app.settle(20);
  return H.findEl(String(app.el('#rel-body').innerHTML), (e) => e.attrs['data-testid'] === 'rl-release-mode');
}

test('#687 the Releases screen says the release will run in Remote (by pull request) before Run checks', async () => {
  const line = await modeLine({ mode: 'remote', source: 'repository' });
  assert.ok(line, 'a mode line (data-testid="rl-release-mode")');
  assert.equal(line.attrs['data-mode'], 'remote');
  assert.match(H.visibleText(line.inner), /Remote: Ship opens the version's pull request/);
});

test('#687 a Local project\'s release says Local', async () => {
  assert.equal((await modeLine({ mode: 'local', source: 'default' })).attrs['data-mode'], 'local');
});

test('#687 no mode known (an older engine): no line', async () => {
  assert.equal(await modeLine(null), null);
});
