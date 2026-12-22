// #154: the Security tab's service channels, through makeService (simulation only: no tool is started, the
// recorded outputs of security-demo.js are read; the host's fileIssue stands in for gh/glab). The project is a
// scratch git repository with a package-lock.json, a GitHub repository URL and a synced backlog; the host says the
// repository is private (#158 repoVisibility), so security:createIssue files on the platform.
// - security:tools lists every tool: the phase 1 ones that apply are "never" run, phase 3's "soon" (#155: phase 2 runs),
//   one whose marker the project lacks "not_applicable"; a CLI the E2E hook hides is "not_installed" with its
//   install command or prose; a commit after a run makes its tools stale;
// - security:run merges the tools' results into 7 findings (the same vulnerability named by its tools) and a
//   second run makes them known; a hidden CLI is skipped, the others still run; #600: another workspace opened
//   meanwhile gets none of them;
// - security:createIssue files one issue for the findings the same upgrade fixes, labelled `security`, and
//   never files them twice; with `prioritize` the issue is planned on the roadmap in a "Security" stage;
// - a filed finding whose issue closed is fixed (security:findings);
// - security:acceptRisk keeps a finding out of the counts until security:reopen; an unknown finding is refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { setupWorkspace } = require('@craftorio/engine/domains/workspace/workspace');
const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
const { makeService, gitRepo, roadmapIssue } = require('@craftorio/engine/test/service/helpers');

const CHANNELS = ['security:acceptRisk', 'security:createIssue', 'security:findings', 'security:reopen', 'security:run', 'security:tools'];
const FIRST_ISSUE = 500;
const REPO = 'https://github.com/acme/demo-app';

async function setup(t) {
  const drafts = [];
  let next = FIRST_ISSUE;
  const fileIssue = async (draft) => {
    drafts.push(draft);
    const number = next++;
    return { number, url: `${REPO}/issues/${number}` };
  };
  // #158: a private repository, so a finding is filed on the platform (a public or unknown one goes to the local backlog)
  const { service, api } = makeService(t, { fileIssue, repoVisibility: async () => 'private' });
  const ws = service.workspace();
  await api['settings:set']({ prioritizeMode: 'quick' }); // #161: these tests cover the quick rule, not the Product Owner's queue
  const { dir } = gitRepo(t);
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}\n');
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"demo-app"}\n');
  const p = await api['projects:create']({ name: 'demo', folder: dir, repo: REPO });
  const projectId = p.id;
  const backlogFile = path.join(ws.backlog, `${projectId}.json`);
  const writeBacklog = (issues) => {
    fs.mkdirSync(ws.backlog, { recursive: true });
    fs.writeFileSync(backlogFile, JSON.stringify({ projectId, platform: 'github', repo: REPO, issues }));
  };
  writeBacklog([5, 500, 501, 502].map(roadmapIssue));
  const call = (channel, more = {}) => api[channel]({ projectId, ...more });
  const commit = () => {
    fs.appendFileSync(path.join(dir, 'a.txt'), 'three\n');
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-am', 'third'], { cwd: dir, stdio: 'ignore' });
  };
  return { service, api, ws, dir, projectId, drafts, call, commit, writeBacklog };
}

const rowOf = (out, id) => out.tools.find((r) => r.id === id);
const byPackage = (list, name) => list.filter((f) => f.package === name);
const labelOf = (draft) => {
  const a = draft.command?.args || [];
  return a[a.indexOf('--label') + 1];
};
function withEnv(t, name, value) {
  const before = process.env[name];
  process.env[name] = value;
  t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
}

test('#154 every security:* channel declares schema.params and schema.result', (t) => {
  const { service } = makeService(t);
  const schemaOf = new Map(service.manifest.filter((e) => e.channel).map((e) => [e.channel, e.schema]));
  assert.deepEqual(CHANNELS.filter((c) => !(schemaOf.get(c)?.params && schemaOf.get(c)?.result)), []);
});

test('#154 security:tools: what applies has never run, the later phases are soon, the rest does not apply', async (t) => {
  const { call } = await setup(t);
  const out = await call('security:tools');
  assert.equal(out.running, false);
  assert.deepEqual(out.tools.filter((r) => r.state === 'never').map((r) => r.id), ['npm-audit', 'osv-scanner', 'gitleaks', 'platform-alerts']);
  assert.deepEqual({ suggestedBy: rowOf(out, 'npm-audit').suggestedBy, cli: rowOf(out, 'npm-audit').cli }, { suggestedBy: 'package-lock.json', cli: 'npm' });
  assert.equal(rowOf(out, 'platform-alerts').suggestedBy, 'github.com/acme/demo-app');
  assert.ok(out.tools.filter((r) => r.phase > 2).every((r) => r.state === 'soon'), 'phase 3 is coming');
  // #155: the phase-2 tools run now; none fits this project (no code file, Dockerfile, workflow or electron dependency)
  assert.deepEqual(out.tools.filter((r) => r.phase === 2 && r.state !== 'not_applicable').map((r) => r.id), []);
  assert.equal(rowOf(out, 'trivy').applies, false, 'no Dockerfile');
  assert.equal(rowOf(out, 'scorecard').applies, true);
});

test('#154 security:run merges the tools into findings; a second run makes them known; a commit makes the tools stale', async (t) => {
  const { call, commit } = await setup(t);
  const first = await call('security:run');
  assert.deepEqual(first.ran.map((r) => [r.id, r.status, r.count]), [['npm-audit', 'ok', 4], ['osv-scanner', 'ok', 5], ['gitleaks', 'ok', 1], ['platform-alerts', 'ok', 4]]);
  let view = await call('security:findings');
  assert.equal(view.ran, true);
  assert.deepEqual({ open: view.counts.open, new: view.counts.new, severity: view.counts.severity }, { open: 7, new: 7, severity: { critical: 1, high: 3, medium: 2, low: 1 } });
  assert.deepEqual(byPackage(view.findings, 'minimist')[0].tools, ['npm-audit', 'osv-scanner', 'platform-alerts']);
  assert.ok(!JSON.stringify(view).includes('sk_live'), 'no secret value');
  let tools = await call('security:tools');
  assert.equal(rowOf(tools, 'osv-scanner').state, 'ok');
  assert.equal(rowOf(tools, 'osv-scanner').simulated, true);
  await call('security:run', { toolIds: ['osv-scanner'] });
  view = await call('security:findings');
  assert.equal(view.counts.new, 0);
  commit();
  tools = await call('security:tools');
  assert.deepEqual({ state: rowOf(tools, 'gitleaks').state, commitsSince: rowOf(tools, 'gitleaks').commitsSince }, { state: 'stale', commitsSince: 1 });
  assert.equal(rowOf(tools, 'platform-alerts').state, 'ok', 'the alerts do not follow the commits');
});

test('#600 another workspace opened while the tools run: the findings stay in the workspace the run started in', async (t) => {
  const { service, call, ws } = await setup(t);
  const second = fs.mkdtempSync(path.join(os.tmpdir(), 'security-600-'));
  t.after(() => fs.rmSync(second, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const running = call('security:run'); // started here; it still brings the default branch up to date
  service.setWorkspace(setupWorkspace(second, { persist: false }));
  const out = await running;
  assert.deepEqual({ status: out.ran.map((r) => r.status), open: out.counts.open }, { status: ['ok', 'ok', 'ok', 'ok'], open: 7 });
  const written = fs.readdirSync(second, { recursive: true }).map(String).filter((f) => f.split(path.sep)[0] === 'security');
  assert.deepEqual(written, [], 'nothing of it in the workspace just opened');
  service.setWorkspace(setupWorkspace(ws.root, { persist: false }));
  assert.equal((await call('security:findings')).counts.open, 7);
});

test('#154 a CLI that is not installed: its install command or prose, skipped by Run all while the others run', async (t) => {
  withEnv(t, 'CRAFTORIO_E2E_CLI_MISSING', 'osv-scanner');
  const { call } = await setup(t);
  const row = rowOf(await call('security:tools'), 'osv-scanner');
  assert.equal(row.state, 'not_installed');
  assert.ok(row.installCommand || row.installText, 'how to install it');
  const out = await call('security:run');
  assert.deepEqual(out.ran.map((r) => r.status), ['ok', 'not_installed', 'ok', 'ok']);
  assert.equal((await call('security:findings')).counts.open, 6, 'cookie is only OSV-Scanner\'s');
});

test('#154 security:createIssue: one issue for the findings one upgrade fixes, labelled security, never filed twice', async (t) => {
  const { call, drafts } = await setup(t);
  await call('security:run');
  const lodash = byPackage((await call('security:findings')).findings, 'lodash');
  assert.equal(lodash.length, 2);
  const out = await call('security:createIssue', { findingId: lodash[0].id });
  assert.equal(out.filed.issue, FIRST_ISSUE);
  assert.deepEqual([...out.ids].sort(), lodash.map((f) => f.id).sort());
  assert.equal(drafts.length, 1);
  assert.equal(labelOf(drafts[0]), 'security');
  assert.match(drafts[0].title, /^Security: upgrade lodash 4\.17\.20 → 4\.17\.21 \(CVE-2021-23337, CVE-2020-28500\)$/);
  assert.match(drafts[0].body, /no major upgrade/);
  const again = await call('security:createIssue', { findingId: lodash[1].id });
  assert.equal(again.filed.issue, FIRST_ISSUE);
  assert.equal(drafts.length, 1, 'the second finding of the group is filed already');
  const view = await call('security:findings');
  assert.deepEqual(byPackage(view.findings, 'lodash').map((f) => f.filed.issue), [FIRST_ISSUE, FIRST_ISSUE]);
  assert.equal(view.counts.filed, 2);
});

test('#154 Create issue and prioritize plans the issue in a Security stage; a closed issue makes the finding fixed', async (t) => {
  const { call, ws, projectId, writeBacklog } = await setup(t);
  await call('security:run');
  const [axios] = byPackage((await call('security:findings')).findings, 'axios');
  const out = await call('security:createIssue', { findingId: axios.id, prioritize: true });
  assert.equal(out.filed.issue, FIRST_ISSUE);
  assert.ok(out.filed.stage >= 1, 'planned on the roadmap');
  const roadmap = roadmaps.readRoadmap(ws.backlog, projectId);
  const stage = roadmap.stages.find((s) => s.items.some((x) => x.issues.some((i) => Number(i.number) === FIRST_ISSUE)));
  assert.equal(stage.name, 'Security');
  assert.equal(stage.items[0].workflow, 'security.yaml', 'the Security workflow (#159)');
  writeBacklog([5, 501, 502].map(roadmapIssue).concat([{ ...roadmapIssue(FIRST_ISSUE), state: 'closed' }]));
  const view = await call('security:findings');
  assert.equal(byPackage(view.findings, 'axios')[0].state, 'fixed');
  assert.equal(view.counts.open, 6);
});

test('#154 an accepted risk leaves the counts until it is reopened; an unknown finding is refused', async (t) => {
  const { call } = await setup(t);
  await call('security:run');
  const [cookie] = byPackage((await call('security:findings')).findings, 'cookie');
  let view = await call('security:acceptRisk', { findingId: cookie.id, reason: 'The cookie names are fixed in the code.', days: 90 });
  assert.deepEqual({ open: view.counts.open, accepted: view.counts.accepted }, { open: 6, accepted: 1 });
  const accepted = byPackage(view.findings, 'cookie')[0].accepted;
  assert.ok(Date.parse(accepted.until) - Date.now() > 89 * 864e5, 'ends in 90 days');
  view = await call('security:reopen', { findingId: cookie.id });
  assert.equal(view.counts.open, 7);
  await assert.rejects(() => call('security:acceptRisk', { findingId: '0000000000000000', reason: 'x', days: 30 }), /Unknown finding/);
  await assert.rejects(() => call('security:acceptRisk', { findingId: cookie.id, reason: 'x', days: 0 }), (e) => e.status === 400);
});
