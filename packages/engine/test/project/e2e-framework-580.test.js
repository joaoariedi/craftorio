// #580: a project's E2E suite is found by its framework, not only by an npm script. Acceptance tests, written before
// the code. Seam: detectE2eCommand(folder) of project-run-defaults.js → the command that runs the project's E2E
// suite, or null. A script of the project wins; without one, the framework it has installed and configured runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectE2eCommand } = require('../../domains/project/project-run-defaults');

function folder(t, pkg, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-framework-580-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries({ 'package.json': JSON.stringify(pkg), ...files })) fs.writeFileSync(path.join(dir, rel), text);
  return dir;
}

test('#580 a Playwright project with no e2e script runs its suite with playwright test', (t) => {
  const dir = folder(t, { name: 'shop', scripts: { test: 'vitest run' }, devDependencies: { '@playwright/test': '^1.50.0' } }, { 'playwright.config.ts': 'export default {};\n' });
  assert.match(String(detectE2eCommand(dir)), /\bplaywright test\b/);
});

test('#580 a Cypress project with no e2e script runs its suite with cypress run', (t) => {
  const dir = folder(t, { name: 'shop', devDependencies: { cypress: '^14.0.0' } }, { 'cypress.config.js': 'module.exports = { e2e: {} };\n' });
  assert.match(String(detectE2eCommand(dir)), /\bcypress run\b/);
});

test('#580 the project\'s own e2e script still wins over its framework', (t) => {
  const dir = folder(t, { name: 'shop', scripts: { e2e: 'playwright test --project=chromium' }, devDependencies: { '@playwright/test': '^1.50.0' } }, { 'playwright.config.ts': 'export default {};\n' });
  assert.equal(detectE2eCommand(dir), 'npm run e2e');
});

// #580: e2e_lanes 'all' (scripts/e2e.js's --all-lanes) is a run default only for Craftorio's own runner
const lanesOf = (dir) => require('../../domains/project/project-run-defaults').runDefaultsWith({ project: { folder: dir } }).e2e_lanes;
const OWN = { 'e2e-suites.json': '{"suites":[]}\n' };

test('#580 a project whose test:e2e runs its own scripts/e2e.js, with e2e-suites.json, runs every lane', (t) => {
  const dir = folder(t, { name: 'own', scripts: { 'test:e2e': 'node scripts/e2e.js' } }, OWN);
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'scripts', 'e2e.js'), '// runner\n');
  assert.equal(lanesOf(dir), 'all');
});

test('#580 a project with e2e-suites.json but another E2E runner gets no all-lanes default', (t) => {
  const dir = folder(t, { name: 'shop', scripts: { 'test:e2e': 'playwright test' }, devDependencies: { '@playwright/test': '^1.50.0' } }, OWN);
  assert.notEqual(lanesOf(dir), 'all');
});

test('#580 a test:e2e naming scripts/e2e.js that the project does not have gets no all-lanes default', (t) => {
  const dir = folder(t, { name: 'gone', scripts: { 'test:e2e': 'node scripts/e2e.js' } }, OWN);
  assert.notEqual(lanesOf(dir), 'all');
});

test('#580 a project with no E2E framework and no script has no E2E command', (t) => {
  assert.equal(detectE2eCommand(folder(t, { name: 'lib', scripts: { test: 'node --test' } })), null);
});
