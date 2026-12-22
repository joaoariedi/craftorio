// #721 (map N18): an import's paid analysis (the project map, the "City") queued or running when the engine stops is
// not lost: the next process resumes it or marks it failed with a reason, never leaves it waiting for nothing; the
// engine log says which, the tray hears it (onboarding:changed) at the workspace's opening, and the deep analysis's
// notice never says it finished reading while the project map failed.
// The restart is a second createOnboarding on the same projects folder (a fresh slots folder: the dead process's
// slot is gone with it). Fake git and fake analyses: no network, no AI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createOnboarding } = require('../../service/areas/project-onboarding');

const GITHUB = 'https://github.com/acme/widgets.git';

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-restart-721-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(ob, id, pred, what) {
  let last;
  for (let i = 0; i < 300; i++) {
    last = await ob.status(id);
    if (pred(last)) return last;
    await pause(10);
  }
  assert.fail(`${what}: still ${JSON.stringify(last)}`);
}

const git = async (args) => {
  if (args[0] === 'ls-remote') return 'abc123\tHEAD\n';
  if (args[0] === 'clone') fs.mkdirSync(path.join(args[2], '.git'), { recursive: true });
  return '';
};

// one process of the engine over `root`; `hold`: the project map never ends in this one (the engine stops meanwhile);
// `mapFails`: the project map throws; `deep`: the deep analyses run, the notices kept
function engine(root, slots, { hold = null, mapFails = null, deep = false } = {}) {
  const logs = [];
  const events = [];
  const notices = [];
  const map = async () => {
    if (hold) await hold;
    if (mapFails) throw new Error(mapFails);
    return { findings: [] };
  };
  const ob = createOnboarding({
    projectsDir: path.join(root, 'projects'),
    reposDir: path.join(root, 'repos'),
    slotsDir: path.join(root, slots),
    git,
    cli: async () => ({ installed: true, signedIn: true }),
    jobs: {
      facts: async () => ({ commits: 3, authors: 1 }),
      profile: async () => ({ profile: { merge: 'local' } }),
      projectMap: map,
    },
    ...(deep ? { analyses: { security: async () => ({ attention: 0 }), quality: async () => ({ attention: 0 }), map: async () => ({ attention: 0 }) }, notify: (n) => notices.push(n) } : {}),
    emit: (event, state) => events.push({ event, state: JSON.parse(JSON.stringify(state)) }),
    log: (line) => logs.push(line),
  });
  return { ob, logs, events, notices };
}

const recordOf = (root, id) => JSON.parse(fs.readFileSync(path.join(root, 'projects', `${id}.json`), 'utf8'));

// an activated import whose project map runs when the engine stops
async function cutMidAnalysis(t, root) {
  let release;
  const hold = new Promise((r) => { release = r; });
  t.after(() => release());
  const { ob: first } = engine(root, 'locks-1', { hold });
  const { projectId } = await first.start({ name: 'Widgets', repo: GITHUB });
  await until(first, projectId, (s) => s.status === 'ready' && s.jobs.profile.status === 'done', 'the free part ends');
  await first.saveWizard(projectId, { step: 'review', picks: {} });
  await first.analyze(projectId);
  await first.finish(projectId); // "Activate": the analyses go on in the background
  await until(first, projectId, (s) => s.jobs.projectMap.status === 'running', 'the project map runs');
  assert.equal(recordOf(root, projectId).importAnalysis?.status, 'analyzing', 'the record says the analysis was asked for');
  return projectId;
}

test('#721 an analysis running when the engine stops is resumed or failed with a reason after the restart', async (t) => {
  const root = tmp(t);
  const projectId = await cutMidAnalysis(t, root);

  // the engine stops here; a new process opens the same workspace
  const { ob: second, logs } = engine(root, 'locks-2');
  await second.wakeDeep();
  const after = await until(second, projectId, (s) => {
    const job = s.jobs.projectMap;
    return job.status === 'running' || job.status === 'done' || (job.status === 'failed' && !!job.reason);
  }, 'the cut project map is resumed or failed with a reason');
  assert.notEqual(after.status, 'ready', 'the onboarding does not fall back to ready as if no analysis had been asked for');
  await until(second, projectId, (s) => s.status === 'analyzed' && s.jobs.projectMap.status === 'done', 'the resumed analysis ends');
  assert.equal(recordOf(root, projectId).importAnalysis?.status, 'analyzed');
  assert.deepEqual(logs, [
    `onboarding ${projectId}: the analysis cut by a restart goes on`,
    `onboarding ${projectId}: the analysis cut by the restart ended`,
  ]);
});

test('#721 the workspace\'s opening resumes it by itself and tells the tray (onboarding:changed), no status read needed', async (t) => {
  const root = tmp(t);
  const projectId = await cutMidAnalysis(t, root);
  const { ob: second, events } = engine(root, 'locks-2');
  await second.wakeDeep();
  for (let i = 0; i < 300 && !events.some((e) => e.state.projectId === projectId && e.state.status === 'analyzed'); i++) await pause(10);
  const statuses = events.filter((e) => e.event === 'onboarding:changed' && e.state.projectId === projectId).map((e) => e.state.status);
  assert.ok(statuses.includes('analyzing'), `the tray hears the analysis again: ${statuses}`);
  assert.equal(statuses.at(-1), 'analyzed', `the tray leaves "analysing" by itself: ${statuses}`);
});

test('#721 a resumed analysis that fails says why, with its Retry, and the engine log says it failed', async (t) => {
  const root = tmp(t);
  const projectId = await cutMidAnalysis(t, root);
  const { ob: second, logs } = engine(root, 'locks-2', { mapFails: 'The model did not answer.' });
  await second.wakeDeep();
  const s = await until(second, projectId, (x) => x.status === 'analyzed', 'the resumed analysis ends');
  assert.equal(s.jobs.projectMap.status, 'failed');
  assert.match(s.jobs.projectMap.reason, /did not answer/);
  assert.match(logs.at(-1), /failed \(projectMap\): Retry runs it again/);
});

test('#721 the deep analysis\'s notice is not "finished reading" when the project map failed', async (t) => {
  const root = tmp(t);
  const projectId = await cutMidAnalysis(t, root);
  const { ob: second, notices } = engine(root, 'locks-2', { mapFails: 'The model did not answer.', deep: true });
  await second.wakeDeep();
  await until(second, projectId, (x) => x.status === 'analyzed', 'the resumed analysis ends');
  second.deepAnalysis(projectId);
  for (let i = 0; i < 300 && !notices.length; i++) await pause(10);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].event, 'analysis-failed');
  assert.deepEqual(notices[0].target.retry, { projectId });
});

test('#721 an analysis never asked for is not started by a restart', async (t) => {
  const root = tmp(t);
  const { ob: first } = engine(root, 'locks-1');
  const { projectId } = await first.start({ name: 'Widgets', repo: GITHUB });
  await until(first, projectId, (s) => s.status === 'ready' && s.jobs.profile.status === 'done', 'the free part ends');
  await first.saveWizard(projectId, { step: 'review', picks: {} });
  const { ob: second, logs } = engine(root, 'locks-2');
  await second.wakeDeep();
  await pause(50);
  const s = await second.status(projectId);
  assert.equal(s.status, 'ready');
  assert.equal(s.jobs.projectMap.status, 'waiting');
  assert.deepEqual(logs, []);
});
