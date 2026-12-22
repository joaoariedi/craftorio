// #600: once the project is activated (finish()), the deep analysis runs in the background: security (the free
// tools, no model), quality and the map, one after the other; each one's state is known; ONE notice at the end,
// with how many things deserve attention and where to see them (a failure offers to try again and shows what was
// ready); again when asked or when the project changed a lot, never twice at the same time; a missing tool or a
// repository too large stops only its own analysis; the app closed halfway goes on from where it was.
// Acceptance tests, written before the code; no AI, no network.
//
// API assumed (implement these names):
// - packages/engine/service/areas/project-onboarding.js createOnboarding({ ..., analyses, notify }):
//     analyses = { security, quality, map }, each async ({ projectId, folder }) => { attention: <number of things
//     that deserve attention> } (defaults: the security area's free tools, the quality facts, the project map);
//     notify(notice, { projectId }) records a notice of domains/workspace/notifications.js deepAnalysisNotice
//     (default: the notification center, service/areas/notifications.js);
// - finish(projectId) (the wizard's "Activate") starts the deep analysis by itself, in the background (finish
//     does not wait for it): security, then quality, then the map, one at a time;
// - status(projectId).deep = { status: waiting | running | ready | failed, analyses: { security, quality, map:
//     { status: waiting | running | ready | failed, attention? (ready), error? (failed: why, e.g. the missing
//     tool's message), code? (the error's code, e.g. not_installed, too_large) } } }; deep.status is `failed`
//     when an analysis failed, once none is waiting or running;
// - deepAnalysis(projectId) runs it again; while one runs it starts nothing (never twice at the same time);
// - changed(projectId, { commits }) runs it again only when the project changed a lot: `commits` since the last
//     deep analysis at least CHANGED_A_LOT (exported by the area);
// - what is ready is saved with the project's record: a new createOnboarding over the same projectsDir (the app
//     restarted) does not run a ready analysis again, runs again the one that was cut, and ends with its notice.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { makeCase } = require('../fixtures/team-repos');

const loadArea = () => require('../../service/areas/project-onboarding');

const GITHUB = 'https://github.com/acme/widgets.git';
const THREE = ['security', 'quality', 'map'];
const ATTENTION = { security: 2, quality: 1, map: 0 };

function tmp(t, prefix = 'onboarding-600-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// a fake git (no network): ls-remote answers; clone makes the folder a repository, or builds one of the import's
// test repositories (team-repos.js) when `teamCase` is given
function fakeGit(teamCase, cfgDir) {
  return async (args) => {
    if (args[0] === 'ls-remote') return 'abc123\tHEAD\n';
    if (args[0] === 'clone') {
      const dir = args[args.length - 1];
      fs.mkdirSync(dir, { recursive: true });
      if (teamCase) { fs.mkdirSync(cfgDir, { recursive: true }); makeCase(teamCase, dir, { cfgDir }); }
      else fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
      return '';
    }
    return '';
  };
}

const fakeReadings = () => Object.fromEntries(['branches', 'ci', 'docs', 'history', 'sensitive', 'tests']
  .map((id) => [id, async () => ({ facts: [] })]));

const fakeJobs = () => ({
  facts: async () => ({ commits: 3, authors: 2 }),
  profile: async () => ({ profile: { mode: 'remote' } }),
  projectMap: async () => ({ findings: [] }),
  ranking: async () => ({ list: [] }),
});

// the three analyses, recording each call ({ id, folder }) in `log`; `hold` ids wait for release(id); `fail`
// maps an id to the error it throws
function fakeAnalyses(log, { hold = [], fail = {} } = {}) {
  const gates = {};
  const analyses = Object.fromEntries(THREE.map((id) => [id, async ({ folder } = {}) => {
    log.push({ id, folder });
    if (hold.includes(id)) await new Promise((resolve) => { gates[id] = resolve; });
    if (fail[id]) throw fail[id];
    return { attention: ATTENTION[id] };
  }]));
  return { analyses, release: (id) => gates[id]?.() };
}

function make(root, { analyses, notices, teamCase }) {
  return loadArea().createOnboarding({
    projectsDir: path.join(root, 'projects'),
    reposDir: path.join(root, 'repos'),
    git: fakeGit(teamCase, path.join(root, 'gitcfg')),
    cli: async () => ({ installed: true, signedIn: true }),
    jobs: fakeJobs(),
    readings: fakeReadings(),
    analyses,
    notify: (notice, extra) => notices.push({ notice, extra }),
    slotsDir: path.join(root, 'locks'),
  });
}

async function until(ob, id, ok, what) {
  let last;
  for (let i = 0; i < 500; i++) {
    last = await ob.status(id);
    if (ok(last)) return last;
    await pause(10);
  }
  return assert.fail(`${what} never happened: ${JSON.stringify({ status: last?.status, deep: last?.deep })}`);
}

const state = (s, id) => s?.deep?.analyses?.[id]?.status;
const ended = (s) => s?.deep?.status === 'ready' || s?.deep?.status === 'failed';
const ran = (log, id) => log.filter((x) => x.id === id).length;

// an import started and its readings done, not activated yet
async function imported(t, opts = {}) {
  const root = tmp(t);
  const log = [];
  const notices = [];
  const a = fakeAnalyses(log, opts);
  const ob = make(root, { analyses: a.analyses, notices, teamCase: opts.teamCase });
  const s = await ob.start({ name: 'Widgets', repo: GITHUB });
  const projectId = s.projectId;
  await until(ob, projectId, (x) => Object.values(x?.readings || {}).length > 0
    && Object.values(x.readings).every((r) => r.status === 'done'), 'every reading done');
  return { root, log, notices, ob, projectId, release: a.release };
}

// an import activated: finish() called
async function activated(t, opts = {}) {
  const ctx = await imported(t, opts);
  await ctx.ob.finish(ctx.projectId);
  return ctx;
}

// ---- started by "activate", one after the other, each state known ---------------------------------------

test('#600 nothing of the deep analysis runs before the project is activated', async (t) => {
  const { ob, projectId, log, notices } = await imported(t);
  await pause(50);
  const s = await ob.status(projectId);
  assert.deepEqual({ ran: log.map((x) => x.id), notices: notices.length, running: s?.deep?.status === 'running' }, { ran: [], notices: 0, running: false });
});

test('#600 activating starts security, quality and the map by themselves, each ending ready with what deserves attention', async (t) => {
  const { ob, projectId } = await activated(t);
  const s = await until(ob, projectId, ended, 'the deep analysis ended');
  assert.deepEqual(
    { status: s.deep.status, analyses: Object.fromEntries(THREE.map((id) => [id, { status: state(s, id), attention: s.deep.analyses[id].attention }])) },
    { status: 'ready', analyses: { security: { status: 'ready', attention: 2 }, quality: { status: 'ready', attention: 1 }, map: { status: 'ready', attention: 0 } } },
  );
});

test('#600 activating does not wait for the deep analysis: finish returns while security still runs', async (t) => {
  const { ob, projectId } = await imported(t, { hold: ['security'] });
  const done = await Promise.race([Promise.resolve(ob.finish(projectId)).then(() => 'returned'), pause(2000).then(() => 'blocked')]);
  const s = await until(ob, projectId, (x) => state(x, 'security') === 'running', 'security running after finish returned');
  assert.deepEqual({ done, deep: s.deep.status }, { done: 'returned', deep: 'running' });
});

test('#600 the analyses run one after the other: while security runs, quality and the map are waiting', async (t) => {
  const { ob, projectId, log, release } = await activated(t, { hold: ['security'] });
  const s = await until(ob, projectId, (x) => state(x, 'security') === 'running', 'security running');
  assert.deepEqual({ quality: state(s, 'quality'), map: state(s, 'map'), deep: s.deep.status, ran: log.map((x) => x.id) },
    { quality: 'waiting', map: 'waiting', deep: 'running', ran: ['security'] });
  release('security');
  await until(ob, projectId, ended, 'the deep analysis ended');
  assert.deepEqual(log.map((x) => x.id), THREE);
});

test('#600 each analysis reads the project\'s own clone', async (t) => {
  const { ob, projectId, log } = await activated(t);
  await until(ob, projectId, ended, 'the deep analysis ended');
  const folders = [...new Set(log.map((x) => x.folder))];
  assert.deepEqual({ one: folders.length, repository: fs.existsSync(path.join(String(folders[0]), '.git')) }, { one: 1, repository: true });
});

// ---- one notice at the end --------------------------------------------------------------------------------

test('#600 no notice while the analysis runs; one notice at the end, with the things that deserve attention and the project to see them in', async (t) => {
  const { ob, projectId, notices, release } = await activated(t, { hold: ['quality'] });
  await until(ob, projectId, (x) => state(x, 'quality') === 'running', 'quality running');
  assert.equal(notices.length, 0);
  release('quality');
  await until(ob, projectId, ended, 'the deep analysis ended');
  await pause(30);
  const n = notices[0]?.notice;
  assert.deepEqual(
    { count: notices.length, event: n?.event, three: /\b3\b/.test(String(n?.body)), projectId: n?.target?.projectId, view: typeof n?.target?.view, kept: n?.target?.keepUntilSeen, extra: notices[0]?.extra?.projectId },
    { count: 1, event: 'analysis-ready', three: true, projectId, view: 'string', kept: true, extra: projectId },
  );
});

test('#600 an analysis that failed is told with a way to try again, and what was ready is shown', async (t) => {
  const { ob, projectId, notices } = await activated(t, { fail: { quality: new Error('lizard crashed') } });
  const s = await until(ob, projectId, ended, 'the deep analysis ended');
  await pause(30);
  const n = notices[0]?.notice;
  assert.deepEqual(
    { deep: s.deep.status, quality: state(s, 'quality'), error: /lizard crashed/.test(String(s.deep.analyses.quality.error)), count: notices.length, event: n?.event, retry: !!n?.target?.retry, ready: n?.target?.ready },
    { deep: 'failed', quality: 'failed', error: true, count: 1, event: 'analysis-failed', retry: true, ready: ['security', 'map'] },
  );
});

// ---- a missing tool or a large repository does not stop the others --------------------------------------------

test('#600 a tool that is missing fails only its analysis, says which, and the others still run', async (t) => {
  const missing = Object.assign(new Error('gitleaks is not installed'), { code: 'not_installed' });
  const { ob, projectId, log } = await activated(t, { fail: { security: missing } });
  const s = await until(ob, projectId, ended, 'the deep analysis ended');
  assert.deepEqual(
    { security: state(s, 'security'), code: s.deep.analyses.security.code, tool: /gitleaks/.test(String(s.deep.analyses.security.error)), quality: state(s, 'quality'), map: state(s, 'map'), ran: log.map((x) => x.id) },
    { security: 'failed', code: 'not_installed', tool: true, quality: 'ready', map: 'ready', ran: THREE },
  );
});

test('#600 a repository too large for one analysis does not stop the others', async (t) => {
  const large = Object.assign(new Error('The repository is too large to draw its map.'), { code: 'too_large' });
  const { ob, projectId } = await activated(t, { fail: { map: large }, hold: [] });
  const s = await until(ob, projectId, ended, 'the deep analysis ended');
  assert.deepEqual({ security: state(s, 'security'), quality: state(s, 'quality'), map: state(s, 'map'), code: s.deep.analyses.map.code },
    { security: 'ready', quality: 'ready', map: 'failed', code: 'too_large' });
});

// ---- again when asked or when the project changed a lot; never twice at the same time -------------------

test('#600 asked again while it runs, it starts nothing more: each analysis runs once', async (t) => {
  const { ob, projectId, log, release, notices } = await activated(t, { hold: ['security'] });
  await until(ob, projectId, (x) => state(x, 'security') === 'running', 'security running');
  await ob.deepAnalysis(projectId);
  await ob.deepAnalysis(projectId);
  release('security');
  await until(ob, projectId, ended, 'the deep analysis ended');
  await pause(50);
  assert.deepEqual({ security: ran(log, 'security'), quality: ran(log, 'quality'), map: ran(log, 'map'), notices: notices.length },
    { security: 1, quality: 1, map: 1, notices: 1 });
});

test('#600 asked again once it ended, it runs every analysis again and tells it with a new notice', async (t) => {
  const { ob, projectId, log, notices } = await activated(t);
  await until(ob, projectId, ended, 'the first deep analysis ended');
  await pause(30);
  await ob.deepAnalysis(projectId);
  await until(ob, projectId, (x) => ended(x) && ran(log, 'map') === 2, 'the second deep analysis ended');
  await pause(30);
  assert.deepEqual({ security: ran(log, 'security'), quality: ran(log, 'quality'), notices: notices.length }, { security: 2, quality: 2, notices: 2 });
});

test('#600 a project that changed a lot is analysed again; a small change is not', async (t) => {
  const { CHANGED_A_LOT } = loadArea();
  assert.equal(Number.isInteger(CHANGED_A_LOT) && CHANGED_A_LOT > 1, true, 'CHANGED_A_LOT is exported');
  const { ob, projectId, log } = await activated(t);
  await until(ob, projectId, ended, 'the first deep analysis ended');
  await ob.changed(projectId, { commits: CHANGED_A_LOT - 1 });
  await pause(80);
  const afterSmall = ran(log, 'security');
  await ob.changed(projectId, { commits: CHANGED_A_LOT });
  await until(ob, projectId, (x) => ended(x) && ran(log, 'map') === 2, 'the deep analysis after a large change ended');
  assert.deepEqual({ afterSmall, afterLarge: ran(log, 'security') }, { afterSmall: 1, afterLarge: 2 });
});

// ---- the app closed halfway -------------------------------------------------------------------------------------

test('#600 the app closed halfway: the ready analysis is not run again, the cut one runs again, and the notice comes once', async (t) => {
  const { root, ob, projectId, notices } = await activated(t, { hold: ['quality'] });
  await until(ob, projectId, (x) => state(x, 'security') === 'ready' && state(x, 'quality') === 'running', 'security ready, quality running');
  // the app restarted: a new onboarding over the same workspace; the quality analysis of the old one never ends
  const log = [];
  const notices2 = [];
  const again = make(root, { analyses: fakeAnalyses(log).analyses, notices: notices2 });
  const s = await until(again, projectId, ended, 'the deep analysis ended after the restart');
  await pause(30);
  assert.deepEqual(
    { deep: s.deep.status, security: state(s, 'security'), attention: s.deep.analyses.security.attention, ranAgain: log.map((x) => x.id), before: notices.length, after: notices2.length },
    { deep: 'ready', security: 'ready', attention: 2, ranAgain: ['quality', 'map'], before: 0, after: 1 },
  );
});

test('#600 after a restart, a deep analysis that had ended is not run again', async (t) => {
  const { root, ob, projectId } = await activated(t);
  await until(ob, projectId, ended, 'the deep analysis ended');
  const log = [];
  const notices2 = [];
  const again = make(root, { analyses: fakeAnalyses(log).analyses, notices: notices2 });
  const s = await again.status(projectId);
  await pause(80);
  assert.deepEqual({ deep: s?.deep?.status, ran: log.length, notices: notices2.length }, { deep: 'ready', ran: 0, notices: 0 });
});

// ---- on the import's test repositories --------------------------------------------------------------------------

for (const teamCase of ['alone', 'github-flow', 'git-flow', 'release-train']) {
  test(`#600 on the test repository "${teamCase}": activating ends with the three analyses ready and one notice`, async (t) => {
    const { ob, projectId, log, notices } = await activated(t, { teamCase });
    const s = await until(ob, projectId, ended, 'the deep analysis ended');
    await pause(30);
    assert.deepEqual(
      { deep: s.deep.status, states: THREE.map((id) => state(s, id)), ran: log.map((x) => x.id), notices: notices.length, repo: fs.existsSync(path.join(String(log[0]?.folder), '.git')) },
      { deep: 'ready', states: ['ready', 'ready', 'ready'], ran: THREE, notices: 1, repo: true },
    );
  });
}
