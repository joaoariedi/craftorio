// #598 The probe's steps other workflows may use: the copy that is thrown away and the break on purpose.
// Acceptance tests written before the modules exist (each test loads them).
//
// Seams assumed (packages/engine/engine/run/):
// - throwaway-copy.js: makeThrowawayCopy({ repo, root }) → { dir } (a copy of the person's repository under
//   `root`, never inside the repository); removeThrowawayCopy(dir); cleanupThrowawayCopies(root) removes the
//   copies a stopped run or a closed app left behind. Sync or async (the tests await them).
// - break-on-purpose.js: breakOnPurpose({ dir }) → { file, description } (one change in a source file with
//   logic, never a test, a doc or a config file), or null when the copy has no such file.
// The person's folder, branches and remote are left as they were, whatever happens in the copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const copyStep = () => require('../../engine/run/throwaway-copy');
const breakStep = () => require('../../engine/run/break-on-purpose');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function temp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}

const MATH = 'function add(a, b) {\n  if (typeof a !== \'number\') throw new Error(\'a\');\n  return a + b;\n}\nmodule.exports = { add };\n';
const MATH_TEST = 'const assert = require(\'assert\');\nconst { add } = require(\'../src/math\');\nassert.equal(add(1, 2), 3);\n';

// a person's repository on main, with a remote (a bare repository) it pushed to
function personRepo(t, files) {
  const remote = temp(t, 'probe-remote-598-');
  git(remote, 'init', '-q', '--bare');
  const repo = temp(t, 'probe-repo-598-');
  git(repo, 'init', '-q');
  write(repo, files);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  git(repo, 'remote', 'add', 'origin', remote);
  git(repo, 'push', '-q', 'origin', 'main');
  return { repo, remote };
}

// what the person sees of their repository while the copy lives: the copy may be a clone or a worktree on its own
// branch (sonda.md: "um worktree, numa branch sonda/<data>"), so their branch list may hold the copy's own branch
// until it is thrown away
const working = ({ repo, remote }) => ({
  head: git(repo, 'rev-parse', 'HEAD'),
  branch: git(repo, 'branch', '--show-current'),
  status: git(repo, 'status', '--porcelain'),
  remotes: git(repo, 'remote', '-v'),
  remoteBranches: git(remote, 'branch', '--list', '--format=%(refname:short)'),
  files: fs.readdirSync(repo).sort().join(','),
});
// and once the copy is thrown away: everything as it was, its branches and worktrees too
const snapshot = (person) => ({
  ...working(person),
  branches: git(person.repo, 'branch', '--list', '--format=%(refname:short)'),
  worktrees: git(person.repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length,
});

test('#598 the throwaway copy is outside the person\'s folder and has the project\'s files', async (t) => {
  const person = personRepo(t, { 'src/math.js': MATH, 'test/math.test.js': MATH_TEST });
  const root = temp(t, 'probe-copies-598-');
  const { dir } = await copyStep().makeThrowawayCopy({ repo: person.repo, root });
  assert.equal(path.relative(person.repo, dir).startsWith('..'), true, 'not inside the repository');
  // the copy is a git checkout: on Windows git may write CRLF (core.autocrlf), the content is the same
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'math.js'), 'utf8').replace(/\r\n/g, '\n'), MATH);
});

test('#598 work in the copy leaves the person\'s folder, branches and remote as they were', async (t) => {
  const person = personRepo(t, { 'src/math.js': MATH, 'test/math.test.js': MATH_TEST });
  const before = snapshot(person);
  const root = temp(t, 'probe-copies-598-');
  const step = copyStep();
  const { dir } = await step.makeThrowawayCopy({ repo: person.repo, root });
  // a harmless change committed on the copy's own branch, files the install leaves next to it
  write(dir, { 'NOTES.md': 'a harmless change\n', 'node_modules/x/index.js': '1\n' });
  git(dir, 'add', 'NOTES.md');
  git(dir, 'commit', '-q', '-m', 'probe: a harmless change');
  const was = Object.fromEntries(Object.entries(before).filter(([k]) => k !== 'branches' && k !== 'worktrees'));
  assert.deepEqual(working(person), was, 'while the copy lives');
  await step.removeThrowawayCopy(dir);
  assert.equal(fs.existsSync(dir), false, 'the copy is thrown away');
  assert.deepEqual(snapshot(person), before, 'after the copy is thrown away');
});

test('#598 stopped halfway or the app closed: the copies left behind are cleaned up, the person\'s repository untouched', async (t) => {
  const person = personRepo(t, { 'src/math.js': MATH });
  const before = snapshot(person);
  const root = temp(t, 'probe-copies-598-');
  const step = copyStep();
  const { dir } = await step.makeThrowawayCopy({ repo: person.repo, root });
  write(dir, { 'NOTES.md': 'halfway\n' });
  git(dir, 'add', 'NOTES.md');
  git(dir, 'commit', '-q', '-m', 'probe: halfway');
  // the run stops here: nobody calls removeThrowawayCopy; the next start cleans up
  await step.cleanupThrowawayCopies(root);
  assert.equal(fs.existsSync(dir), false, 'the copy left behind is gone');
  assert.deepEqual(snapshot(person), before);
});

test('#598 the break on purpose changes one source file with logic, never a test, a doc or a config', async (t) => {
  const dir = temp(t, 'probe-break-598-');
  write(dir, {
    'src/math.js': MATH,
    'test/math.test.js': MATH_TEST,
    'README.md': '# Shop\n\nreturn a + b\n',
    'package.json': '{ "name": "shop", "scripts": { "test": "node test/math.test.js" } }\n',
  });
  const result = await breakStep().breakOnPurpose({ dir });
  assert.ok(result, 'something was broken');
  assert.equal(String(result.file).replace(/\\/g, '/'), 'src/math.js');
  assert.ok(String(result.description || '').length > 0, 'it says what it broke, for the report');
  assert.notEqual(fs.readFileSync(path.join(dir, 'src', 'math.js'), 'utf8'), MATH, 'the source file changed');
  assert.equal(fs.readFileSync(path.join(dir, 'test', 'math.test.js'), 'utf8'), MATH_TEST, 'the test untouched');
  assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), '# Shop\n\nreturn a + b\n', 'the doc untouched');
});

test('#598 the break on purpose never touches an import or export line', async (t) => {
  const dir = temp(t, 'probe-break-598-');
  // every line but the last one would have a swap (a + b, a - b): only the last may change
  const mod = 'import { a } from \'./a\'; // a + b\nexport const sum = (x, y) => x + y;\nconst twice = (x) => x + x;\n';
  write(dir, { 'src/mod.js': mod });
  const result = await breakStep().breakOnPurpose({ dir });
  assert.ok(result, 'something was broken');
  const lines = fs.readFileSync(path.join(dir, 'src', 'mod.js'), 'utf8').split('\n');
  assert.equal(lines[0], 'import { a } from \'./a\'; // a + b');
  assert.equal(lines[1], 'export const sum = (x, y) => x + y;');
  assert.notEqual(lines[2], 'const twice = (x) => x + x;', 'the plain line changed instead');
});

test('#598 the break on purpose prefers a line that returns, even in a later file', async (t) => {
  const dir = temp(t, 'probe-break-598-');
  const first = 'let total = 0;\ntotal = total + 1;\n';
  const later = 'function sub(a, b) {\n  return a - b;\n}\n';
  write(dir, { 'src/a.js': first, 'src/b.js': later });
  const result = await breakStep().breakOnPurpose({ dir });
  assert.equal(String(result?.file).replace(/\\/g, '/'), 'src/b.js');
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'a.js'), 'utf8'), first, 'the first file untouched');
  assert.notEqual(fs.readFileSync(path.join(dir, 'src', 'b.js'), 'utf8'), later);
});

test('#598 the break on purpose finds nothing to break in a copy with no logic', async (t) => {
  const dir = temp(t, 'probe-break-598-');
  write(dir, { 'README.md': '# Notes\n', 'docs/guide.md': 'Some text.\n', 'config.json': '{ "a": 1 }\n' });
  const result = await breakStep().breakOnPurpose({ dir });
  assert.equal(result == null, true);
  assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), '# Notes\n');
});
