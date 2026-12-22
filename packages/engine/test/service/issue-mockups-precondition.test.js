// #938 the mockups an issue links are read before any agent works. A project whose documents live in another repository,
// which only the workspace's clone can read: the run's checkout has none of them.
// - a linked image is copied to the run's evidence/mockups at the commit the link says, and the agents get that path;
// - one that is missing, unreadable or only named opens the issue_contract gate with its file and reason; "Try again"
//   updates the clone, "Go on without it" is in the report, "Stop the run" ends it before any agent;
// - two issues with one image name get two files; a resumed or recovered run has the files again and asks nothing.
// Seam: the service's channels (simulated runs, local file:// git) and, for the parts with no service (the recovered
// run, the gate's language, a download), issue-preconditions.js and issue-mockups.js on plain state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const I18n = require('@craftorio/shared/i18n');
const backlog = require('../../domains/backlog/backlog');
const projects = require('../../domains/project/projects');
const { prepareMockups, runTexts } = require('../../engine/issue-mockups');
const { methods } = require('../../engine/run/issue-preconditions');
const { WorkflowRun } = require('../../engine/workflow');
const { cloned } = require('../project/clone-wait');
const { makeRepo, tempDir } = require('../repo-workflow-fixtures-485');
const { makeService, watchRuns, watchTurns } = require('./helpers');

const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-mockups-938 }
inputs:
  task: { type: string, required: true }
  repo_path: { type: string, required: true }
  docs_repo: { type: string, default: "" }
  docs_folder: { type: string, default: "" }
  docs_branch: { type: string, default: "" }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "{{ inputs.task }}"
`;
const png = (text) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from(text)]);
const MENU = 'intents/accounts/images/menu.png';
const DOCS_URL = 'https://github.com/acme/team-docs';
const pinned = (commit, file = MENU) => `- [${path.posix.basename(file)}](${DOCS_URL}/blob/${commit}/${file}?raw=true)`;
const section = (...items) => `Show the menu.\n\n## Mockups\n\n${items.join('\n')}\n`;

async function setup(t) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  fs.writeFileSync(path.join(ws.workflows, 'fixture-mockups-938.yaml'), WORKFLOW);
  const origin = makeRepo(t, { [MENU]: png('menu, first') });
  const href = pathToFileURL(origin.dir).href;
  const docs = await api['projects:create']({ name: 'team-docs', repo: href });
  const { folder: clone } = await cloned(projects, ws.projects, docs.id);
  // the clone says where it came from; git reads the local folder in its place
  origin.git('-C', clone, 'remote', 'set-url', 'origin', `${DOCS_URL}.git`);
  origin.git('-C', clone, 'config', `url.${href}.insteadOf`, `${DOCS_URL}.git`);
  const product = makeRepo(t, { 'src/app.js': 'module.exports = 1;\n' });
  const project = await api['projects:create']({ name: 'Product', folder: product.dir });
  await api['projects:update']({ id: project.id, patch: { docs: { mode: 'repo', project: docs.id, folder: 'intents' } } });
  const watched = watchRuns(service);
  const working = watchTurns(service);
  const events = [];
  service.events.on('run:event', (event) => events.push(event));
  const until = async (done) => { for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 25)); };
  const settled = async (runId, asked = 1) => {
    const gates = () => events.filter((e) => e.run_id === runId && e.type === 'approval.requested');
    await until(() => gates().length >= asked || watched.finished.has(runId));
    return { gate: gates()[asked - 1] || null, finished: watched.finished.get(runId) || null };
  };
  const start = async (...bodies) => {
    const issues = bodies.map((body, i) => ({ number: 70 + i, title: `Issue ${70 + i}`, state: 'open', body, labels: [], assignees: [], tasks: { done: 0, total: 0 } }));
    // the task as a queued item gives it: the recorded issues have no body
    const { task } = backlog.runInputs({ ...issues[0], ...(issues.length > 1 ? { issues } : {}) }, { inputs: { task: { type: 'string' } } }, product.dir);
    const { runId } = await api['run:start']({ file: 'fixture-mockups-938.yaml', inputs: { task, repo_path: product.dir }, mock: true, projectId: project.id, issues: backlog.recordedIssues(issues) });
    return runId;
  };
  const answer = (runId, gate, choice) => api['approval:resolve']({ runId, id: gate.approval_id, answer: choice });
  const prepared = (runId) => {
    const dir = path.join(ws.runs, runId, 'evidence', 'mockups');
    return fs.existsSync(dir) ? Object.fromEntries(fs.readdirSync(dir).sort().map((f) => [f, fs.readFileSync(path.join(dir, f)).subarray(8).toString()])) : {};
  };
  const report = (runId) => fs.readFileSync(path.join(ws.runs, runId, 'result.md'), 'utf8');
  return { api, origin, clone, product, start, settled, answer, prepared, report, working, until, watched };
}

test('#938 a linked mockup is read at its commit, from the documents clone, before the agents work', async (t) => {
  const s = await setup(t);
  const commit = s.origin.head();
  s.origin.write({ [MENU]: png('menu, second') });
  s.origin.commit('a newer menu');
  const runId = await s.start(section(pinned(commit)));
  assert.deepEqual(await s.settled(runId), { gate: null, finished: 'success' });
  assert.deepEqual(s.prepared(runId), { 'menu.png': 'menu, first' });
  assert.equal(fs.existsSync(path.join(s.product.dir, 'intents')), false, 'precondition: the checkout has no documents');
});

test('#938 a mockup pushed after the gate is found by Try again', async (t) => {
  const s = await setup(t);
  s.origin.write({ [MENU]: png('menu, later') });
  const later = s.origin.commit('a later menu');
  s.origin.git('reset', '-q', '--hard', 'HEAD~1');
  const runId = await s.start(section(pinned(later)));
  const { gate } = await s.settled(runId);
  assert.equal(gate.step_id, 'issue_contract');
  assert.match(gate.message, /intents\/accounts\/images\/menu\.png[^\n]*#70[^\n]*commit/);
  assert.equal(s.working.has(runId), false, 'no agent worked before the gate');
  s.origin.git('reset', '-q', '--hard', later);
  s.answer(runId, gate, 'retry');
  assert.deepEqual(await s.settled(runId, 2), { gate: null, finished: 'success' });
  assert.deepEqual(s.prepared(runId), { 'menu.png': 'menu, later' });
});

test('#938 going on without an unreadable mockup is in the report, and the resumed run asks nothing', async (t) => {
  const s = await setup(t);
  s.origin.write({ 'intents/accounts/images/broken.png': 'not an image' });
  const commit = s.origin.commit('a broken image');
  const runId = await s.start(section(pinned(commit), pinned(commit, 'intents/accounts/images/broken.png')));
  const { gate } = await s.settled(runId);
  assert.match(gate.message, /broken\.png[^\n]*not the image/);
  assert.doesNotMatch(gate.message, /menu\.png/, 'the one that can be read is not reported');
  s.answer(runId, gate, 'continue');
  await s.until(() => s.watched.finished.has(runId));
  assert.match(s.report(runId), /## Went on without what the issue names[\s\S]*broken\.png[^\n]*not the image/);
  const resumed = await s.api['runs:resume']({ runId, step: 'work', mock: true });
  assert.deepEqual(await s.settled(resumed.runId), { gate: null, finished: 'success' });
  assert.deepEqual(s.prepared(resumed.runId), { 'menu.png': 'menu, first' }, 'the resumed run has the images again');
  assert.match(s.report(resumed.runId), /broken\.png[^\n]*not the image/);
});

test('#938 a mockup the issue only names, or that its commit does not have, stops the run when asked to', async (t) => {
  const s = await setup(t);
  const gone = pinned(s.origin.head(), 'intents/accounts/images/gone.png');
  const runId = await s.start(section(gone), 'The menu follows the mockup `home.png`.');
  const { gate } = await s.settled(runId);
  assert.match(gate.message, /gone\.png[^\n]*#70[^\n]*not there/);
  assert.match(gate.message, /home\.png[^\n]*#71[^\n]*only its name/);
  s.answer(runId, gate, 'stop');
  await s.until(() => s.watched.finished.has(runId));
  assert.equal(s.watched.finished.get(runId), 'cancelled');
  assert.equal(s.working.has(runId), false);
});

test('#938 two issues whose images have one name get two files', async (t) => {
  const s = await setup(t);
  s.origin.write({ 'intents/billing/images/menu.png': png('billing menu') });
  const commit = s.origin.commit('the menu of billing');
  const runId = await s.start(section(pinned(commit)), section(pinned(commit, 'intents/billing/images/menu.png')));
  assert.deepEqual(await s.settled(runId), { gate: null, finished: 'success' });
  assert.deepEqual(s.prepared(runId), { '71-menu.png': 'billing menu', 'menu.png': 'menu, first' });
});

test('#938 an issue without mockups has no gate and no folder', async (t) => {
  const s = await setup(t);
  const runId = await s.start('Fix the total. See [the guide](https://example.com/guide.html).\n\n```\n![menu.png](gone/menu.png)\n```');
  assert.deepEqual(await s.settled(runId), { gate: null, finished: 'success' });
  assert.deepEqual(s.prepared(runId), {});
});

// ---- plain state

function plainRun(t, body, more = {}) {
  const asked = [];
  const events = [];
  const repo = tempDir(t, 'mockups-938-');
  const runDir = tempDir(t, 'mockups-938-run-');
  return {
    repo, asked, events,
    run: { ...methods, issues: [{ number: 7, body }], inputs: { task: '', repo_path: repo }, ctx: {}, wf: { orchestrator: {} }, runDir, machine: { simulated: true },
      emitEvent: (type, data) => events.push({ type, ...data }), requestApproval: async (request) => { asked.push(request); return { answer: 'stop' }; }, ...more },
  };
}

test('#938 the gate says the reason in the language of the interface and suggests what helps', async (t) => {
  t.after(() => I18n.setLanguage('en'));
  const reasons = { en: [/it is not there/, /only its name/], 'pt-BR': [/não está lá/, /só o nome/] };
  for (const [language, [missing, nameOnly]] of Object.entries(reasons)) {
    I18n.setLanguage(language);
    const gone = plainRun(t, section('- [gone.png](docs/work/x/images/gone.png)'));
    assert.equal(await gone.run.checkIssueContract(), 'stop');
    assert.match(gone.asked[0].shape.details[0], missing);
    assert.equal(gone.asked[0].shape.recommend.option, 'retry');
    const named = plainRun(t, section('- gone.png'));
    await named.run.checkIssueContract();
    assert.match(named.asked[0].shape.details[0], nameOnly);
    assert.equal(named.asked[0].shape.recommend.option, 'stop', 'trying again reads the same text');
  }
});

test('#938 a recovered run has its images again, keeps the choice of its log and asks nothing', async (t) => {
  const missing = [{ path: 'gone.png', where: 'docs', kind: 'mockup', looked_in: '/docs', reason: 'name_only', message: 'only its name' }];
  const { run, repo, asked, events } = plainRun(t, section('- [here.png](images/here.png)', '- gone.png'), { recovered: { issueContract: { passed: true, missing } } });
  fs.mkdirSync(path.join(repo, 'images'));
  fs.writeFileSync(path.join(repo, 'images', 'here.png'), png('here'));
  assert.equal(await run.checkIssueContract(), null);
  assert.equal(asked.length, 0);
  assert.deepEqual(run.ctx.contract_missing, missing);
  assert.equal(events.length, 0, 'nothing new to say');
  assert.deepEqual(run.ctx.issue_mockups.map((m) => [m.file, fs.existsSync(m.path)]), [['here.png', true]]);
});

test('#938 a run cut at the gate is asked again when it is recovered, and starts at its first step', async (t) => {
  const dir = tempDir(t, 'mockups-938-wf-');
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, WORKFLOW);
  const log = [
    { type: 'workflow.started', mock: true },
    { type: 'approval.requested', approval_id: 'a1', step_id: 'issue_contract', message: 'Missing.', choices: null },
  ].map((event, i) => ({ seq: i + 1, ts: '2026-12-16T10:00:00.000Z', ...event }));
  const recovered = (events) => new WorkflowRun({ file, inputs: { task: 'x', repo_path: dir }, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [], recover: { runId: 'r938', events, worktree: null } });
  const cut = recovered(log);
  assert.equal(cut.recovered.nextStep, 'work');
  assert.deepEqual(cut.recovered.issueContract, { passed: false, missing: null });
  const { run, asked } = plainRun(t, section('- gone.png'), { recovered: cut.recovered });
  await run.checkIssueContract();
  assert.equal(asked.length, 1);
  const worked = recovered([...log, { seq: 3, ts: '2026-12-16T10:01:00.000Z', type: 'step.started', step_id: 'work', visit: 1 }]);
  assert.equal(worked.recovered.issueContract.passed, true);
});

test('#938 a mockup of another place is downloaded by a real run only, and a failure says why', async (t) => {
  const outDir = tempDir(t, 'mockups-938-out-');
  const texts = runTexts('', [{ number: 7, body: section('- [far.png](https://images.example.com/far.png?version=2)', '- [off.png](https://images.example.com/off.png)') }]);
  const calls = [];
  const fetchFile = async (url) => {
    calls.push(url);
    if (url.includes('off')) throw new Error('HTTP 404');
    return png('far');
  };
  const simulated = await prepareMockups({ texts, outDir, simulated: true, fetchFile });
  assert.deepEqual([calls, simulated.problems], [[], []]);
  assert.deepEqual(simulated.mockups.map((m) => [m.file, m.path]), [['far.png', undefined], ['off.png', undefined]], 'the link is kept');
  const real = await prepareMockups({ texts, outDir, fetchFile });
  assert.deepEqual(real.mockups.map((m) => m.file), ['far.png']);
  assert.ok(fs.existsSync(real.mockups[0].path));
  assert.equal(real.problems.length, 1);
  assert.match(real.problems[0].message, /images\.example\.com \(HTTP 404\)/);
});

test('#938 what is not a mockup of the issue is not asked for', async (t) => {
  const created = '- [ ] Save the mockup in `docs/work/x/new.png`\n\n## Expected files\n\n- `assets/logo.png` (new)\n- `assets/old.png`';
  const bodies = [
    'The export writes `chart.png` and the logo is logo.png.',
    'The mockup `chosen.png` (new) is drawn here.',
    `The mockup is logo.png.\n\n${created}`,
    'Every mockup is named `<slug>.png` or `*-dark.png`.',
    'Write it as `![menu.png](images/menu.png)`.',
  ];
  for (const body of bodies) {
    const { run, asked } = plainRun(t, body);
    assert.equal(await run.checkIssueContract(), null, body);
    assert.equal(asked.length, 0, body);
  }
});
