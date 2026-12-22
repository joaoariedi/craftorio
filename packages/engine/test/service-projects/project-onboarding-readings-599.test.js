// #599: from the clone on, the import's readings run in the background while the person answers, each fact told
// when it is ready; a question knows what it waits for; leaving and coming back goes on from the same place (a
// reading cut by a restart starts again by itself); the project is active only once the onboarding is finished; the
// AI failing leaves the facts read by code enough. Acceptance tests, written before the code; no AI, no network.
//
// API assumed (implement these names):
// - packages/engine/service/areas/project-onboarding.js createOnboarding({ ..., readings }) takes `readings`, the
//     readings by id (default: domains/project/import-readings.js read(id, { folder })), each
//     async ({ projectId, folder }) => { facts: [{ key, value, where }] }; they start once the clone is ready,
//     without waiting for a wizard step or analyze(), all before any paid job (the free ones first), each on its own;
// - status(projectId).readings = { history, branches, ci, tests, docs, sensitive: { status: waiting | running |
//     done | failed, facts? (done: the reading's facts, each with its `where`) } }, every change pushed as
//     onboarding:changed (a reading done is told while the others still run);
// - status(projectId).questions = { <import-rules-data.js QUESTIONS id>: { ready, readings } }
//     (import-readings.js waitsFor: the readings it still waits for);
// - the readings done are saved with the project's record: a new createOnboarding over the same projectsDir (the
//     app restarted) answers them done without reading them again, and runs again by itself a reading that was
//     cut (running when the process ended);
// - projects.listProjects(dir): each project has `active` (boolean): false while its onboarding is not
//     finished (the Projects list shows it as still being configured), true once finished and for a project
//     without an onboarding (the projects of today);
// - jobs.profile / jobs.projectMap (the AI) failing changes nothing of the readings: they end done, every
//     question is ready, finish() makes the project active.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const projects = require('../../domains/project/projects');

const loadArea = () => require('../../service/areas/project-onboarding');

const GITHUB = 'https://github.com/acme/widgets.git';
const SIX = ['branches', 'ci', 'docs', 'history', 'sensitive', 'tests'];
const FACTS = {
  history: [{ key: 'history', value: 'yes', where: 'git log' }, { key: 'people', value: 'many', where: 'git log' }],
  branches: [{ key: 'testBranch', value: 'yes', where: 'git branch' }],
  ci: [{ key: 'ci', value: 'pr+release', where: '.github/workflows/test.yml' }],
  tests: [{ key: 'tests', value: 'unit', where: 'package.json' }],
  docs: [{ key: 'readme', value: 'Widgets for shops', where: 'README.md' }],
  sensitive: [{ key: 'sensitive', value: 'found', where: 'src/payments' }],
};

function tmp(t, prefix = 'onboarding-599-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// a fake git (no network): ls-remote answers, clone makes the folder a repository
function fakeGit({ readmeOnly = false } = {}) {
  return async (args) => {
    if (args[0] === 'ls-remote') return 'abc123\tHEAD\n';
    if (args[0] === 'clone') {
      fs.mkdirSync(path.join(args[2], '.git'), { recursive: true });
      if (readmeOnly) {
        fs.writeFileSync(path.join(args[2], '.git', 'HEAD'), 'ref: refs/heads/main\n');
        fs.writeFileSync(path.join(args[2], 'LEIA-ME.md'), '# A new project\n');
      }
    }
    return '';
  };
}

// readings that answer FACTS, recording each call in `log`; `hold` ids never end (a reading still going)
function fakeReadings(log, { hold = [], fail = [] } = {}) {
  const gates = {};
  const readings = Object.fromEntries(SIX.map((id) => [id, async () => {
    log.push(id);
    if (hold.includes(id)) await new Promise((resolve) => { gates[id] = resolve; });
    if (fail.includes(id)) throw new Error(`${id} could not be read`);
    return { facts: FACTS[id] };
  }]));
  return { readings, release: (id) => gates[id]?.() };
}

function fakeJobs(log, { aiFails = false } = {}) {
  const ai = (name, value) => async () => { log.push(name); if (aiFails) throw new Error('The AI is not connected.'); return value; };
  return {
    facts: async () => ({ commits: 3, authors: 2 }),
    profile: ai('profile', { profile: { mode: 'remote' } }),
    projectMap: ai('projectMap', { findings: [] }),
    ranking: async () => ({ list: [] }),
  };
}

function make(root, { readings, jobs, events = [], readmeOnly }) {
  return loadArea().createOnboarding({
    projectsDir: path.join(root, 'projects'),
    reposDir: path.join(root, 'repos'),
    git: fakeGit({ readmeOnly }),
    cli: async () => ({ installed: true, signedIn: true }),
    jobs,
    readings,
    slotsDir: path.join(root, 'locks'),
    emit: (name, state) => events.push({ name, state }),
  });
}

async function until(ob, id, ok, what) {
  let last;
  for (let i = 0; i < 300; i++) {
    last = await ob.status(id);
    if (ok(last)) return last;
    await pause(10);
  }
  return assert.fail(`${what} never happened: ${JSON.stringify({ status: last?.status, readings: last?.readings })}`);
}

const reading = (s, id) => s?.readings?.[id]?.status;
const allDone = (s) => SIX.every((id) => reading(s, id) === 'done');

// an import started: `hold` readings never end, `fail` readings throw, `aiFails` the AI jobs throw
async function imported(t, opts = {}) {
  const root = tmp(t);
  const log = [];
  const events = [];
  const r = fakeReadings(log, opts);
  const ob = make(root, { readings: r.readings, jobs: fakeJobs(log, opts), events, readmeOnly: opts.readmeOnly });
  const s = await ob.start({ name: 'Widgets', repo: GITHUB });
  return { root, log, events, ob, projectId: s.projectId, release: r.release, projectsDir: path.join(root, 'projects') };
}

// ---- the readings run in the background, each told when ready -------------------------------------

test('#599 from the clone on, every reading runs by itself and ends done with its facts, each with where it was seen', async (t) => {
  const { ob, projectId } = await imported(t);
  const s = await until(ob, projectId, allDone, 'every reading done');
  assert.deepEqual(Object.fromEntries(SIX.map((id) => [id, s.readings[id].facts])), FACTS);
});

test('#599 a reading done is told (onboarding:changed) while another is still being read', async (t) => {
  const { ob, projectId, events } = await imported(t, { hold: ['ci'] });
  await until(ob, projectId, (s) => reading(s, 'history') === 'done', 'history done');
  const told = events.find((e) => e.name === 'onboarding:changed' && reading(e.state, 'history') === 'done' && reading(e.state, 'ci') === 'running');
  assert.deepEqual(told?.state?.readings?.history?.facts, FACTS.history);
});

test('#599 the free readings start before the paid analysis, even when the analysis was asked for during the clone', async (t) => {
  const { ob, projectId, log } = await imported(t);
  await ob.analyze(projectId);
  await until(ob, projectId, (s) => allDone(s) && s.jobs?.projectMap?.status === 'done', 'the readings and the project map done');
  const lastReading = Math.max(...SIX.map((id) => log.indexOf(id)));
  assert.equal(lastReading < log.indexOf('projectMap'), true, log.join(' '));
});

// ---- a question knows what it waits for ------------------------------------------------------------

test('#599 a question still waiting names the reading it waits for; one whose readings are done is ready', async (t) => {
  const { ob, projectId } = await imported(t, { hold: ['tests'] });
  const s = await until(ob, projectId, (x) => SIX.filter((id) => id !== 'tests').every((id) => reading(x, id) === 'done'), 'every reading but the tests done');
  assert.deepEqual(
    { changes: s.questions?.changes, aiMerge: { ready: s.questions?.ai_merge?.ready, tests: s.questions?.ai_merge?.readings?.includes('tests') } },
    { changes: { ready: true, readings: [] }, aiMerge: { ready: false, tests: true } },
  );
});

test('#599 once the reading it waited for is done, the question is ready', async (t) => {
  const { ob, projectId, release } = await imported(t, { hold: ['tests'] });
  await until(ob, projectId, (x) => reading(x, 'tests') === 'running', 'the tests being read');
  release('tests');
  const s = await until(ob, projectId, allDone, 'every reading done');
  assert.deepEqual(s.questions?.ai_merge, { ready: true, readings: [] });
});

// ---- leaving and coming back -------------------------------------------------------------------------

for (const step of ['repository', 'analysis', 'review']) {
  test(`#599 left at the ${step} step and the app restarted: same step, answers kept, the done readings not read again, the cut one read again`, async (t) => {
    const { root, ob, projectId } = await imported(t, { hold: ['ci'] });
    await until(ob, projectId, (x) => reading(x, 'history') === 'done' && reading(x, 'ci') === 'running', 'history done, CI being read');
    const picks = { answers: { changes: 'remote', ai_merge: 'see_first' } };
    await ob.saveWizard(projectId, { step, picks });
    // the app restarted: a new onboarding over the same workspace, the CI reading of the old one never ends
    const log = [];
    const again = make(root, { readings: fakeReadings(log).readings, jobs: fakeJobs(log) });
    const s = await until(again, projectId, allDone, 'every reading done after the restart');
    assert.deepEqual(
      { step: s.wizard?.step, picks: s.wizard?.picks, ci: s.readings.ci.facts, readAgain: SIX.filter((id) => log.includes(id)) },
      { step, picks, ci: FACTS.ci, readAgain: ['ci'] },
    );
  });
}

test('#599 a restart in the middle of the readings keeps the facts already told', async (t) => {
  const { root, ob, projectId } = await imported(t, { hold: ['ci', 'tests'] });
  await until(ob, projectId, (x) => reading(x, 'history') === 'done' && reading(x, 'sensitive') === 'done', 'history and sensitive done');
  const log = [];
  const r = fakeReadings(log, { hold: ['ci', 'tests'] });
  const again = make(root, { readings: r.readings, jobs: fakeJobs(log) });
  const s = await again.status(projectId);
  assert.deepEqual({ history: s.readings?.history?.facts, sensitive: s.readings?.sensitive?.facts }, { history: FACTS.history, sensitive: FACTS.sensitive });
});

test('#717 and #718 resuming an import keeps the merge excerpt and deployment evidence', async (t) => {
  const root = tmp(t);
  const excerpt = { key: 'mergePolicy', value: 'maintainer', where: 'CONTRIBUTING.md:2', excerpt: 'The maintainer merges approved pull requests.' };
  const deploy = { key: 'mainPublishes', value: 'customers', where: 'platform deployments',
    evidence: { branch: 'main', production: 37, provider: 'Vercel', source: 'deployments', previews: true, previewSource: 'checks', sampled: true } };
  const readings = { ...fakeReadings([]).readings, docs: async () => ({ facts: [excerpt] }), ci: async () => ({ facts: [deploy] }) };
  const ob = make(root, { readings, jobs: fakeJobs([]) });
  const { projectId } = await ob.start({ name: 'Deployment evidence', repo: GITHUB });
  await until(ob, projectId, allDone, 'the readings saved');
  await ob.saveWizard(projectId, { step: 'reading', picks: {} });
  const log = [];
  const resumed = make(root, { readings: fakeReadings(log).readings, jobs: fakeJobs(log) }).status(projectId);
  assert.equal(resumed.wizard.step, 'reading');
  assert.deepEqual(resumed.readings.docs.facts, [excerpt]);
  assert.deepEqual(resumed.readings.ci.facts, [deploy]);
  assert.equal(log.includes('docs') || log.includes('ci'), false);
});

// ---- not active until finished -----------------------------------------------------------------------

test('#599 a project in configuration is listed as not active', async (t) => {
  const { projectsDir, projectId } = await imported(t);
  assert.equal(projects.listProjects(projectsDir).find((p) => p.id === projectId)?.active, false);
});

test('#599 the project becomes active once the onboarding is finished', async (t) => {
  const { ob, projectsDir, projectId } = await imported(t);
  await until(ob, projectId, allDone, 'every reading done');
  await ob.finish(projectId);
  assert.equal(projects.listProjects(projectsDir).find((p) => p.id === projectId)?.active, true);
});

test('#719 an unavailable test executable blocks activation until the command is corrected', async (t) => {
  // a simulated run reads a missing tool from the E2E hook, never from this machine's PATH
  const hook = process.env.CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS;
  process.env.CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS = 'fixture-uninstalled-tool';
  t.after(() => { if (hook === undefined) delete process.env.CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS; else process.env.CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS = hook; });
  const { ob, projectId, projectsDir } = await imported(t);
  await until(ob, projectId, allDone, 'every reading done');
  ob.saveWizard(projectId, { step: 'summary', picks: { source: 'import' } });
  for (const command of [
    'fixture-uninstalled-tool test', 'fixture-uninstalled-tool test | echo output',
    'echo output | fixture-uninstalled-tool test',
    `echo starting${process.platform === 'win32' ? '&' : ';'} fixture-uninstalled-tool test`,
  ]) {
    projects.updateProject(projectsDir, projectId, { runDefaults: { test_command: command } });
    const status = ob.status(projectId);
    assert.equal(status.status, 'blocked', command);
    assert.deepEqual(status.missingTools.map(({ tool }) => tool), ['fixture-uninstalled-tool']);
    assert.throws(() => ob.finish(projectId), /fixture-uninstalled-tool/);
    assert.equal(projects.listProjects(projectsDir).find((p) => p.id === projectId)?.active, false);
  }
  // a tool absent from this machine but not named by the hook is installed in a simulated run (pnpm on a CI runner)
  projects.updateProject(projectsDir, projectId, { runDefaults: { test_command: 'fixture-tool-not-on-path test' } });
  assert.deepEqual(ob.status(projectId).missingTools || [], []);
  projects.updateProject(projectsDir, projectId, { runDefaults: { test_command: '' } });
  assert.equal(ob.finish(projectId).wizard.finished, true);
});

test('#723 an import containing only a README never starts a paid job', async (t) => {
  const { ob, projectId, log } = await imported(t, { readmeOnly: true });
  await until(ob, projectId, allDone, 'every reading done');
  ob.finish(projectId);
  const out = await ob.analyze(projectId);
  assert.equal(out.status, 'ready');
  assert.notEqual(out.jobs.projectMap.status, 'running');
  assert.equal(log.includes('projectMap'), false);
});

test('#723 projects keep marked repository paths and can clear the choice', async (t) => {
  const { ob, projectId, projectsDir } = await imported(t);
  await until(ob, projectId, allDone, 'every reading done');
  projects.updateProject(projectsDir, projectId, { sensitivePaths: ['includes\\config.php', 'pagamento/', 'pagamento', '../another-project'] });
  assert.deepEqual(projects.readProject(projectsDir, projectId).sensitivePaths, ['includes/config.php', 'pagamento']);
  projects.updateProject(projectsDir, projectId, { sensitivePaths: [] });
  assert.deepEqual(projects.readProject(projectsDir, projectId).sensitivePaths, []);
});

test('#599 a project of today (no onboarding) stays active', async (t) => {
  const root = tmp(t);
  const folder = path.join(root, 'app');
  fs.mkdirSync(folder);
  const projectsDir = path.join(root, 'projects');
  const p = await projects.createProject(projectsDir, { name: 'Today', folder });
  assert.equal(projects.listProjects(projectsDir).find((x) => x.id === p.id)?.active, true);
});

// ---- the AI fails or is not connected -----------------------------------------------------------------

test('#599 with the AI failing, the readings by code end done and every question is ready', async (t) => {
  const { ob, projectId } = await imported(t, { aiFails: true });
  await ob.analyze(projectId);
  const s = await until(ob, projectId, (x) => allDone(x) && x.status === 'analyzed', 'the readings done and the analysis ended');
  const waiting = Object.entries(s.questions || {}).filter(([, q]) => !q.ready).map(([id]) => id);
  assert.deepEqual({ questions: Object.keys(s.questions || {}).length > 0, waiting }, { questions: true, waiting: [] });
});

test('#599 with the AI failing, the import still finishes and the project is active', async (t) => {
  const { ob, projectsDir, projectId } = await imported(t, { aiFails: true });
  await until(ob, projectId, allDone, 'every reading done');
  await ob.finish(projectId);
  assert.equal(projects.listProjects(projectsDir).find((p) => p.id === projectId)?.active, true);
});

test('#599 a reading that fails waits for nothing: the questions it fed are ready', async (t) => {
  const { ob, projectId } = await imported(t, { fail: ['tests'] });
  const s = await until(ob, projectId, (x) => reading(x, 'tests') === 'failed' && SIX.filter((id) => id !== 'tests').every((id) => reading(x, id) === 'done'), 'the tests reading failed, the others done');
  assert.deepEqual(s.questions?.ai_merge, { ready: true, readings: [] });
});
