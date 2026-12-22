// #694: a Playwright suite in a subfolder was never found: a two-folder project (frontend/ with Playwright,
// backend/ with node --test, nothing runnable at the root) was imported with E2E off and kind backend. The E2E
// suite is now looked for in the subfolders the unit-command detection walks, written `cd <folder> && <command>`
// (the form the suite step reads, filtered-command.js cdPrefix), the folder with an E2E config first; its folder's
// UI folder comes with it. A root suite still wins.
// Seams: detectE2eCommand and runDefaultsWith (packages/engine/domains/project/project-run-defaults.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectE2eCommand, runDefaultsWith } = require('../../domains/project/project-run-defaults');

const json = (v) => JSON.stringify(v, null, 2);
// the layout of craftorio-demo-split: a page served by frontend/server.js, its script in frontend/src/
const SPLIT = {
  'README.md': '# Split\n',
  'frontend/package.json': json({ name: 'frontend', scripts: { start: 'node server.js', e2e: 'playwright test' }, devDependencies: { '@playwright/test': '^1.50.0' } }),
  'frontend/playwright.config.js': 'module.exports = { testDir: "e2e" };\n',
  'frontend/server.js': 'require("http").createServer((q, s) => s.end("<!doctype html><main id=app></main><script src=/src/app.js></script>")).listen(3000);\n',
  'frontend/src/app.js': 'document.getElementById("app").textContent = "Hello";\n',
  'frontend/e2e/home.spec.js': 'const { test } = require("@playwright/test");\ntest("home", async () => {});\n',
  'backend/package.json': json({ name: 'backend', scripts: { test: 'node --test' } }),
  'backend/index.js': 'module.exports = {};\n',
  'backend/test/index.test.js': 'require("node:test")("ok", () => {});\n',
};

function folderWith(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-defaults-694-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}

const defaultsOf = (folder) => runDefaultsWith({ project: { id: 'split', folder }, profile: null, defaultBranch: 'main' });

test('#694 detectE2eCommand finds a subfolder\'s Playwright suite, with its cd prefix', (t) => {
  assert.equal(detectE2eCommand(folderWith(t, SPLIT)), 'cd frontend && npm run e2e');
  const noScript = { ...SPLIT, 'frontend/package.json': json({ name: 'frontend', devDependencies: { '@playwright/test': '^1.50.0' } }) };
  assert.equal(detectE2eCommand(folderWith(t, noScript)), 'cd frontend && npx playwright test');
});

test('#694 the run defaults of a two-folder project run its subfolder\'s E2E suite and know its UI folder', (t) => {
  const d = defaultsOf(folderWith(t, SPLIT));
  assert.deepEqual(
    { e2e_tests: d.e2e_tests, e2e_command: d.e2e_command, e2e_folder: d.e2e_folder, test_command: d.test_command },
    { e2e_tests: 'write_and_run', e2e_command: 'cd frontend && npm run e2e', e2e_folder: 'frontend', test_command: '(cd backend && npm test)' },
  );
  assert.ok(d.ui_folders.includes('frontend/src/'), JSON.stringify(d.ui_folders));
  assert.notEqual(d.kind, 'backend');
});

test('#694 with two candidates the folder with the E2E config wins', (t) => {
  const two = { ...SPLIT, 'admin/package.json': json({ name: 'admin', scripts: { 'test:e2e': 'node e2e.js' } }) };
  assert.equal(detectE2eCommand(folderWith(t, two)), 'cd frontend && npm run e2e');
});

test('#694 a root suite still wins over a subfolder one', (t) => {
  const root = { ...SPLIT, 'package.json': json({ name: 'split', scripts: { 'test:e2e': 'node scripts/e2e.js' } }), 'index.html': '<!doctype html><main></main>\n' };
  assert.equal(detectE2eCommand(folderWith(t, root)), 'npm run test:e2e');
  const d = defaultsOf(folderWith(t, root));
  assert.deepEqual({ e2e_command: d.e2e_command, e2e_folder: d.e2e_folder }, { e2e_command: 'npm run test:e2e', e2e_folder: undefined });
});
