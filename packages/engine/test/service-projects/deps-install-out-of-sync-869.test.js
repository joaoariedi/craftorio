// #869: a project whose lockfile is out of sync with its package.json (package-lock.json misses a dependency
// package.json declares, common in real projects) must still get its dependencies installed, by the import's
// "install the dependencies" button and by a run's ensureDeps: the frozen install (npm ci, pnpm / yarn
// --frozen-lockfile) fails, then the non-frozen install that does not write the lock runs, with --ignore-scripts
// kept as the project's setting. When the install still fails, the reason line shows, not npm's
// "A complete log of this run can be found in" line. An in-sync lockfile keeps the frozen install alone. With several
// lockfiles, the most recent one whose manager is installed (deps.skipped names a newer one passed over). The
// out-of-sync cases were written before the fix.
//
// Fakes stand for the package managers (the install / run boundary): no network, no real npm; the one spawned
// process is `node`, printing npm's long EUSAGE output, for runCommand's kept output.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loadArea = () => require('../../service/areas/project-onboarding');
const depsCache = require('../../engine/deps-cache');

const GITHUB = 'https://github.com/acme/widgets.git';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(t, prefix = 'deps-869-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

async function until(ob, id, pred, what) {
  let last;
  for (let i = 0; i < 300; i++) {
    last = await ob.status(id);
    if (pred(last)) return last;
    await pause(10);
  }
  assert.fail(`${what}: still ${JSON.stringify(last)}`);
}

const PKG = JSON.stringify({ name: 'widgets', version: '1.0.0', devDependencies: { '@types/js-yaml': '^4.0.9' } });
const NPM_LOCK = JSON.stringify({ name: 'widgets', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'widgets' } } });

// npm 10's output of `npm ci` on an out-of-sync lock: the reason first, then the usage, then the log path
const LOG_LINE = 'npm error A complete log of this run can be found in: /home/u/.npm/_logs/2026-12-14T17_10_02_044Z-debug-0.log';
const USAGE = Array.from({ length: 60 }, (_, i) => `npm error   --option-${i}\nnpm error     What option ${i} does, in a line long enough to fill the screen.`).join('\n');
const NPM_EUSAGE = [
  'npm error code EUSAGE',
  'npm error',
  'npm error `npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync. Please update your lock file with `npm install` before continuing.',
  'npm error',
  'npm error Missing: @types/js-yaml@4.0.9 from lock file',
  'npm error',
  'npm error Clean install a project',
  USAGE,
  LOG_LINE,
].join('\n');
const PNPM_OUTDATED = ' ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with <ROOT>/package.json\n\nNote that in CI environments this setting is true by default.';
const YARN_FROZEN = 'yarn install v1.22.22\n[1/4] Resolving packages...\nerror Your lockfile needs to be updated, but yarn was run with `--frozen-lockfile`.\ninfo Visit https://yarnpkg.com/en/docs/cli/install for documentation about this command.';

const frozen = (args) => args[0] === 'ci' || args.includes('--frozen-lockfile');

// a fake package manager: the frozen install fails with `outOfSync`'s output; any other install succeeds
// (fills node_modules like the manager would), unless `fallbackFails` gives its output
function fakeManager({ outOfSync, fallbackFails = null }) {
  const calls = [];
  const install = async (cmd, args, opts = {}) => {
    calls.push({ cmd, args: [...args], cwd: opts.cwd });
    if (args[0] === '--version') return { code: 0, output: '1.0.0', timedOut: false };
    if (frozen(args)) return { code: 1, output: outOfSync, timedOut: false };
    if (fallbackFails) return { code: 1, output: fallbackFails, timedOut: false };
    const nm = path.join(opts.cwd, 'node_modules');
    fs.mkdirSync(path.join(nm, '@types', 'js-yaml'), { recursive: true });
    for (const s of ['.package-lock.json', '.modules.yaml', '.yarn-integrity']) fs.writeFileSync(path.join(nm, s), '{}');
    return { code: 0, output: 'added 1 package', timedOut: false };
  };
  const installs = () => calls.filter((c) => c.args[0] !== '--version' && c.args[0] !== 'run');
  return { install, installs };
}

function fakeGit(files) {
  return async (args) => {
    if (args[0] === 'ls-remote') return 'abc123\tHEAD\n';
    if (args[0] === 'clone') {
      fs.mkdirSync(path.join(args[2], '.git'), { recursive: true });
      for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(args[2], rel), text);
    }
    return '';
  };
}

async function importAndInstall(t, { files, manager }) {
  const root = tmp(t);
  const ob = loadArea().createOnboarding({
    projectsDir: path.join(root, 'projects'),
    reposDir: path.join(root, 'repos'),
    git: fakeGit(files),
    cli: async () => ({ installed: true, signedIn: true }),
    jobs: {
      facts: async () => ({ commits: 1 }),
      profile: async () => ({ profile: { merge: 'local' } }),
      projectMap: async () => ({ findings: [] }),
    },
    slotsDir: path.join(root, 'locks'),
    platformCli: async () => null,
    install: manager.install,
  });
  const s = await ob.start({ name: 'Widgets', repo: GITHUB });
  const ready = await until(ob, s.projectId, (x) => x.status === 'ready', 'the clone ends ready');
  assert.equal(ready.deps && ready.deps.status, 'missing', JSON.stringify(ready.deps));
  await ob.installDeps(s.projectId);
  const end = await until(ob, s.projectId, (x) => x.deps && ['installed', 'failed'].includes(x.deps.status), 'the install ends');
  return { end, folder: ready.deps.folder };
}

test('#869 import: an npm lock out of sync with package.json installs with npm install --no-package-lock, lock untouched', async (t) => {
  const manager = fakeManager({ outOfSync: NPM_EUSAGE });
  const { end, folder } = await importAndInstall(t, { files: { 'package.json': PKG, 'package-lock.json': NPM_LOCK }, manager });
  assert.equal(end.deps.status, 'installed', `deps: ${JSON.stringify(end.deps)}`);
  const calls = manager.installs().map((c) => `${c.cmd} ${c.args.join(' ')}`);
  assert.deepEqual(calls, ['npm ci --no-audit --no-fund --ignore-scripts', 'npm install --no-package-lock --no-audit --no-fund --ignore-scripts']);
  assert.equal(fs.readFileSync(path.join(folder, 'package-lock.json'), 'utf8'), NPM_LOCK);
  assert.equal(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'), PKG);
});

test('#869 import: a pnpm lock out of sync (ERR_PNPM_OUTDATED_LOCKFILE) falls back to a non-frozen pnpm install', async (t) => {
  const manager = fakeManager({ outOfSync: PNPM_OUTDATED });
  const { end } = await importAndInstall(t, { files: { 'package.json': PKG, 'pnpm-lock.yaml': 'lockfileVersion: 9.0\n' }, manager });
  assert.equal(end.deps.status, 'installed', `deps: ${JSON.stringify(end.deps)}`);
  const calls = manager.installs();
  assert.equal(calls.length, 2, JSON.stringify(calls));
  assert.equal(calls[1].cmd, 'pnpm');
  assert.equal(calls[1].args[0], 'install');
  assert.equal(calls[1].args.includes('--frozen-lockfile'), false, calls[1].args.join(' '));
  assert.equal(calls[1].args.includes('--ignore-scripts'), true, calls[1].args.join(' '));
});

test('#869 import: a yarn lock out of sync (--frozen-lockfile error) falls back to a non-frozen yarn install', async (t) => {
  const manager = fakeManager({ outOfSync: YARN_FROZEN });
  const { end } = await importAndInstall(t, { files: { 'package.json': PKG, 'yarn.lock': '# yarn lockfile v1\n' }, manager });
  assert.equal(end.deps.status, 'installed', `deps: ${JSON.stringify(end.deps)}`);
  const calls = manager.installs();
  assert.equal(calls.length, 2, JSON.stringify(calls));
  assert.equal(calls[1].cmd, 'yarn');
  assert.equal(calls[1].args[0], 'install');
  assert.equal(calls[1].args.includes('--frozen-lockfile'), false, calls[1].args.join(' '));
  assert.equal(calls[1].args.includes('--ignore-scripts'), true, calls[1].args.join(' '));
});

test('#869 import: a failed install shows npm\'s reason line, not the log-path line', async (t) => {
  const E404 = 'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@types%2fjs-yaml - Not found\nnpm error 404\n' + LOG_LINE;
  const manager = fakeManager({ outOfSync: NPM_EUSAGE, fallbackFails: E404 });
  const { end } = await importAndInstall(t, { files: { 'package.json': PKG, 'package-lock.json': NPM_LOCK }, manager });
  assert.equal(end.deps.status, 'failed');
  assert.equal(end.deps.reason.includes('A complete log of this run'), false, end.deps.reason);
  assert.match(end.deps.reason, /404 Not Found/);
});

test('#869 import: a frozen install that fails for another reason is not retried, and shows that reason', async (t) => {
  const E401 = 'npm error code E401\nnpm error Unable to authenticate, need: Basic realm="GitHub Package Registry"\n' + LOG_LINE;
  const manager = fakeManager({ outOfSync: E401 });
  const { end } = await importAndInstall(t, { files: { 'package.json': PKG, 'package-lock.json': NPM_LOCK }, manager });
  assert.equal(end.deps.status, 'failed');
  assert.equal(manager.installs().length, 1);
  assert.equal(end.deps.reason.includes('A complete log of this run'), false, end.deps.reason);
  assert.match(end.deps.reason, /Unable to authenticate/);
});

test('#869 import: an in-sync lock still installs with the frozen install alone', async (t) => {
  const calls = [];
  const install = async (cmd, args, opts) => {
    calls.push(`${cmd} ${args.join(' ')}`);
    fs.mkdirSync(path.join(opts.cwd, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(opts.cwd, 'node_modules', '.package-lock.json'), '{}');
    return { code: 0, output: 'added 1 package' };
  };
  const { end } = await importAndInstall(t, { files: { 'package.json': PKG, 'package-lock.json': NPM_LOCK }, manager: { install } });
  assert.equal(end.deps.status, 'installed');
  assert.deepEqual(calls, ['npm ci --no-audit --no-fund --ignore-scripts']);
  assert.equal(end.deps.fallback, undefined);
});

test('#869 the reason of an out-of-sync npm lock names the lockfile and what it misses', () => {
  const { installFailureReason } = require('../../engine/deps-install');
  assert.equal(installFailureReason(NPM_EUSAGE, { lockfile: 'package-lock.json' }), 'package.json and package-lock.json are out of sync: missing @types/js-yaml@4.0.9');
  assert.match(installFailureReason(PNPM_OUTDATED), /^ERR_PNPM_OUTDATED_LOCKFILE Cannot install/);
  assert.match(installFailureReason(YARN_FROZEN), /^Your lockfile needs to be updated/);
  assert.equal(installFailureReason(LOG_LINE), '');
});

test('#869 import: the fallback that ran and why are in the state the screen reads', async (t) => {
  const manager = fakeManager({ outOfSync: NPM_EUSAGE });
  const { end } = await importAndInstall(t, { files: { 'package.json': PKG, 'package-lock.json': NPM_LOCK }, manager });
  assert.equal(end.deps.fallback, 'npm install --no-package-lock --no-audit --no-fund --ignore-scripts');
  assert.equal(end.deps.outOfSync, 'package.json and package-lock.json are out of sync: missing @types/js-yaml@4.0.9');
});

// a folder with package.json, package-lock.json and bun.lock, bun.lock the newer one (#869's project)
function twoLockfiles(t) {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'package.json'), PKG);
  fs.writeFileSync(path.join(dir, 'package-lock.json'), NPM_LOCK);
  fs.writeFileSync(path.join(dir, 'bun.lock'), '{}');
  const older = new Date('2026-08-14T00:00:00Z');
  const newer = new Date('2026-10-14T00:00:00Z');
  fs.utimesSync(path.join(dir, 'package-lock.json'), older, older);
  fs.utimesSync(path.join(dir, 'bun.lock'), newer, newer);
  return dir;
}

test('#869 several lockfiles: the most recent one whose manager is installed', (t) => {
  const { missingPackageDeps } = require('../../engine/deps-install');
  assert.deepEqual(missingPackageDeps(twoLockfiles(t), { installed: () => true }), { manager: 'bun', lockfile: 'bun.lock' });
});

test('#869 several lockfiles: a newer lockfile whose manager is missing falls back to npm and is named', (t) => {
  const { missingPackageDeps } = require('../../engine/deps-install');
  assert.deepEqual(missingPackageDeps(twoLockfiles(t), { installed: (m) => m !== 'bun' }), {
    manager: 'npm', lockfile: 'package-lock.json', skipped: [{ lockfile: 'bun.lock', manager: 'bun' }],
  });
});

test('#869 several lockfiles: the import offers the npm install and says bun.lock was passed over', async (t) => {
  const root = tmp(t);
  const ob = loadArea().createOnboarding({
    projectsDir: path.join(root, 'projects'),
    reposDir: path.join(root, 'repos'),
    git: async (args) => {
      const out = await fakeGit({ 'package.json': PKG, 'package-lock.json': NPM_LOCK, 'bun.lock': '{}' })(args);
      if (args[0] === 'clone') {
        const older = new Date('2026-08-14T00:00:00Z');
        const newer = new Date('2026-10-14T00:00:00Z');
        fs.utimesSync(path.join(args[2], 'package-lock.json'), older, older);
        fs.utimesSync(path.join(args[2], 'bun.lock'), newer, newer);
      }
      return out;
    },
    cli: async () => ({ installed: true, signedIn: true }),
    jobs: { facts: async () => ({ commits: 1 }), profile: async () => ({ profile: { merge: 'local' } }), projectMap: async () => ({ findings: [] }) },
    slotsDir: path.join(root, 'locks'),
    platformCli: async () => null,
    install: async () => ({ code: 0, output: '' }),
    managerInstalled: (m) => m !== 'bun',
  });
  const s = await ob.start({ name: 'Widgets', repo: GITHUB });
  const ready = await until(ob, s.projectId, (x) => x.status === 'ready', 'the clone ends ready');
  assert.equal(ready.deps.command, 'npm ci --no-audit --no-fund --ignore-scripts');
  assert.deepEqual(ready.deps.skipped, [{ lockfile: 'bun.lock', manager: 'bun' }]);
});

test('#869 one lockfile: the manager is not probed and the choice is unchanged', (t) => {
  const { missingPackageDeps } = require('../../engine/deps-install');
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'package.json'), PKG);
  fs.writeFileSync(path.join(dir, 'package-lock.json'), NPM_LOCK);
  const probed = [];
  const installed = (m) => { probed.push(m); return false; };
  assert.deepEqual(missingPackageDeps(dir, { installed }), { manager: 'npm', lockfile: 'package-lock.json' });
  assert.deepEqual(probed, []);
});

test('#869 runCommand keeps the reason of a long npm output (the EUSAGE line comes before the usage)', async (t) => {
  const dir = tmp(t);
  const script = path.join(dir, 'print.js');
  fs.writeFileSync(script, `process.stderr.write(${JSON.stringify(NPM_EUSAGE)}); process.exit(1);\n`);
  const r = await depsCache.runCommand('node', [script], { cwd: dir, timeoutMs: 60e3 });
  assert.equal(r.code, 1);
  assert.match(r.output, /are in sync/);
  assert.match(r.output, /Missing: @types\/js-yaml@4\.0\.9 from lock file/);
});

test('#869 run: ensureDeps falls back to npm install --no-package-lock when the lock is out of sync', async (t) => {
  const cacheDir = tmp(t, 'deps-869-cache-');
  const wt = tmp(t, 'deps-869-wt-');
  fs.writeFileSync(path.join(wt, 'package.json'), PKG);
  fs.writeFileSync(path.join(wt, 'package-lock.json'), NPM_LOCK);
  const manager = fakeManager({ outOfSync: NPM_EUSAGE });
  const r = await depsCache.ensureDeps({ workDir: wt, cacheDir, project: 'p', env: {}, run: manager.install, ignoreScripts: true });
  assert.notEqual(r.status, 'failed', JSON.stringify(r));
  const calls = manager.installs().map((c) => `${c.cmd} ${c.args.join(' ')}`);
  assert.deepEqual(calls, ['npm ci --no-audit --no-fund --ignore-scripts', 'npm install --no-package-lock --no-audit --no-fund --ignore-scripts']);
  assert.equal(fs.existsSync(path.join(wt, 'node_modules', '@types', 'js-yaml')), true);
  assert.equal(fs.readFileSync(path.join(wt, 'package-lock.json'), 'utf8'), NPM_LOCK);
});
