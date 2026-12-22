// #773: a project that needs a tool the machine lacks must not be stuck at activation (layer 1 onboarding test,
// N40 and N41). A JavaScript clone without node_modules (every fresh clone) offers to install its dependencies in
// the workspace's copy whatever its package manager (npm with or without a lockfile, pnpm, yarn), and what keeps
// it inactive names that folder; a PHP project on a machine without PHP names the runtime and the project's own
// setup command (`composer install`), never a binary inside vendor/.
// Fakes: git (ls-remote and clone write the files) and install; the missing tools come from the simulated run's
// E2E hook (CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS), never from this machine's PATH. No network, no npm.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loadArea = () => require('../../service/areas/project-onboarding');
const projects = require('../../domains/project/projects');

const GITHUB = 'https://github.com/acme/widgets.git';
const HOOK = 'CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onboarding-missing-tools-773-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

function missingTools(t, list) {
  const before = process.env[HOOK];
  process.env[HOOK] = list;
  t.after(() => { if (before === undefined) delete process.env[HOOK]; else process.env[HOOK] = before; });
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

// a fake git whose clone writes `files` into the clone's folder (args[2])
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

async function imported(t, files) {
  const root = tmp(t);
  const installs = [];
  const projectsDir = path.join(root, 'projects');
  const ob = loadArea().createOnboarding({
    projectsDir,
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
    install: async (cmd, args, opts) => {
      installs.push({ cmd, args: [...args], cwd: opts && opts.cwd });
      return { code: 0, output: 'added 1 package' };
    },
  });
  const { projectId } = await ob.start({ name: 'Widgets', repo: GITHUB });
  const end = await until(ob, projectId, (x) => x.status === 'ready' || x.status === 'blocked', 'the clone ends ready');
  return { ob, installs, projectId, end, folder: projects.readProject(projectsDir, projectId).folder };
}

const VITEST = JSON.stringify({ name: 'widgets', version: '1.0.0', scripts: { test: 'vitest run' }, devDependencies: { vitest: '^2.0.0' } });

test('#773 N40 O3: an npm project without a lockfile nor node_modules offers to install its dependencies in the copy', async (t) => {
  missingTools(t, 'vitest');
  const { ob, installs, projectId, end, folder } = await imported(t, { 'package.json': VITEST });
  assert.equal(end.deps?.status, 'missing', `no install offered: ${JSON.stringify({ status: end.status, deps: end.deps, missingTools: end.missingTools })}`);
  assert.match(end.deps.command, /^npm install\b/);
  await ob.installDeps(projectId);
  assert.equal(installs.length, 1);
  assert.equal(path.resolve(installs[0].cwd), path.resolve(folder));
});

test('#773 N40: a pnpm project offers pnpm install by its lockfile', async (t) => {
  missingTools(t, 'vitest');
  const { end } = await imported(t, { 'package.json': VITEST, 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" });
  assert.equal(end.deps?.status, 'missing', `no install offered: ${JSON.stringify({ status: end.status, deps: end.deps })}`);
  assert.match(end.deps.command, /^pnpm install\b/);
});

test('#773 N40: what keeps the project inactive names the workspace copy where to run the install', async (t) => {
  missingTools(t, 'vitest');
  const { ob, projectId, folder } = await imported(t, { 'package.json': VITEST });
  assert.throws(() => ob.finish(projectId), (e) => {
    assert.ok(e.message.includes(folder), `the message does not name the copy ${folder}: ${e.message}`);
    return true;
  });
});

test('#773 N41 O5: a PHP project on a machine without PHP names the runtime and composer install', async (t) => {
  missingTools(t, 'php,composer,vendor/bin/phpunit,vendor\\bin\\phpunit');
  const composer = JSON.stringify({ name: 'acme/widgets', 'require-dev': { 'phpunit/phpunit': '^10' } });
  const { end } = await imported(t, { 'composer.json': composer, 'phpunit.xml': '<phpunit/>\n' });
  const tools = (end.missingTools || []).map(({ tool }) => tool);
  assert.ok(tools.includes('php'), `the PHP runtime is not named: ${JSON.stringify(end.missingTools)}`);
  assert.ok(!tools.some((tool) => /vendor[\\/]bin/.test(tool)), `a binary inside vendor/ is named: ${JSON.stringify(end.missingTools)}`);
  assert.ok((end.missingTools || []).some(({ install, setup }) => /composer install/.test(`${install || ''} ${setup || ''}`)), `no composer install: ${JSON.stringify(end.missingTools)}`);
});
