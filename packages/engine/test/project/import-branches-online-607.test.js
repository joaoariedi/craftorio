// #607: what the import's questions need from the clone and no reading gave yet. Acceptance tests, written before the
// code, on real git repositories (no network, no AI). The contract assumed here:
// - inputHints(folder) (packages/engine/domains/project/project-inputs.js, the channel projects:inputHints) also answers
//   branchList: [{ name, lastCommitAt }]: the clone's branches, its own and origin's, each name once, without HEAD;
//   lastCommitAt the date of its last commit (a date string), so a branch idle for months can be warned about;
// - a package made to be published (package.json not private, with publishConfig) gives the fact online = false in one of
//   the readings (import-readings.js read); a private web app gives no such fact.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { inputHints } = require('../../domains/project/project-inputs');
const { READINGS, read } = require('../../domains/project/import-readings');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-607-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

// git with none of the machine's configuration, its commits dated `date`
function gitIn(root) {
  const config = path.join(root, 'empty.gitconfig');
  fs.writeFileSync(config, '');
  return (cwd, args, date = '2026-12-01T10:00:00Z') => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
}

// a repository with `files` in one commit on main
function repository(root, name, files) {
  const git = gitIn(root);
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, rel), text);
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'First commit']);
  return { dir, git };
}

test('#607 the project\'s branches are the clone\'s and origin\'s, each once, with the date of its last commit', async (t) => {
  const root = tmp(t);
  const { dir, git } = repository(root, 'origin', { 'README.md': '# shop\n' });
  for (const [branch, date] of [['homolog', '2026-05-01T10:00:00Z'], ['stage', '2026-12-05T10:00:00Z']]) {
    git(dir, ['checkout', '-q', '-b', branch, 'main']);
    git(dir, ['commit', '-q', '--allow-empty', '-m', `Work on ${branch}`], date);
  }
  git(dir, ['checkout', '-q', 'main']);
  git(root, ['clone', '-q', dir, 'clone']); // a clone has main only: homolog and stage are origin's
  const { branchList } = await inputHints(path.join(root, 'clone'));
  const days = (branchList || []).map((b) => [b.name, Number.isNaN(Date.parse(b.lastCommitAt)) ? String(b.lastCommitAt) : new Date(b.lastCommitAt).toISOString().slice(0, 10)]);
  assert.deepEqual(days.sort(([a], [b]) => a.localeCompare(b)), [['homolog', '2026-05-01'], ['main', '2026-12-01'], ['stage', '2026-12-05']]);
});

// every value the readings give the fact `online` in the repository `files`
async function onlineOf(t, files) {
  const { dir } = repository(tmp(t), 'repo', files);
  const facts = [];
  for (const id of READINGS) facts.push(...(await read(id, { folder: dir })).facts);
  assert.equal(facts.length > 0, true, 'the readings found facts');
  return facts.filter((f) => f.key === 'online').map((f) => [f.value, f.where]);
}

test('#607 a package made to be published is read as a project that is not online', async (t) => {
  const pkg = { name: '@acme/dates', version: '1.2.0', main: 'index.js', publishConfig: { access: 'public' }, scripts: { test: 'node --test' } };
  assert.deepEqual(await onlineOf(t, { 'package.json': JSON.stringify(pkg), 'index.js': 'module.exports = {};\n' }), [[false, 'package.json']]);
});

test('#607 a private web app is never read as a project that is not online', async (t) => {
  const pkg = { name: 'shop', private: true, dependencies: { next: '^15.0.0' }, scripts: { start: 'next start', test: 'node --test' } };
  const online = await onlineOf(t, { 'package.json': JSON.stringify(pkg) });
  assert.equal(online.some(([value]) => value === false), false);
});
