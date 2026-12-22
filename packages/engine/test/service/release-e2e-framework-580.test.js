// #580: the E2E suite of a release run: found by the project's framework, and Craftorio's own flag (--all-lanes) given
// only to Craftorio's own runner (scripts/e2e.js). Acceptance tests, written before the code.
// Seam: releases:start (a simulation), then the command its `e2e` step runs, rendered from the inputs the run got.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadWorkflow, render } = require('../../engine/workflow');
const { makeService, roadmapProject } = require('./helpers');

const RELEASE = path.join(__dirname, '..', '..', '..', '..', 'workflows', 'release.yaml');

// { suite, command } of the release run of a project with these files
async function releaseE2e(t, name, files) {
  const { service, api } = makeService(t);
  const p = await roadmapProject(api, service.workspace(), t, [1], name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(p.folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(p.folder, rel), text);
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: p.folder, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  const { runId } = await api['releases:start']({ projectId: p.id, version: 'v1.0.0', simulated: true });
  const { inputs } = api['runs:active']().find((r) => r.runId === runId);
  const step = loadWorkflow(RELEASE).steps.find((s) => s.id === 'e2e');
  return { suite: inputs.e2e_suite || 'run', command: render(step.command, { inputs, worktree_dir: p.folder }) };
}

test('#580 the release of a Playwright project with no test:e2e script runs its E2E suite, without --all-lanes', async (t) => {
  const { suite, command } = await releaseE2e(t, 'release-playwright-580', {
    'package.json': JSON.stringify({ name: 'shop', scripts: { test: 'vitest run' }, devDependencies: { '@playwright/test': '^1.50.0' } }),
    'playwright.config.ts': 'export default {};\n',
    'index.html': '<!doctype html><h1>Shop</h1>\n',
  });
  assert.equal(suite, 'run');
  assert.match(command, /\bplaywright test\b/);
  assert.doesNotMatch(command, /--all-lanes/);
});

test('#580 the release of a project with its own test:e2e runner never gets --all-lanes, even with an e2e-suites.json', async (t) => {
  const { suite, command } = await releaseE2e(t, 'release-own-runner-580', {
    'package.json': JSON.stringify({ name: 'shop', scripts: { 'test:e2e': 'playwright test' }, devDependencies: { '@playwright/test': '^1.50.0' } }),
    'playwright.config.ts': 'export default {};\n',
    'index.html': '<!doctype html><h1>Shop</h1>\n',
    'e2e-suites.json': JSON.stringify({ suites: [] }),
  });
  assert.equal(suite, 'run');
  assert.equal(command.trim(), 'npm run test:e2e');
});

test('#580 the release of a project with no E2E suite skips it', async (t) => {
  const { suite } = await releaseE2e(t, 'release-no-e2e-580', { 'package.json': JSON.stringify({ name: 'lib', scripts: { test: 'node --test' } }) });
  assert.equal(suite, 'skip');
});

test('#580 Craftorio\'s own runner (scripts/e2e.js) keeps --all-lanes at release', async (t) => {
  const { suite, command } = await releaseE2e(t, 'release-craftorio-580', {
    'package.json': JSON.stringify({ name: 'craftorio', scripts: { 'test:e2e': 'node scripts/e2e.js' }, devDependencies: { '@playwright/test': '^1.50.0' } }),
    'playwright.config.js': 'module.exports = {};\n',
    'scripts/e2e.js': '// --all-lanes: the @slow and @webgl scenarios too\n',
    'index.html': '<!doctype html><h1>Craftorio</h1>\n',
    'e2e-suites.json': JSON.stringify({ suites: [] }),
  });
  assert.equal(suite, 'run');
  assert.match(command, /^npm run test:e2e\b.*--all-lanes\b/);
});
