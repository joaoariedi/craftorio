// #364 New document opens the editor directly and passes reference images to the interview.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const { localDay, itemName } = require('../../../../packages/shared/doc-model');

const RUN = 'r9';
const IDEAS = [
  'Quero ver para onde foi o meu dinheiro no mês, por categoria, com um gráfico.',
  'Quero importar o extrato do banco a partir de um arquivo OFX.',
];

// the Documents screen of p1 in pt-BR; startRun adds the new item (with its run) to docs:list
async function documents() {
  const ctx = { started: [] };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', developerMode: true }),
      listDocItems: async () => ctx.started.map((it) => ({ ...it })),
      listDocIntents: async () => [],
      docsLocation: async () => null,
      readDoc: async () => { throw new Error('not written yet'); },
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => ctx.started.map((it) => ({ runId: it.runId, gates: [] })),
      startRun: async (req) => {
        const runId = `${RUN}-${ctx.started.length}`;
        ctx.started.push({ item: req.inputs.item, title: req.inputs.title, docs: [], runId, runDoc: req.inputs.document, runStatus: 'running', runStep: 'scope' });
        return { runId };
      },
      stopRun: async () => ({}),
      clipboardDiscardImage: async () => true,
    },
  });
  await app.boot();
  app.sandbox.I18n.setLanguage('pt-BR');
  app.run("showView('docs')");
  await app.settle(20);
  app.ctx = ctx;
  return app;
}

const COMPOSER_CHAIN = ['#docs-new-item', '[data-testid="docs-new-item"]', '#docs-list-area', '#view-docs'];
async function type(app, id, value) {
  const target = app.el(`#${id}`);
  target.value = value;
  target.dataset.testid = id;
  const ev = { type: 'input', target, currentTarget: target, preventDefault() {}, stopPropagation() { this.stopped = true; } };
  for (const node of [target, ...COMPOSER_CHAIN.map((s) => app.el(s))]) {
    if (ev.stopped) break;
    ev.currentTarget = node;
    await node.oninput?.(ev);
    for (const fn of node.listeners.input || []) await fn(ev);
  }
  await app.settle(10);
}
const press = async (app, sel, opts = {}) => { await app.click(sel, { within: COMPOSER_CHAIN, ...opts }); await app.settle(20); };
const startIt = (app) => press(app, '#docs-new-start', { dataset: { testid: 'docs-new-start' } });
test('#364 starting the interview opens the editor at once', async () => {
  const app = await documents();
  await type(app, 'docs-new-idea', IDEAS[0]);
  await startIt(app);
  const [started] = app.ctx.started;
  assert.notEqual(started, undefined, 'Start did not start the writer (no startRun)');
  assert.equal(app.el('#docs-list-area').classList.contains('hidden'), true, 'the person stays on the list after starting the document');
  assert.equal(app.el('#docs-editor-area').classList.contains('hidden'), false, 'the editor did not open');
  assert.equal(app.el('#docs-editor').dataset.stage, 'intent');
  const reads = app.callsTo('readDoc').map(([, item, d, runId]) => `${item}/${d}@${runId}`);
  assert.equal(reads.includes(`${started.item}/intent@${started.runId}`), true, `the new item's intent was not opened: ${JSON.stringify(reads)}`);
});

test('#364 reference images accompany the idea in the interview', async () => {
  const app = await documents();
  app.run('window.PasteImage = { attach() {}, collect: async () => [{name:"idea.png"}], clear() {} }');
  await type(app, 'docs-new-idea', IDEAS[0]);
  await startIt(app);
  assert.equal(app.callsTo('startRun')[0][0].attachments.prompt[0].name, 'idea.png');
  assert.equal(app.callsTo('clipboardDiscardImage').length, 0);
});

for (const via of ['cancel', 'escape']) test('#759 ' + via + ' discards the image, title and idea before the next interview', async () => {
  const app = await documents();
  const form = app.el('#docs-new-item');
  const idea = app.el('#docs-new-idea');
  const image = { name: 'first.png', path: 'scratch/first.png' };
  const images = [];
  app.sandbox.PasteImage = {
    attach() {},
    add: (_, files) => images.push(...files),
    attachments: () => images.slice(),
    collect: async () => images.slice(),
    clear: () => { images.length = 0; },
  };
  await app.click('#docs-new-trigger');
  await type(app, 'docs-new-idea', IDEAS[0]);
  await type(app, 'docs-new-title', 'Private title');
  const file = app.el('#docs-new-files');
  file.files = [image];
  for (const listener of form.listeners.change) listener({ target: file });
  assert.equal(images.length, 1);
  if (via === 'cancel') await press(app, '#cancel', { attrs: { 'data-new-cancel': '' }, dataset: { newCancel: '' } });
  else for (const listener of form.listeners.cancel) listener({ preventDefault() {} });
  await app.click('#docs-new-trigger');
  assert.equal(idea.value, '');
  assert.equal(app.el('#docs-new-title').value, '');
  assert.equal(app.el('#docs-new-start').disabled, true);
  assert.equal(images.length, 0);
  assert.deepEqual(app.callsTo('clipboardDiscardImage').map(([path]) => path), [image.path]);
  await type(app, 'docs-new-idea', 'Export reports');
  await startIt(app);
  const [[req]] = app.callsTo('startRun');
  assert.equal(req.inputs.title, 'Export reports');
  assert.equal(req.inputs.prompt, 'Export reports');
  assert.equal('attachments' in req, false);
});
