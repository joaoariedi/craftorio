// #773: what makes a missing tool there, in the folder of the project's copy: a Node script's tool comes with its
// folder's dependency install (npm, pnpm, yarn, bun, with or without a lockfile; a monorepo's at the root holding the
// lockfile); a language runtime is named with the project's own setup command; an executable of the dependencies'
// folder is the runtime, else the setup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { missingTools } = require('../../domains/project/import-readings');
const { projectSetupOf } = require('../../domains/machine/install-commands');
const { dependencyInstallCommand, missingDeps, missingPackageDeps } = require('../../engine/deps-cache');

function fixture(t, files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'import-readings-773-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), body);
  }
  return folder;
}

const VITEST = JSON.stringify({ scripts: { test: 'vitest run' } });
const lacking = (...tools) => ({ installed: (/** @type {string} */ tool) => !tools.includes(tool) });

test('#773 the dependency install of each package manager, with and without its lockfile (the cache\'s own install)', () => {
  assert.equal(dependencyInstallCommand('npm', { lockfile: 'package-lock.json' }), 'npm ci --no-audit --no-fund --ignore-scripts');
  assert.equal(dependencyInstallCommand('npm', { lockfile: null, ignoreScripts: false }), 'npm install');
  assert.equal(dependencyInstallCommand('pnpm', { lockfile: 'pnpm-lock.yaml' }), 'pnpm install --frozen-lockfile --ignore-scripts');
  assert.equal(dependencyInstallCommand('yarn', { lockfile: null }), 'yarn install --ignore-scripts');
  assert.equal(dependencyInstallCommand('bun', { lockfile: 'bun.lock' }), 'bun install --frozen-lockfile --ignore-scripts');
  assert.equal(dependencyInstallCommand('bun', { lockfile: null, ignoreScripts: false }), 'bun install');
  assert.equal(dependencyInstallCommand('deno', { lockfile: null }), 'npm install --ignore-scripts');
});

test('#773 a Node project never installed is found with or without a lockfile, and not once installed', (t) => {
  assert.deepEqual(missingPackageDeps(fixture(t, { 'package.json': VITEST })), { manager: 'npm', lockfile: null });
  assert.deepEqual(missingPackageDeps(fixture(t, { 'package.json': JSON.stringify({ packageManager: 'pnpm@9.1.0' }) })), { manager: 'pnpm', lockfile: null });
  assert.deepEqual(missingPackageDeps(fixture(t, { 'package.json': VITEST, 'yarn.lock': '' })), { manager: 'yarn', lockfile: 'yarn.lock' });
  assert.deepEqual(missingPackageDeps(fixture(t, { 'package.json': VITEST, 'bun.lock': '{}' })), { manager: 'bun', lockfile: 'bun.lock' });
  assert.equal(missingPackageDeps(fixture(t, { 'package.json': VITEST, 'bun.lock': '{}', 'node_modules/vitest/package.json': '{}' })), null);
  assert.equal(missingPackageDeps(fixture(t, { 'package.json': VITEST, 'node_modules/.package-lock.json': '{}' })), null);
  assert.equal(missingPackageDeps(fixture(t, { 'README.md': '# x\n' })), null);
});

test('#773 rule_check\'s missingDeps and the onboarding read "installed" the same way (Yarn 2+ state file, Plug\'n\'Play)', (t) => {
  for (const installed of ['node_modules/.yarn-integrity', 'node_modules/.yarn-state.yml', '.pnp.cjs']) {
    const folder = fixture(t, { 'package.json': VITEST, 'yarn.lock': '', [installed]: '' });
    assert.equal(missingDeps(folder), null, installed);
    assert.equal(missingPackageDeps(folder), null, installed);
  }
  assert.deepEqual(missingDeps(fixture(t, { 'package.json': VITEST, 'package-lock.json': '{}' })), { lockfile: 'package-lock.json', manager: 'npm', install: 'npm ci --no-audit --no-fund' });
});

test('#773 a monorepo\'s package script names the install at the root holding the lockfile, by its manager', (t) => {
  const root = fixture(t, {
    'package.json': JSON.stringify({ private: true }),
    'pnpm-lock.yaml': '',
    'pnpm-workspace.yaml': 'packages:\n  - web\n',
    'web/package.json': VITEST,
  });
  const tools = missingTools({ folder: root, runDefaults: { test_command: 'cd web && pnpm test' } }, null, lacking('vitest'));
  assert.deepEqual(tools, [{ tool: 'vitest', install: 'pnpm install --frozen-lockfile --ignore-scripts', folder: path.resolve(root), dependencies: true }]);
});

test('#773 a package script\'s tool says the exact install and the copy\'s folder it runs in', (t) => {
  for (const [lock, command] of [[null, 'npm install --ignore-scripts'], ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile --ignore-scripts'], ['yarn.lock', 'yarn install --frozen-lockfile --ignore-scripts'], ['bun.lock', 'bun install --frozen-lockfile --ignore-scripts']]) {
    const folder = fixture(t, { 'package.json': VITEST, ...(lock ? { [lock]: '' } : {}) });
    const [vitest] = missingTools({ folder }, null, lacking('vitest'));
    assert.deepEqual(vitest, { tool: 'vitest', install: command, folder: path.resolve(folder), dependencies: true }, String(lock));
  }
});

test('#773 a missing language runtime is named with the project\'s setup command (Go, Python), never a vendor/ binary', (t) => {
  const go = fixture(t, { 'go.mod': 'module example.test/app\n', 'app_test.go': 'package app\n' });
  assert.deepEqual(missingTools({ folder: go }, null, lacking('go')), [{ tool: 'go', runtime: 'Go', install: 'https://go.dev/dl/', setup: 'go mod download', folder: path.resolve(go) }]);
  const py = fixture(t, { 'requirements.txt': 'pytest\n' });
  const tools = missingTools({ folder: py, runDefaults: { test_command: 'python3 -m pytest' } }, null, lacking('python3', 'python', 'py'));
  assert.deepEqual(tools.map(({ runtime, setup }) => [runtime, setup]), [['Python', 'python -m pip install -r requirements.txt']]);
});

test('#773 PHP there but its dependencies not installed: the vendor/ binary comes with composer install', (t) => {
  const php = fixture(t, { 'composer.json': JSON.stringify({ 'require-dev': { 'phpunit/phpunit': '^10' } }), 'phpunit.xml': '<phpunit/>\n' });
  const [phpunit] = missingTools({ folder: php }, null, lacking('vendor/bin/phpunit', 'vendor\\bin\\phpunit'));
  assert.equal(phpunit.install, 'composer install');
  assert.equal(phpunit.dependencies, true);
  assert.deepEqual(projectSetupOf((f) => f === 'composer.json').runtimes.map(({ name }) => name), ['PHP', 'Composer']);
});
