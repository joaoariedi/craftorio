// The Oracle's checker (packages/engine/domains/oracle/oracle-check.js): the command runs with the
// suite's allowlisted environment (packages/engine/engine/child-env.js), and an argument that names a
// path must resolve inside the scratch checkout, symbolic links included.
// Seam: runCheck on a small git repository in a temp folder (node runs a tiny script; no model call),
// and checkPathArgs on a folder with a junction / symbolic link.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runCheck, checkPathArgs } = require('../../domains/oracle/oracle-check');

const SECRETS = { AWS_SECRET_ACCESS_KEY: 'x', ANTHROPIC_API_KEY: 'x', GITHUB_TOKEN: 'x', SSH_AUTH_SOCK: 'x' };

function withEnv(t, vars) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  t.after(() => {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

const tmpDir = (t, prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};

// a repository with one commit on `main`: keys.js prints the names of its environment
function repoWith(t, files) {
  const root = tmpDir(t, 'oracle-check-');
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return { root, repo, checksDir: path.join(root, 'checks') };
}

test('the checker runs the command with the allowlisted environment: PATH passes, keys and tokens do not', { timeout: 60000 }, async (t) => {
  withEnv(t, SECRETS);
  const { repo, checksDir } = repoWith(t, { 'keys.js': "for (const k of Object.keys(process.env)) console.log('KEY ' + k.toUpperCase());\n" });
  const out = await runCheck({ folder: repo, branch: 'main', command: 'node keys.js', checksDir });
  assert.equal(out.ok, true, out.text);
  const keys = out.text.split(/\r?\n/).filter((l) => l.startsWith('KEY ')).map((l) => l.slice(4));
  assert.ok(keys.includes('PATH'), keys.join(','));
  assert.ok(keys.includes('CRAFTORIO_SIMULATION_ONLY'), keys.join(','));
  for (const k of Object.keys(SECRETS)) assert.ok(!keys.includes(k), `${k} must not reach a check`);
});

test('the checker runs a test file of the checkout; a path that leaves the checkout is refused before it runs', { timeout: 60000 }, async (t) => {
  const { root, repo, checksDir } = repoWith(t, { 'test/a.test.js': "require('node:test')('a', () => {});\n" });
  fs.writeFileSync(path.join(root, 'outside.test.js'), "require('node:test')('outside', () => {});\n");
  const ok = await runCheck({ folder: repo, branch: 'main', command: 'node --test test/a.test.js', checksDir });
  assert.equal(ok.ok, true, ok.text);
  const outside = path.join(root, 'outside.test.js');
  for (const command of ['node --test ../../outside.test.js', `node --test ${outside}`, `node --test --test-reporter-destination=${outside} test/a.test.js`]) {
    // on Windows an absolute path (C:\…, RUNNER~1) is refused earlier, as an argument that is not plain: refused either way
    await assert.rejects(runCheck({ folder: repo, branch: 'main', command, checksDir }), /names a path outside|plain arguments only/, command);
  }
  assert.deepEqual(fs.readdirSync(checksDir), [], 'the scratch checkout is removed after a refusal');
});

test('checkPathArgs: a symbolic link inside the checkout that points outside is refused; plain arguments pass', (t) => {
  const root = tmpDir(t, 'oracle-check-links-');
  const dir = path.join(root, 'checkout');
  const outside = path.join(root, 'outside');
  const modules = path.join(root, 'project-node_modules');
  for (const d of [path.join(dir, 'test'), outside, path.join(modules, 'jest')]) fs.mkdirSync(d, { recursive: true });
  fs.symlinkSync(outside, path.join(dir, 'link'), 'junction');
  fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'junction');
  assert.throws(() => checkPathArgs(['node', '--test', 'link/x.test.js'], dir), /"link\/x.test.js" names a path outside/);
  assert.throws(() => checkPathArgs(['mvn', '-f', '../outside/pom.xml', 'test'], dir), /outside/);
  assert.throws(() => checkPathArgs(['mvn', '-pl', 'core,../outside', 'test'], dir), /outside/);
  assert.throws(() => checkPathArgs(['node', 'node_modules/jest/x.js'], dir), /outside/, 'the node_modules link only with its root');
  for (const argv of [['node', '--test', 'test/a.test.js'], ['go', 'test', './...'], ['gradle', ':app:test', '--tests', 'com.x.FooTest'],
    ['mvn', '-pl', 'core', '-Dtest=FooTest', 'verify'], ['npm', 'test', '--', 'test/new.test.js'], ['pytest', '-x', 'tests/test_a.py::test_b']]) {
    assert.doesNotThrow(() => checkPathArgs(argv, dir), argv.join(' '));
  }
  assert.doesNotThrow(() => checkPathArgs(['node', 'node_modules/jest/x.js'], dir, [modules]));
});
