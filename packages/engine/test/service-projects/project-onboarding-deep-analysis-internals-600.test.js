// #600: the internals of the deep analysis (service/project-onboarding-deep-analysis.js) the acceptance tests leave
// out: no onboarding:changed while it runs (#198), the refusal before "Activate", the HEAD kept at its end, the wake at
// the workspace's opening (a cut analysis goes on, a project that changed a lot runs again, the others are not even
// restored), a project removed or a workspace opened again halfway, the machine's slot that never frees, and the real
// analyses' answers (no tool answered, no complexity measured, no map drawn). No AI, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { CHANGED_A_LOT, createDeep, lowPriority, realAnalyses } = require('../../service/project-onboarding-deep-analysis');
const { createOnboarding } = require('../../service/areas/project-onboarding');
const { removeProject } = require('../../domains/project/projects');
const slots = require('../../engine/machine-slot');
const arch = require('../../domains/oracle/oracle-architecture');

const THREE = ['security', 'quality', 'map'];

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deep-internals-600-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(ok, what) {
  for (let i = 0; i < 500; i++) {
    if (await ok()) return;
    await pause(10);
  }
  assert.fail(`${what} never happened`);
}

function gitIn(dir) {
  return (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
}
// a repository of `files` ({ path: text }) in one commit; none: no commit
function repository(t, files) {
  const dir = tmp(t);
  const git = gitIn(dir);
  git('init', '-q');
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  if (Object.keys(files).length) {
    git('add', '-A');
    git('commit', '-q', '--no-verify', '-m', 'first');
  }
  return { dir, git };
}

// ---- over an onboarding -------------------------------------------------------------------------------------------

// a new project (create: a real local repository with one commit), its analyses counted in `log`
async function created(t, root = tmp(t), log = []) {
  const events = [];
  const notices = [];
  const ob = createOnboarding({
    projectsDir: path.join(root, 'projects'),
    reposDir: path.join(root, 'repos'),
    jobs: {},
    readings: {},
    analyses: Object.fromEntries(THREE.map((id) => [id, async () => { log.push(id); return { attention: 1 }; }])),
    emit: (event, state) => events.push({ event, state }),
    notify: (notice) => notices.push(notice),
    slotsDir: path.join(root, 'locks'),
  });
  return { root, ob, log, events, notices };
}
const recordOf = (root, id) => JSON.parse(fs.readFileSync(path.join(root, 'projects', `${id}.json`), 'utf8'));
const deepEnded = (ob, id) => until(() => ['ready', 'failed'].includes(ob.status(id).deep?.status), 'the deep analysis ended');

test('#600 the deep analysis of an activated project pushes no onboarding:changed, the first time nor again', async (t) => {
  const { ob, events, log } = await created(t);
  const { projectId } = await ob.create({ name: 'Quiet' });
  events.length = 0;
  ob.finish(projectId);
  await deepEnded(ob, projectId);
  ob.deepAnalysis(projectId);
  await until(() => log.length === 6, 'the second analysis ran');
  await deepEnded(ob, projectId);
  assert.deepEqual(events.filter((e) => e.event === 'onboarding:changed'), []);
});

test('#600 a project not activated yet is refused: nothing runs', async (t) => {
  const { ob, log } = await created(t);
  const { projectId } = await ob.create({ name: 'Early' });
  assert.throws(() => ob.deepAnalysis(projectId), /not activated/);
  assert.throws(() => ob.changed(projectId, { commits: CHANGED_A_LOT }), /not activated/);
  await pause(30);
  assert.deepEqual(log, []);
});

test('#600 the clone\'s HEAD is kept at the end; at the next opening only a project that changed a lot runs again', async (t) => {
  const first = await created(t);
  const { projectId } = await first.ob.create({ name: 'Moving' });
  first.ob.finish(projectId);
  await deepEnded(first.ob, projectId);
  const { folder, deepAnalysis } = recordOf(first.root, projectId);
  const git = gitIn(folder);
  assert.equal(deepAnalysis.head, git('rev-parse', 'HEAD'));

  for (let i = 1; i < CHANGED_A_LOT; i++) git('commit', '-q', '--allow-empty', '--no-verify', '-m', `c${i}`);
  const small = await created(t, first.root);
  await small.ob.wakeDeep();
  await pause(30);
  assert.deepEqual(small.log, [], 'one commit short: not again');

  git('commit', '-q', '--allow-empty', '--no-verify', '-m', 'last');
  const large = await created(t, first.root);
  await large.ob.wakeDeep();
  await until(() => large.notices.length === 1, 'the notice of the new analysis');
  assert.deepEqual(large.log, THREE);
  assert.equal(recordOf(first.root, projectId).deepAnalysis.head, git('rev-parse', 'HEAD'));
});

test('#600 at the opening, wake restores only the project whose analysis was cut, not an ended or a configuring one', async () => {
  const project = (id, finished, deepAnalysis) => ({ id, folder: path.join(os.tmpdir(), 'no-such-folder-600'), onboarding: { finished }, deepAnalysis });
  const asked = [];
  const deep = createDeep({ projectsDir: '', projects: { readProject: () => null, updateProject: () => null }, analyses: {}, states: new Map(), change: () => {}, projectOf: () => null, notify: () => {} });
  await deep.wake([
    project('cut', true, { status: 'running' }),
    project('ended', true, { status: 'ready', head: 'abc' }),
    project('no-head', true, { status: 'failed' }),
    project('configuring', false, { status: 'waiting' }),
    { id: 'broken', error: 'bad JSON' },
  ], (id) => { asked.push(id); throw new Error('one project never stops the others'); });
  assert.deepEqual(asked, ['cut']);
});

test('#600 the wake continues a cut analysis by itself, without the project opened, and tells it once', async (t) => {
  const root = tmp(t);
  const first = await created(t, root);
  const { projectId } = await first.ob.create({ name: 'Cut' });
  first.ob.finish(projectId);
  await deepEnded(first.ob, projectId);
  const file = path.join(root, 'projects', `${projectId}.json`);
  const record = recordOf(root, projectId);
  record.deepAnalysis = { status: 'running', analyses: { security: { status: 'ready', attention: 2 }, quality: { status: 'running' }, map: { status: 'waiting' } } };
  fs.writeFileSync(file, JSON.stringify(record));
  const again = await created(t, root);
  await again.ob.wakeDeep(); // no status() asked: the project's page stays closed
  await until(() => again.notices.length === 1, 'the notice');
  assert.deepEqual(again.log, ['quality', 'map']);
});

test('#600 a project removed while its deep analysis runs: the next analyses do not start and no notice comes', async (t) => {
  const root = tmp(t);
  const log = [];
  const notices = [];
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const ob = createOnboarding({
    projectsDir: path.join(root, 'projects'),
    reposDir: path.join(root, 'repos'),
    jobs: {},
    readings: {},
    analyses: {
      security: async () => { log.push('security'); await held; return { attention: 1 }; },
      quality: async () => { log.push('quality'); return { attention: 1 }; },
      map: async () => { log.push('map'); return { attention: 1 }; },
    },
    notify: (notice) => notices.push(notice),
    slotsDir: path.join(root, 'locks'),
  });
  const { projectId } = await ob.create({ name: 'Gone' });
  ob.finish(projectId);
  await until(() => log.length === 1, 'security started');
  removeProject(path.join(root, 'projects'), projectId); // nobody asks the removed project's status
  release();
  await pause(300);
  assert.deepEqual({ log, notices: notices.length }, { log: ['security'], notices: 0 });
});

test('#600 an analysis that waits for the machine\'s slot past the limit fails with why, and the next ones still run', async (t) => {
  const slotsDir = tmp(t);
  const other = slots.tryTake(slots.ANALYSIS_SLOT, { dir: slotsDir, inherit: '' }); // another analysis of this machine
  t.after(() => other.release());
  const ran = [];
  const low = lowPriority(Object.fromEntries(THREE.map((id) => [id, async () => { ran.push(id); return { attention: 1 }; }])), { slotsDir, pollMs: 5 });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const root = tmp(t);
  const notices = [];
  const ob = createOnboarding({ projectsDir: path.join(root, 'projects'), reposDir: path.join(root, 'repos'), jobs: {}, readings: {}, analyses: low, notify: (n) => notices.push(n), slotsDir: path.join(root, 'locks') });
  const { projectId } = await ob.create({ name: 'Busy machine' });
  ob.finish(projectId);
  await pause(30);
  assert.equal(ob.status(projectId).deep.analyses.security.status, 'running');
  t.mock.timers.tick(21 * 60e3); // past the slot's 20 minutes, before its holder counts as hung
  await until(() => ob.status(projectId).deep.analyses.security.status === 'failed', 'security gave up');
  other.release();
  await deepEnded(ob, projectId);
  const { deep } = ob.status(projectId);
  assert.match(deep.analyses.security.error, /analysis slot is still held/);
  assert.deepEqual({ status: deep.status, quality: deep.analyses.quality.status, map: deep.analyses.map.status, ran }, { status: 'failed', quality: 'ready', map: 'ready', ran: ['quality', 'map'] });
  assert.deepEqual(notices.map((n) => n.event), ['analysis-failed']);
});

// ---- the real analyses --------------------------------------------------------------------------------------------

const real = (t, { run = null, saved = null } = {}) => realAnalyses({ ctx: { securityRunAll: run && (async () => run) }, arch, archRoot: path.join(tmp(t), 'architecture'), savedMap: () => saved });

test('#600 security: the open findings once a tool answered; none installed or none ended says why', async (t) => {
  const ok = { id: 'gitleaks', status: 'ok' };
  const missing = { id: 'semgrep', status: 'not_installed' };
  const broke = { id: 'trivy', status: 'failed', error: 'no disk' };
  assert.deepEqual(await real(t, { run: { ran: [ok, missing, broke], counts: { open: 4 } } }).security({ projectId: 'p' }), { attention: 4 });
  await assert.rejects(real(t, { run: { ran: [missing], counts: { open: 0 } } }).security({ projectId: 'p' }), (e) => e.code === 'not_installed' && /semgrep/.test(e.message));
  await assert.rejects(real(t, { run: { ran: [missing, broke], counts: { open: 0 } } }).security({ projectId: 'p' }), (e) => e.code === 'failed' && /trivy: no disk/.test(e.message));
});

test('#600 quality: a Python repository without lizard is not "0 things": it fails as not installed', async (t) => {
  const before = process.env.CRAFTORIO_E2E_CLI_MISSING;
  process.env.CRAFTORIO_E2E_CLI_MISSING = 'lizard';
  t.after(() => { if (before === undefined) delete process.env.CRAFTORIO_E2E_CLI_MISSING; else process.env.CRAFTORIO_E2E_CLI_MISSING = before; });
  const python = repository(t, { 'app.py': 'def f(x):\n    return x\n' });
  await assert.rejects(real(t).quality({ projectId: 'p', folder: python.dir }), (e) => e.code === 'not_installed' && /lizard is not installed/.test(e.message));
  const docs = repository(t, { 'README.md': '# Only words\n' });
  assert.deepEqual(await real(t).quality({ projectId: 'q', folder: docs.dir }), { attention: 0 }, 'no code: nothing to measure');
});

test('#600 map: the saved report\'s findings; none drawn yet is read by code and never fails', async (t) => {
  const { dir } = repository(t, { 'a.js': 'const a = 1;\n' });
  const empty = repository(t, {});
  const map = (folder, saved = null) => real(t, { saved }).map({ projectId: 'p', folder, project: { id: 'p' } });
  assert.deepEqual(await map(dir, { report: { findings: [{}, {}] } }), { attention: 2 });
  assert.deepEqual(await map(dir), { attention: 0 });
  assert.deepEqual(await map(empty.dir), { attention: 0 }, 'a new project without a commit');
});

// ---- the whole service, simulated ---------------------------------------------------------------------------------

test('#600 (service, simulated) onboarding:deep-analysis runs it again, and opening the workspace continues a cut one', { timeout: 90000 }, async (t) => {
  process.env.CRAFTORIO_LOCKS_DIR = tmp(t); // the machine slot: never the machine's
  const { makeService } = require('../service/helpers');
  const { setupWorkspace } = require('../../domains/workspace/workspace');
  const { service, api } = makeService(t);
  const { projectId } = await api['onboarding:create']({ name: 'Service deep', starts: 'readme', remote: null, answers: {} });
  const root = service.workspace().root;
  const ended = () => ['ready', 'failed'].includes(recordOf(root, projectId).deepAnalysis?.status);
  const notices = () => api['notifications:list']({}).items.filter((n) => /^project\.analysis-/.test(n.type)).length;
  await api['onboarding:finish']({ projectId });
  await until(() => ended() && notices() === 1, 'the first analysis and its notice');
  const first = recordOf(root, projectId).deepAnalysis;
  assert.equal(first.analyses.map.status, 'ready', JSON.stringify(first.analyses.map));

  const again = await api['onboarding:deep-analysis']({ projectId });
  assert.equal(again.deep.status, 'running');
  await until(() => ended() && notices() === 2, 'the second analysis and its notice');

  const file = path.join(root, 'projects', `${projectId}.json`);
  const record = recordOf(root, projectId);
  record.deepAnalysis = { ...first, status: 'running', analyses: { ...first.analyses, map: { status: 'running' } } };
  fs.writeFileSync(file, JSON.stringify(record));
  service.setWorkspace(setupWorkspace(root, { persist: false })); // the app opened again; no status asked
  await until(() => ended() && notices() === 3, 'the cut analysis and its notice');
  assert.equal(recordOf(root, projectId).deepAnalysis.analyses.map.status, 'ready');
});

test('#600 (service, simulated) the same workspace opened again while the analysis runs: one analysis, one notice', { timeout: 90000 }, async (t) => {
  const locks = tmp(t);
  process.env.CRAFTORIO_LOCKS_DIR = locks;
  const { makeService } = require('../service/helpers');
  const { setupWorkspace } = require('../../domains/workspace/workspace');
  const { service, api } = makeService(t);
  const { projectId } = await api['onboarding:create']({ name: 'Opened twice', starts: 'readme', remote: null, answers: {} });
  const root = service.workspace().root;
  const notices = () => api['notifications:list']({}).items.filter((n) => /^project\.analysis-/.test(n.type)).length;
  const other = slots.tryTake(slots.ANALYSIS_SLOT, { dir: locks, inherit: '' }); // security waits here
  t.after(() => other.release());
  await api['onboarding:finish']({ projectId });
  await until(() => recordOf(root, projectId).deepAnalysis?.analyses.security.status === 'running', 'security running');
  service.setWorkspace(setupWorkspace(root, { persist: false }));
  await pause(1000); // the opening's background work, the deep analyses' wake included
  other.release();
  await until(() => notices() >= 1, 'the notice');
  for (let i = 0; i < 60 && notices() < 2; i++) await pause(100); // a second analysis would tell its own end
  assert.equal(notices(), 1);
});

test('#600 (service, simulated) another workspace opened while the analysis runs: its notice and its security stay with its own workspace', { timeout: 90000 }, async (t) => {
  const locks = tmp(t);
  process.env.CRAFTORIO_LOCKS_DIR = locks;
  const { makeService } = require('../service/helpers');
  const { setupWorkspace } = require('../../domains/workspace/workspace');
  const { service, api } = makeService(t);
  const { projectId } = await api['onboarding:create']({ name: 'Left behind', starts: 'readme', remote: null, answers: {} });
  const root = service.workspace().root;
  const deep = () => recordOf(root, projectId).deepAnalysis;
  const ended = () => ['ready', 'failed'].includes(deep()?.status);
  const notices = () => api['notifications:list']({}).items.filter((n) => /^project\.analysis-/.test(n.type)).length;
  await api['onboarding:finish']({ projectId });
  await until(() => ended() && notices() === 1, 'the first analysis and its notice');
  const alone = deep().analyses.security; // what security answers on this machine with the workspace open

  const other = slots.tryTake(slots.ANALYSIS_SLOT, { dir: locks, inherit: '' }); // security waits here
  t.after(() => other.release());
  await api['onboarding:deep-analysis']({ projectId });
  service.setWorkspace(setupWorkspace(path.join(tmp(t), 'second'), { persist: false }));
  other.release();
  for (let i = 0; i < 80 && !ended(); i++) await pause(100); // it may end here, or go on once its workspace is back
  await pause(200);
  const elsewhere = notices();

  service.setWorkspace(setupWorkspace(root, { persist: false }));
  for (let i = 0; i < 100 && !(ended() && notices() >= 2); i++) await pause(100);
  assert.deepEqual({ elsewhere, home: notices(), security: deep().analyses.security }, { elsewhere: 0, home: 2, security: alone });
});
