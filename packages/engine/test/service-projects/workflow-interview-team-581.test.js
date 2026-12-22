// #581 the import reads how a team works, tried on the whole set of test repositories made again by
// test/fixtures/team-repos.js (alone, GitHub Flow, Git Flow, squash merges, a fork, a release train, GitLab,
// a monorepo, robots, a folder with no repository): each case's expected answers about the team, the
// branches and the release, through the Ways of working analysis (simulated, no model) and the release analysis.
// Each answer git settles carries its reason as data (evidence[field].reason); nothing to go on: null, never a guess.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const projects = require('../../domains/project/projects');
const seeds = require('../../domains/seed/seeds');
const workflowInterviewArea = require('../../service/areas/workflow-interview');
const { analyzeReleaseProcess } = require('../../domains/releases/release-analysis');
const { CASES, makeCase } = require('../fixtures/team-repos');

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

function build(t, name) {
  const dir = tmp(t, `team-581-${name}-`);
  const c = makeCase(name, dir, { cfgDir: tmp(t, 'team-581-gitcfg-') });
  return { dir, c };
}

async function interview(t, dir) {
  const before = process.env.CRAFTORIO_SIMULATION_ONLY;
  process.env.CRAFTORIO_SIMULATION_ONLY = '1';
  t.after(() => { if (before === undefined) delete process.env.CRAFTORIO_SIMULATION_ONLY; else process.env.CRAFTORIO_SIMULATION_ONLY = before; });
  const ws = setupWorkspace(tmp(t, 'team-581-ws-'), { persist: false });
  seeds.seedSeeds(seeds.BUNDLED_SEEDS_DIR, ws.seeds);
  const project = await projects.createProject(ws.projects, { name: 'team', folder: dir });
  const ctx = { ws, host: { appVersion: '9.9.9', isPackaged: false }, oracleService: () => { throw new Error('no model under simulation'); }, events: { emit: () => {} }, notify: () => {} };
  return workflowInterviewArea(ctx).workflowInterview({ projectId: project.id });
}

// a reason given as data: a non-empty text, or an object saying what was seen and where
const hasReason = (r) => (typeof r === 'string' ? r.trim().length > 0 : !!r && typeof r === 'object' && Object.keys(r).length > 0);

const PROFILE_KEYS = ['mode', 'baseBranch', 'releaseBranch', 'testCommand', 'tests'];
const RELEASE_KEYS = ['flow', 'schedule', 'releaseCandidates', 'publishes'];

for (const { name, about, expected } of CASES) {
  test(`#581 ${name}: ${about}`, async (t) => {
    const { dir } = build(t, name);
    const out = await interview(t, dir);
    const { profile, evidence } = out;
    for (const k of PROFILE_KEYS) {
      if (k in expected) assert.equal(profile[k], expected[k], `${name}: profile.${k}`);
    }
    if ('modeNot' in expected) assert.notEqual(profile.mode, expected.modeNot, `${name}: profile.mode`);
    if ('fixedBranches' in expected) {
      assert.deepEqual([...(evidence?.branches?.fixed || [])].map(String).sort(), [...expected.fixedBranches].sort(), `${name}: evidence.branches.fixed`);
    }
    if ('authors' in expected) assert.equal(evidence.team.numbers.authors, expected.authors, `${name}: people`);
    if (RELEASE_KEYS.some((k) => k in expected)) {
      const release = await analyzeReleaseProcess(dir);
      if ('flow' in expected) assert.equal(release.flow, expected.flow, `${name}: release flow`);
      if ('schedule' in expected) assert.equal(release.pieces.schedule, expected.schedule, `${name}: a release schedule`);
      if ('releaseCandidates' in expected) assert.equal(release.pieces.releaseCandidates, expected.releaseCandidates, `${name}: release candidates`);
      for (const want of expected.publishes || []) {
        const found = (release.publishes || []).some((p) => p.file === want.file && p.line === want.line);
        assert.equal(found, true, `${name}: publishes ${want.file}:${want.line}, got ${JSON.stringify((release.publishes || []).map((p) => `${p.file}:${p.line}`))}`);
      }
    }
    // each answer about the team and the branches carries its reason as data, "not known" included
    for (const k of ['mode', 'baseBranch', 'releaseBranch']) {
      if (k in expected || (k === 'mode' && 'modeNot' in expected)) {
        assert.equal(hasReason(evidence?.[k]?.reason), true, `${name}: evidence.${k}.reason says what was seen and where`);
      }
    }
  });
}

test('#581 the generator makes the same repository again: same commits, same history', (t) => {
  const head = (dir) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  const a = build(t, 'git-flow');
  const b = build(t, 'git-flow');
  assert.equal(head(a.dir), head(b.dir));
});
