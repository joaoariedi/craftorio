// #264 the Documents editor (fronts/plan/views/docs/docs.js) names the item's real folder: under the
// title, the folder comes from the document's own path (readDoc's source.file, or the item's
// docs[].file from docs:list), `intents/<item>/` when the documents live in intents/ (#259), else
// `docs/work/<item>/`. The Product Owner's request ("Create the epic and one issue per phase from the
// signed-off spec <path>") named that same spec path until #376 removed its card. Acceptance tests written before the code: the real
// page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api and
// a fake window.BacklogPO whose ask() records the request. The folder is read from the item head
// (doc-folder), its text and its title attribute (the text may be cut by CSS).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = '2026-12-01-offline-mode';
const entry = (base) => ({
  item: ITEM, stage: 'design', title: 'Offline mode',
  docs: [
    { doc: 'intent', file: `${base}/${ITEM}/intent.md`, status: 'accepted', translation: null },
    { doc: 'spec', file: `${base}/${ITEM}/spec.md`, status: 'signed off', translation: null },
  ],
});
const specDoc = (base) => ({ item: ITEM, doc: 'spec', status: 'signed off', source: { file: `${base}/${ITEM}/spec.md`, markdown: '# Spec: Offline mode\n' }, translation: null });

// the Documents screen whose documents live under `base`; window.BacklogPO.ask records into `asks`
async function documents(base) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', developerMode: true }),
      listDocItems: async () => [entry(base)],
      readDoc: async () => specDoc(base),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      startRun: async () => ({ runId: 'r9' }),
    },
  });
  await app.boot();
  app.asks = [];
  // the real drawer, but its ask() only records the request
  app.sandbox.BacklogPO = { ...(app.sandbox.BacklogPO || {}), ask: async (msg) => { app.asks.push(String(msg)); } };
  app.run("showView('docs')");
  await app.settle(10);
  return app;
}
async function openSpec(app) {
  await app.run(`DocsActions.openDoc(${JSON.stringify(ITEM)}, 'spec')`);
  await app.settle(10);
}
// The folder can move within the title bar. Check its own text and tooltip.
function itemHead(app) {
  const html = app.el('#docs-editor-head').innerHTML;
  const folder = /<[^>]+data-testid="doc-folder"[^>]*>([^<]*)</.exec(html);
  assert.ok(folder, 'missing document folder');
  return { text: text(folder[1]), titles: /title="([^"]*)"/.exec(folder[0])?.[1] || '' };
}

test('#264 the editor head shows intents/<item>/ when the documents live in intents/', async () => {
  const app = await documents('intents');
  await openSpec(app);
  const head = itemHead(app);
  assert.equal(head.text.includes(`intents/${ITEM}/`), true, `head text: ${head.text}`);
  assert.equal(head.text.includes('docs/work/'), false, `head text: ${head.text}`);
});

test('#264 the editor head\'s folder title is intents/<item>/, not docs/work/', async () => {
  const app = await documents('intents');
  await openSpec(app);
  const head = itemHead(app);
  assert.equal(head.titles.includes(`intents/${ITEM}/`), true, `head titles: ${head.titles}`);
  assert.equal(head.titles.includes('docs/work/'), false, `head titles: ${head.titles}`);
});

test('#264 the editor head shows docs/work/<item>/ when the documents live there', async () => {
  const app = await documents('docs/work');
  await openSpec(app);
  const head = itemHead(app);
  assert.equal(head.text.includes(`docs/work/${ITEM}/`), true, `head text: ${head.text}`);
});

// #376 the editor's "Create epic and phase issues" card is gone (one accept, frame C5b): its request from a signed-off
// spec (named after that spec's folder) has no button left; the plan's sign-off files the issues instead
// (renderer-docs-signoff-376.test.js). The folder in the head stays covered above.

// #369 the card's filled button opens the document (it asks nothing itself)
test('#264 the card opens the spec under intents/ and asks the Product Owner nothing itself', async () => {
  const app = await documents('intents');
  const card = String(app.el('#docs-list').innerHTML || '');
  const area = card.slice(card.indexOf('docs-item-actions'));
  const primary = /<button\b[^>]*\bclass="[^"]*\bprimary\b[^"]*"[^>]*>/.exec(area)?.[0] || '';
  assert.notEqual(primary, '', 'the card has no filled button');
  const dataset = {};
  for (const m of primary.matchAll(/\bdata-([\w-]+)="([^"]*)"/g)) dataset[m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = m[2];
  await app.click('#docs-list', { dataset });
  await app.settle(10);
  assert.deepEqual(app.asks, [], 'the card asked the Product Owner itself');
  const reads = app.callsTo('readDoc').map(([, item, d]) => `${item}/${d}`);
  assert.equal(reads.includes(`${ITEM}/spec`), true, `readDoc calls: ${reads.join(', ')}`);
});
