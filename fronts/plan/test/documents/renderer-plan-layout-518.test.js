// #518 small layout breaks of the plan front, in the renderer harness (packages/ui-kit/test/renderer-app-harness.js,
// a fake DOM with a fake window.api):
// - Documents › Compare versions with no change yet: the changes list (#docs-changes, DocsDiff.cards) and the
//   change's page (#docs-diff, docs.js renderDiff) both wrote "No change yet: select a passage and ask the
//   writer.", so the empty state showed twice. It shows once.
// - Mockups with no kit: "Generate the project's UI kit" and "Draw a draft without a kit" are a .btn holding an
//   icon and a label; without .btn-icon (style.css: inline-flex with a 6 px gap) the icon touched its label.
// - Documents keeps the steps on one line without reserving a second column for the title.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const PROJECT = { id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' };
const ITEMS = [{ item: 'write-doc', stage: 'design', docs: [{ doc: 'spec', file: 'docs/work/write-doc/spec.md', status: 'draft' }] }];
const SPEC_MD = '# Write doc\n\n## Requirements\n\n**R1. Documents screen.** The list of the work items.\n';
const SPEC_DOC = { item: 'write-doc', doc: 'spec', status: 'draft', source: { file: 'docs/work/write-doc/spec.md', markdown: SPEC_MD }, translation: null };

async function appOn(view, api) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: { listProjects: async () => [PROJECT], getSettings: async () => ({ lastProject: 'p1' }), ...api },
  });
  await app.boot();
  app.run(`showView('${view}')`);
  await app.settle(10);
  return app;
}

const count = (s, part) => s.split(part).length - 1;

test('#518 Compare versions with no change yet says "No change yet" once', async () => {
  const app = await appOn('docs', {
    listDocItems: async () => ITEMS,
    readDoc: async () => SPEC_DOC,
    listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
  });
  await app.run("DocsActions.openDoc('write-doc', 'spec')");
  await app.settle(10);
  await app.click('#t-docs-tab-diff', { dataset: { docsTab: 'diff' }, attrs: { 'data-docs-tab': 'diff' }, within: ['#docs-editor'] });
  await app.settle(10);
  const page = `${text(app.el('#docs-changes').innerHTML)} ${text(app.el('#docs-diff').innerHTML)}`;
  assert.equal(count(page, 'No change yet'), 1, `the Compare versions page: ${page.replace(/\s+/g, ' ').trim()}`);
});

test('#518 the Mockups empty state\'s icon buttons keep a gap between icon and label (.btn-icon)', async () => {
  const app = await appOn('mockups', { listMockups: async () => [], readMockupKit: async () => null });
  const html = String(app.el('#mockups-body').innerHTML || '');
  for (const id of ['mockups-build-kit', 'mockups-kit-sketch']) {
    const tag = new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`).exec(html)?.[0];
    assert.ok(tag, `the ${id} button is drawn: ${text(html).replace(/\s+/g, ' ').slice(0, 200)}`);
    assert.match(/class="([^"]*)"/.exec(tag)[1], /\bbtn-icon\b/, `${id}: ${tag}`);
  }
});

// a declaration of docs.css: the last one of the rules whose selector is exactly `selector` (comments stripped)
function docsDecl(selector, prop) {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'views', 'docs', 'docs.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const bodies = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].trim() === selector).map((m) => m[2]);
  const values = bodies.flatMap((b) => b.split(';').map((d) => d.split(':')).filter(([p]) => p.trim() === prop).map(([, ...v]) => v.join(':').trim()));
  return values.at(-1) ?? '';
}
test('#753 the active approval toast stays to the left of the document header and writer', () => {
  const toast = 'body:has(#view-docs:not(.hidden) #docs-editor-area:not(.hidden) #docs-writer-drawer:not([hidden])) .toast';
  assert.equal(docsDecl(toast, 'bottom'), 'auto');
  assert.equal(docsDecl(toast, 'left'), '12px');
  assert.equal(docsDecl(toast, 'right'), 'auto');
  assert.equal(docsDecl(toast, 'max-width'), 'calc(var(--rail-width) + var(--area-menu-width) - 24px)');
  assert.equal(docsDecl(toast, 'max-height'), 'min(25dvh, 128px)');
  assert.equal(docsDecl(toast, 'overflow'), 'auto');
});

test('#518 the document title appears once and the steps stay on one scrollable line', async () => {
  const app = await appOn('docs', {
    listDocItems: async () => [{ ...ITEMS[0], title: 'Export runs as CSV' }],
    readDoc: async () => SPEC_DOC,
    listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
  });
  await app.run("DocsActions.openDoc('write-doc', 'spec')");
  const head = app.el('#docs-editor-head').innerHTML;
  assert.equal(count(text(head), 'Export runs as CSV'), 1);
  assert.doesNotMatch(head, /docs-itemhead|docs-title-prefix/);
  assert.match(head, /data-testid="doc-stepper"/);
  assert.equal(docsDecl('.docs-stepper', 'display'), 'flex');
  assert.equal(docsDecl('.docs-stepper', 'flex-wrap') || 'nowrap', 'nowrap');
  assert.equal(docsDecl('.docs-stepper', 'justify-content'), 'safe center');
  assert.equal(docsDecl('.docs-stepper', 'overflow-x'), 'auto');
});
