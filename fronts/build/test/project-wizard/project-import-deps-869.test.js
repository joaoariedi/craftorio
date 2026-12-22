// #869: the import's list of missing tools says which lockfile the install uses when a newer one's manager is not
// installed (import-deps-lockfile), the install that ran when the lockfile was out of sync with package.json
// (import-deps-fallback, after a successful install too), and a failed install's reason line (import-deps-failed).
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('@craftorio/ui-kit/test/page-pieces');
const W = require('../project-wizard-helpers');

const { PID, NAME } = W;
const FOLDER = '/ws/repos/p-new';
const MISSING = [{ tool: 'vitest', install: 'npm ci --no-audit --no-fund --ignore-scripts', folder: FOLDER, dependencies: true }];
const DEPS = { status: 'missing', manager: 'npm', lockfile: 'package-lock.json', folder: FOLDER, command: 'npm ci --no-audit --no-fund --ignore-scripts' };
const FALLBACK = 'npm install --no-package-lock --no-audit --no-fund --ignore-scripts';
const SYNC = 'package.json and package-lock.json are out of sync: missing @types/js-yaml@4.0.9';
const blocked = (deps) => ({ ...W.clone(W.READY), name: NAME, status: 'blocked', missingTools: MISSING, deps, wizard: { step: 'summary', picks: {}, finished: false } });

async function shown(deps) {
  const app = W.page({ api: { saveOnboardingWizard: async () => ({}), onboardingStatus: async () => blocked(deps) } });
  await app.boot();
  app.sandbox.ProjectImport.open({ projectId: PID, tools: true });
  await app.settle(30);
  return W.markupOf(app, 'project-import');
}

test('#869 a newer lockfile whose manager is missing: the list says which lockfile the install uses', async () => {
  const html = await shown({ ...DEPS, skipped: [{ lockfile: 'bun.lock', manager: 'bun' }] });
  const note = W.byTestId(html, 'import-deps-lockfile');
  assert.ok(note, 'the note about the lockfile');
  const text = H.visibleText(note.inner);
  assert.match(text, /bun\.lock/);
  assert.match(text, /package-lock\.json/);
});

test('#869 an out-of-sync lockfile: the install that ran and why, and the reason of a failure', async () => {
  const html = await shown({ ...DEPS, status: 'failed', fallback: FALLBACK, outOfSync: SYNC, reason: '404 Not Found - GET https://registry.npmjs.org/@types%2fjs-yaml - Not found' });
  const note = W.byTestId(html, 'import-deps-fallback');
  assert.ok(note, 'the fallback note');
  assert.ok(String(note.inner).includes(FALLBACK), note.inner);
  assert.match(H.visibleText(note.inner), /missing @types\/js-yaml@4\.0\.9/);
  const failed = W.byTestId(html, 'import-deps-failed');
  assert.match(H.visibleText(failed.inner), /404 Not Found/);
  assert.doesNotMatch(H.visibleText(failed.inner), /A complete log of this run/);
});

test('#869 after a fallback install the list still says it ran without the lockfile', async () => {
  const html = await shown({ ...DEPS, status: 'installed', fallback: FALLBACK, outOfSync: SYNC });
  assert.ok(W.byTestId(html, 'import-deps-fallback'), 'the fallback note');
  assert.equal(W.byTestId(html, 'import-install-deps'), null, 'no install button once installed');
});
