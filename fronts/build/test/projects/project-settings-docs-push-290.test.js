// #290: Project Settings › Documents gets "Commit and push automatically" (fronts/analyser/views/project/
// project-settings.js), the switch that lets the app push the documents repository after sdlc-record's merge.
// Acceptance tests written before the code.
//
// Harness: packages/ui-kit/test/agent-chat-page-harness.js (as project-settings-sections-267.test.js), the page opened
// with openProjectView('p1', { tab: 'settings' }), the Documents section opened from the left list.
// The contract (the developer renders exactly these):
// - data-testid="docs-push-switch": the switch (an <input type="checkbox">, the page's `check` row), inside
//   project-settings-section-documents, rendered (and not inside [hidden] / .hidden) only when the project's
//   documents live in another project's repository (docs.mode 'repo'); checked when the saved docs.push is true,
//   #799 and with no saved push when that repository has a remote (on by default, data-testid="docs-push-default").
// - data-testid="docs-push-warning": a one-line warning beside it, shown only when the documents project's
//   record says its repository is public (repoVisibility.value === 'public', projects.js #158) or does not know
//   (no repoVisibility recorded): by the #158 decision an unknown visibility counts as public.
// - Save sends api.updateProject(id, { docs: { mode: 'repo', project, folder, push: true } }) when the switch is on.
// - i18n keys (packages/shared/i18n/en.json and pt-BR.json): project.settings_docs_push (the label "Commit and push
//   automatically"), project.settings_docs_push_hint, project.settings_docs_push_public (the warning).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const APP = { id: 'p1', name: 'Shop', description: '', repo: 'https://github.com/o/shop.git', folder: 'C:/p/shop', exists: true, isGit: true, runDefaults: {} };
const DOCS = { id: 'docs', name: 'Shop docs', description: '', repo: 'https://github.com/o/shop-docs.git', folder: 'C:/p/shop-docs', exists: true, isGit: true, runDefaults: {} };
const EXTERNAL = { mode: 'repo', project: 'docs', folder: 'intents' };

async function documents({ docs = EXTERNAL, visibility = 'private', noRemote = false } = {}) {
  const records = [{ ...APP, ...(docs ? { docs } : {}) }, { ...DOCS, ...(noRemote ? { repo: '' } : {}), ...(visibility ? { repoVisibility: { value: visibility, repo: 'o/shop-docs', at: '2026-12-01T00:00:00.000Z' } } : {}) }];
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true }),
      listProjects: async () => JSON.parse(JSON.stringify(records)),
      listWorkflows: async () => [],
      listPipelines: async () => [],
      projectInputHints: async () => ({ runDefaults: {} }),
      updateProject: async (id, patch) => ({ ...records[0], ...JSON.parse(JSON.stringify(patch)) }),
    },
  });
  page.run("openProjectView('p1', { tab: 'settings' })");
  await settle(40);
  const nav = page.$('[data-testid="project-settings-nav-documents"]');
  assert.equal(!!nav, true, 'the Documents section is listed');
  nav.click();
  await settle(20);
  return page;
}

const q = (page, testid) => page.$(`[data-testid="${testid}"]`);
const shown = (el) => !!el && !el.closest('[hidden], .hidden');
const inDocuments = (el) => !!el && !!el.closest('[data-testid="project-settings-section-documents"]');

test('#290 Documents in another project\'s repository: the "Commit and push automatically" switch shows, #799 on by default with its line', async () => {
  const page = await documents();
  const sw = q(page, 'docs-push-switch');
  assert.deepEqual([shown(sw), inDocuments(sw), sw?.checked ?? null, shown(q(page, 'docs-push-default'))], [true, true, true, true]);
});

test('#799 the person\'s own choice: a saved push false shows the switch off, a saved push true on, neither with the default\'s line', async () => {
  const off = await documents({ docs: { ...EXTERNAL, push: false } });
  const on = await documents({ docs: { ...EXTERNAL, push: true } });
  assert.deepEqual(
    [q(off, 'docs-push-switch')?.checked, shown(q(off, 'docs-push-default')), q(on, 'docs-push-switch')?.checked, shown(q(on, 'docs-push-default'))],
    [false, false, true, false],
  );
});

test('#799 a documents repository picked in the select (not saved yet) shows the switch on with the default\'s line', async () => {
  const page = await documents({ docs: null });
  const select = page.$('#ps-docs');
  select.value = 'docs';
  select.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle(20);
  const sw = q(page, 'docs-push-switch');
  assert.deepEqual([shown(sw), sw?.checked ?? null, shown(q(page, 'docs-push-default'))], [true, true, true]);
  q(page, 'project-settings-save').click();
  await settle(20);
  const sent = page.callsTo('updateProject');
  const docs = sent[sent.length - 1]?.[1]?.docs || null;
  assert.deepEqual([docs?.mode, docs?.project, 'push' in (docs || {})], ['repo', 'docs', false], 'on, the default: no push key saved');
});

test('#290 Documents in the project\'s own repository: no push switch', async () => {
  const page = await documents({ docs: null });
  assert.equal(shown(q(page, 'docs-push-switch')), false);
});

test('#290 a saved docs.push true shows the switch on', async () => {
  const page = await documents({ docs: { ...EXTERNAL, push: true } });
  assert.equal(q(page, 'docs-push-switch')?.checked ?? null, true);
});

test('#290 a public documents repository shows the one-line warning; a private one does not', async () => {
  const pub = await documents({ visibility: 'public' });
  const priv = await documents({ visibility: 'private' });
  assert.deepEqual([shown(q(pub, 'docs-push-warning')), shown(q(priv, 'docs-push-warning'))], [true, false]);
});

test('#290 an unknown visibility of the documents repository (none recorded) counts as public: the warning shows', async () => {
  const page = await documents({ visibility: null });
  assert.equal(shown(q(page, 'docs-push-warning')), true);
});

test('#799 turning the default off and saving sends docs with push: false', async () => {
  const page = await documents();
  q(page, 'docs-push-switch').click();
  await settle(20);
  q(page, 'project-settings-save').click();
  await settle(20);
  const sent = page.callsTo('updateProject');
  const docs = sent[sent.length - 1]?.[1]?.docs || null;
  assert.deepEqual([sent.length, docs?.mode, docs?.project, docs?.push], [1, 'repo', 'docs', false]);
});

test('#290 turning the switch on and saving sends docs with push: true (a documents repository without a remote URL)', async () => {
  const page = await documents({ noRemote: true });
  const sw = q(page, 'docs-push-switch');
  assert.equal(!!sw, true, 'the switch exists');
  sw.click();
  await settle(20);
  const save = q(page, 'project-settings-save');
  assert.equal(!!save, true, 'the save button exists');
  save.click();
  await settle(20);
  const sent = page.callsTo('updateProject');
  const docs = sent[sent.length - 1]?.[1]?.docs || null;
  assert.deepEqual([sent.length, docs?.mode, docs?.project, docs?.push], [1, 'repo', 'docs', true]);
});

test('#290 the switch\'s label, hint and public warning are in en.json and pt-BR.json', () => {
  const i18n = path.join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'i18n');
  const keys = ['project.settings_docs_push', 'project.settings_docs_push_hint', 'project.settings_docs_push_public'];
  const missing = ['en.json', 'pt-BR.json'].flatMap((f) => {
    const strings = require(path.join(i18n, f));
    return keys.filter((k) => !String(strings[k] || '').trim()).map((k) => `${f}: ${k}`);
  });
  assert.deepEqual(missing, []);
});
