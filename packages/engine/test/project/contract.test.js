// #178: the project module's contract (packages/engine/domains/project/index.js): every export called with a
// fixture, its result checked against its declared type (helpers/module-contract.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { allowanceOf, checkContract } = require('../helpers/module-contract');

const ENTRY = path.join(__dirname, '..', '..', 'domains', 'project', 'index.js');

test('#178 the project entry keeps its contract', async (t) => {
  const ws = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'project-contract-178-')));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true, maxRetries: 3 }));
  const projects = path.join(ws, 'projects');
  const repo = path.join(ws, 'repo');
  fs.mkdirSync(projects, { recursive: true });
  fs.mkdirSync(path.join(repo, 'packages', 'a'), { recursive: true });
  fs.writeFileSync(path.join(projects, 'demo.json'), `${JSON.stringify({ id: 'demo', name: 'Demo', repos: [] })}\n`);
  const pkg = { name: 'repo', private: true, workspaces: ['packages/*'] };
  fs.writeFileSync(path.join(repo, 'package.json'), `${JSON.stringify(pkg)}\n`);
  fs.writeFileSync(path.join(repo, 'packages', 'a', 'package.json'), '{"name":"a"}\n');
  fs.writeFileSync(path.join(repo, 'index.js'), 'module.exports = 1;\n');
  // #600: the map's facts read a repository with a commit
  const mapped = path.join(ws, 'mapped');
  fs.mkdirSync(mapped);
  fs.writeFileSync(path.join(mapped, 'index.js'), 'module.exports = 1;\n');
  for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-q', '--no-verify', '-m', 'first']]) {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd: mapped, stdio: 'ignore' });
  }
  const fixtures = {
    // #600: a whole module, checked against its declared type (like gitHistory)
    architectureFacts: {},
    detectLanguage: { args: [repo] },
    docsLocation: { args: [projects, 'demo'] },
    gradeProject: { args: [{ security: null, quality: null, tests: null, probe: null, activity: null }, { now: new Date() }] },
    // #599: whole modules, checked against their declared type (each export of the file).
    gitHistory: {},
    hotSpots: { args: [{ runs: 4, files: [{ file: 'a.js', runs: 3, runIds: ['1', '2', '3'] }], lines: [] }] },
    importReadings: {},
    keepProbeState: { args: [projects, 'demo', { applied: 'run-1' }] },
    lockEntries: { args: [{ '': { name: 'repo' }, 'node_modules/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', hasInstallScript: true } }] },
    mapFacts: { args: [{ folder: mapped, archRoot: path.join(ws, 'architecture'), projectId: 'demo' }] },
    noBaseBranch: { args: [{ name: 'Demo' }] },
    projectBaseBranch: { args: [{ runDefaults: { base_branch: 'develop' }, folder: repo }] },
    projectBaseBranchNow: { args: [{ folder: repo }, () => null] },
    projectBranches: { args: [{ runDefaults: { base_branch: 'develop' } }, { manifest: { branches: { work: 'develop', production: 'main' } } }] },
    runBranches: { args: [{ work: 'develop', production: 'main', twoBranches: true }, { urgent: true }] },
    projectPlatformOf: { args: [{ repo: 'https://gitlab.com/o/r' }] },
    // #582: a whole module, checked against its declared type (each export of the file)
    projectSaysTurn: {},
    readManifest: { args: [repo] },
    keepInstallFailure: { args: [projects, 'demo', true] },
    readProject: { args: [projects, 'demo'] },
    readProjectGrades: { args: [ws, 'demo', { now: new Date() }] },
    // #601: a whole module, checked against its declared type (each export of the file)
    saidAndSeen: {},
    slugify: { args: ['My Project!'] },
    subfolders: { args: [path.join(repo, 'packages'), (dir) => fs.existsSync(path.join(dir, 'package.json'))] },
    updateProject: { args: [projects, 'demo', { description: 'A demo' }] },
    withRepositoryLanguage: { args: [{ language: 'en' }, repo] },
    workspaceFolders: { args: [repo, pkg] },
  };
  const r = await checkContract({ entryFile: ENTRY, fixtures, allowance: allowanceOf('project') });
  assert.deepEqual(r.problems, []);
});
