// #487 (review round 2): the Ways of working area (packages/engine/service/areas/workflow-interview.js) beyond
// the acceptance tests: writing merges the composed entries into the repository's manifest (the other
// entries, version and requires stay), a manifest with errors is refused and nothing is written, the
// seed run shared with the Architecture tab (packages/engine/service/seed-runs.js) refuses a second run as busy
// while the first one runs and seeds:list shows it running, and in simulation the profile comes from
// the project's files (a Go project: go test, go).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { execFileSync } = require('child_process');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const projects = require('../../domains/project/projects');
const seeds = require('../../domains/seed/seeds');
const workflowInterview = require('../../service/areas/workflow-interview');
// the seeds channel file, found the way the service finds it (phase 4, #590: the kernel's folder or a
// front's engine/channels/), never by naming the package that holds it
const { CHANNELS_DIR } = require('../../service/manifest');
const { installedFronts, serviceFiles } = require('../../service/fronts');
const seedChannels = require(serviceFiles(CHANNELS_DIR, installedFronts(), 'channels').find((f) => f.name === 'seeds.js').file);

const SOLO_PROFILE = { team: 'solo', merge: 'local', release: 'milestone', testCommand: 'npm test', ci: 'github-actions', languages: ['javascript'] };
const SOLO_EVIDENCE = { team: { numbers: { authors: 1, commits: 12 }, commits: ['a1b2c3d'] } };

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

function simulation(t, value) {
  const before = process.env.CRAFTORIO_SIMULATION_ONLY;
  process.env.CRAFTORIO_SIMULATION_ONLY = value;
  t.after(() => { if (before === undefined) delete process.env.CRAFTORIO_SIMULATION_ONLY; else process.env.CRAFTORIO_SIMULATION_ONLY = before; });
}

// a repository with one commit, git run with no global or system config
function gitRepo(t) {
  const dir = tmp(t, 'wfi-r-487-repo-');
  const cfg = path.join(tmp(t, 'wfi-r-487-gitcfg-'), 'config');
  fs.writeFileSync(cfg, '');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  git('init', '-q');
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "scripts": { "test": "node --test" } }\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  return { dir, git };
}

// a fake Oracle (packages/engine/domains/oracle/oracle.js oneTurn) answering the seed's page and model; `gate` holds the answer
function fakeOracle({ gate = null } = {}) {
  const turns = [];
  const text = `\`\`\`json\n${JSON.stringify({ html: '<h1>Ways of working</h1>', model: { profile: SOLO_PROFILE, evidence: SOLO_EVIDENCE }, report: '- solo' })}\n\`\`\`\n`;
  return { turns, budgetRefusal: () => null, oneTurn: async (args) => { turns.push(args); if (gate) await gate; return { text, costUsd: 0.05, tokens: { input: 10, output: 10 } }; } };
}

async function setup(t, { folder = null, simulated = false, gate = null } = {}) {
  simulation(t, simulated ? '1' : '0');
  const ws = setupWorkspace(tmp(t, 'wfi-r-487-ws-'), { persist: false });
  seeds.seedSeeds(seeds.BUNDLED_SEEDS_DIR, ws.seeds);
  const dir = folder || gitRepo(t).dir;
  const project = await projects.createProject(ws.projects, { name: 'demo', folder: dir });
  const oracle = fakeOracle({ gate });
  const ctx = { ws, host: { appVersion: '9.9.9', isPackaged: false }, oracleService: () => oracle, events: { emit: () => {} }, notify: () => {} };
  return { ctx, area: workflowInterview(ctx), project, dir, oracle };
}

const manifestFile = (dir) => path.join(dir, '.craftorio', 'project.yaml');
function writeManifest(dir, text) {
  fs.mkdirSync(path.dirname(manifestFile(dir)), { recursive: true });
  fs.writeFileSync(manifestFile(dir), text);
}
// waits up to ~10 s (stops as soon as `until` holds): under the coverage suite's load the analysis's
// git reads and project facts (#735) take more than a second before the Oracle's turn starts
const settle = async (until) => { for (let i = 0; i < 2000 && !until(); i++) await new Promise((r) => setTimeout(r, 5)); };

test('#487 writing keeps the repository manifest\'s other entries, version and requires', async (t) => {
  const { area, project, dir } = await setup(t);
  await area.workflowInterview({ projectId: project.id });
  writeManifest(dir, 'version: 2\nrequires: ">=1.0"\nworkflows:\n  - name: software-development\n    category: team\n');
  const out = await area.workflowCompose({ projectId: project.id, answers: {}, write: true });
  const doc = yaml.load(fs.readFileSync(manifestFile(dir), 'utf8'));
  assert.equal(doc.version, 2);
  assert.equal(doc.requires, '>=1.0');
  assert.deepEqual(doc.workflows.map((w) => w.name), ['software-development', ...out.workflows.map((w) => w.name)]);
});

test('#487 writing replaces the manifest entry of the same name, once and in its place', async (t) => {
  const { area, project, dir } = await setup(t);
  await area.workflowInterview({ projectId: project.id });
  const preview = await area.workflowCompose({ projectId: project.id, answers: {} });
  const dev = preview.workflows.find((w) => w.category === 'feature').name;
  writeManifest(dir, `version: 1\nworkflows:\n  - name: ${dev}\n    file: workflows/old-dev.yaml\n    category: feature\n  - name: software-development\n    category: team\n`);
  await area.workflowCompose({ projectId: project.id, answers: {}, write: true });
  const entries = yaml.load(fs.readFileSync(manifestFile(dir), 'utf8')).workflows;
  assert.equal(entries[0].name, dev);
  assert.equal(entries[0].file, `workflows/${dev}.yaml`);
  assert.equal(entries.filter((e) => e.name === dev).length, 1);
  assert.equal(entries[1].name, 'software-development');
});

test('#487 a repository manifest with errors is refused and nothing is written', async (t) => {
  const { area, project, dir } = await setup(t);
  await area.workflowInterview({ projectId: project.id });
  writeManifest(dir, 'version: 1\nworkflows: 5\n');
  await assert.rejects(area.workflowCompose({ projectId: project.id, answers: {}, write: true }), (e) => {
    assert.equal(e.status, 400);
    assert.match(e.message, /Fix \.craftorio\/project\.yaml first/);
    return true;
  });
  assert.equal(fs.readFileSync(manifestFile(dir), 'utf8'), 'version: 1\nworkflows: 5\n');
  assert.equal(fs.existsSync(path.join(dir, '.craftorio', 'workflows')), false);
});

test('#487 a second analysis while the first runs is refused as busy and seeds:list shows it running', async (t) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { ctx, area, project, oracle } = await setup(t, { gate });
  const list = seedChannels(ctx).find((c) => c.channel === 'seeds:list').fn;
  const row = async () => (await list({ projectId: project.id })).find((r) => r.id === 'ways-of-working');
  const first = area.workflowInterview({ projectId: project.id });
  await settle(() => oracle.turns.length === 1);
  assert.equal(oracle.turns.length, 1);
  const second = await area.workflowInterview({ projectId: project.id });
  assert.equal(second?.refused?.reason, 'busy');
  assert.equal((await row()).running === null, false);
  release();
  const out = await first;
  assert.equal(out.profile.mode, 'local');
  assert.equal((await row()).running, null);
  assert.equal(oracle.turns.length, 1);
});

test('#487 in simulation a Go project without package.json gets go test and go in its profile', async (t) => {
  const folder = tmp(t, 'wfi-r-487-go-');
  fs.writeFileSync(path.join(folder, 'go.mod'), 'module example.com/demo\n\ngo 1.22\n');
  fs.writeFileSync(path.join(folder, 'main.go'), 'package main\n\nfunc main() {}\n');
  const { area, project, oracle } = await setup(t, { folder, simulated: true });
  const out = await area.workflowInterview({ projectId: project.id });
  assert.equal(oracle.turns.length, 0);
  assert.equal(out.profile.testCommand, 'go test ./...');
  assert.deepEqual(out.profile.languages, ['go']);
  // #581: a folder with no repository says nothing about how changes land: not known, asked (never Local by guess)
  assert.equal(out.profile.mode, null);
  assert.equal(out.profile.release, null);
  const ids = out.questions.map((q) => q.id);
  assert.equal(ids.includes('mode'), true);
  assert.equal(ids.includes('release'), true);
  assert.equal(ids.includes('merge'), false);
  assert.equal(out.questions.find((q) => q.id === 'screenshots').default, 'off');
});

// #577: detectLanguage names a folder without a marker file `other`; the interview leaves its languages open (not
// known) instead of saving ['other'] as if a language had been found
test('#577 in simulation a folder no marker file names leaves the profile\'s languages open, not [\'other\']', async (t) => {
  const folder = tmp(t, 'wfi-r-577-site-');
  fs.writeFileSync(path.join(folder, 'index.html'), '<h1>site</h1>\n');
  fs.writeFileSync(path.join(folder, 'README.md'), '# site\n');
  const { area, project } = await setup(t, { folder, simulated: true });
  const out = await area.workflowInterview({ projectId: project.id });
  assert.deepEqual(out.profile.languages, []);
});
