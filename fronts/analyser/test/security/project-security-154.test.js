// #154: the Security tab of a project's page (fronts/analyser/views/project/project-security.js, its markup in
// project-security-view.js) and the Summary's Security card (project-summary.js), on the real page
// (packages/ui-kit/test/renderer-app-harness.js) read through ./project-page-helpers.js; the service is the fake
// one of ./project-security-helpers.js (the engine's own rows and findings). What the tab does on a click is
// project-security-actions-154.test.js (a mini DOM: the page harness's elements hold no children).
// - before any run: a card per tool that applies with its state, Run or Install (the command in
//   data-run-command), the later phases as "soon", no findings card and no count on the sidebar's Security item (#985);
// - after a run: the count on that item, the tiles per severity, a row per finding with its CVSS, its id, its fixed
//   version and its tools, a secret by its place and never a value;
// - the Summary's Security card: how many tools apply before a run, then the counts and the worst findings.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const H = require('@craftorio/ui-kit/test/page-pieces');
const { loadProjectPage, region, sidebarCount } = require('../project-page-helpers');
const { demoState, service } = require('./project-security-helpers');

const PROJECTS = [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/one', folder: 'C:/work/one', exists: true, isGit: true, defaultWorkflow: 'feature.yaml' }];

const apiOf = (security) => ({
  listProjects: async () => PROJECTS,
  getSettings: async () => ({ lastProject: 'p1' }),
  listProjectRuns: async () => ({ runs: [], project: PROJECTS[0], local: null }),
  getBacklog: async () => ({ platform: 'github', syncedAt: '2026-10-01T00:00:00Z', issues: [], epics: [] }),
  getRepositoryPerformance: async () => ({ project: { isGit: true }, files: [], conflicts: [] }),
  envDetails: async () => [],
  architectureFacts: async () => ({ state: 'ok', model: null }),
  architectureReport: async () => ({ report: null, findings: [], gone: [] }),
  listArchitectureReports: async () => [],
  architectureEstimate: async () => ({ estimate: null }),
  listSeeds: async () => [],
  ...security.api,
});
const page = (security) => loadApp({ storage: { 'craftorio.currentProject': 'p1' }, api: apiOf(security) });

async function openTab(opts, tab = 'security') {
  const app = page(service(opts));
  await app.boot();
  app.run(`openProjectView('p1', { tab: '${tab}' })`);
  await app.settle(20);
  return app;
}
const section = (app) => region(app, 'security-section');
const all = (app, testid) => H.findAll(section(app), (e) => e.attrs['data-testid'] === testid);
const one = (app, testid) => all(app, testid)[0] || null;
const text = (el) => H.visibleText(el?.inner || '');
const findings = (app) => all(app, 'security-finding');
const findingOf = (app, target) => findings(app).find((f) => text(f).includes(target));
const inside = (el, testid) => H.findEl(el.inner, (e) => e.attrs['data-testid'] === testid);
// the count on the sidebar's Security item, the page opened on `tab` (the mini DOM: real menu items)
const menuCount = async (opts, tab) => sidebarCount(await loadProjectPage({ api: apiOf(service(opts)), tab }), 'security')?.text ?? null;

test('#154 before any run: a card per tool that applies, the later phases as soon, no findings', async () => {
  const app = await openTab({ missing: 'osv-scanner' });
  // #155: Semgrep (index.js) and Trivy (the Dockerfile) run since phase 2; OpenSSF Scorecard (phase 3) is still coming
  assert.match(text(one(app, 'security-lead')), /6 tools fit this project/);
  const states = Object.fromEntries(['npm-audit', 'osv-scanner', 'gitleaks', 'platform-alerts', 'semgrep', 'trivy', 'scorecard'].map((id) => [id, one(app, `security-tool-${id}`)?.attrs['data-state']]));
  assert.deepEqual(states, { 'npm-audit': 'never', 'osv-scanner': 'not_installed', gitleaks: 'never', 'platform-alerts': 'never', semgrep: 'never', trivy: 'never', scorecard: 'soon' });
  assert.match(text(one(app, 'security-tool-npm-audit')), /Never run.*Suggested by package-lock\.json/s);
  assert.equal(one(app, 'security-install-osv-scanner').attrs['data-run-command'], 'brew install osv-scanner', 'the install runs behind the run-command confirmation');
  assert.equal(one(app, 'security-run-osv-scanner'), null, 'a missing tool has no Run');
  assert.match(text(one(app, 'security-not-applicable')), /Electronegativity/);
  assert.equal(one(app, 'security-findings'), null);
  assert.equal(await menuCount({ missing: 'osv-scanner' }, 'security'), null, 'no count before a run');
});

test('#154 after a run: the tiles per severity and a row per finding', async () => {
  const app = await openTab({ state: demoState() });
  assert.deepEqual(['critical', 'high', 'medium', 'low'].map((s) => text(one(app, `security-tile-${s}`)).replace(/\D/g, '')), ['1', '3', '2', '1']);
  assert.equal(findings(app).length, 7);
  const minimist = findingOf(app, 'minimist 1.2.5');
  assert.deepEqual([minimist.attrs['data-severity'], minimist.attrs['data-state']], ['critical', 'new']);
  assert.match(text(minimist), /9\.8\s*CVSS/);
  assert.match(text(minimist), /CVE-2021-44906.*Fixed in 1\.2\.6/s);
  assert.equal(text(inside(minimist, 'security-finding-tools')), 'npm audit · OSV-Scanner · GitHub alerts');
  assert.ok(inside(minimist, 'security-create-issue') && inside(minimist, 'security-create-issue-prioritize'), 'Create issue and Create issue and prioritize');
  assert.match(text(findingOf(app, 'config/payments.js:14')), /Secret in the git history/);
  assert.match(text(one(app, 'security-tools-summary')), /6 available for this project · 4 up to date/, '#155: Semgrep and Trivy run too');
  assert.match(text(one(app, 'security-create-issues')), /Create issues \(6\)/, 'one issue per shared fix');
});

test('#154 the Summary\'s Security card: how many tools apply before a run, then the counts and the worst findings', async () => {
  const cardOf = (app) => text(H.findEl(region(app, 'project-overview'), (e) => e.attrs['data-testid'] === 'project-summary-security'));
  assert.match(cardOf(await openTab({}, 'summary')), /6 tools fit this project\. Run them in Security\./);
  const after = await openTab({ state: demoState() }, 'summary');
  assert.match(cardOf(after), /1 critical.*3 high.*2 medium.*1 low/s);
  assert.match(cardOf(after), /minimist 1\.2\.5/);
  assert.match(cardOf(after), /7 new/);
});

test('#154 #985 after a run the sidebar\'s Security item has the count of open findings, read by the Security screen or by the Summary', async () => {
  assert.equal(await menuCount({ state: demoState() }, 'security'), '7', 'the Security screen\'s read');
  assert.equal(await menuCount({ state: demoState() }, 'summary'), '7', 'the Summary\'s read');
});
