// #328 the writer's queue and the run's moments wired into the Documents editor (fronts/plan/views/docs/docs.js,
// docs-writer.js, docs-run.js) in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake
// window.api: a request with only an image is refused in Queue mode (the selection and the image stay), the open
// queue says when it is empty, a queued request is named by the section of the selection, run.interrupted ends the
// followed run, and the usual duration of a real run never reads simulated past runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEMS = [
  { item: 'write-doc', stage: 'design', docs: [
    { doc: 'spec', file: 'docs/work/write-doc/spec.md', status: 'draft', translation: 'spec.pt-BR.md' },
  ] },
];
const SPEC_MD = [
  '# Write doc',
  '',
  '## Requirements',
  '',
  '**R1. Documents screen.** The list of the work items and their documents.',
  '',
  '**R2. The living document.** The document is edited by request, one commit each.',
  '',
].join('\n');
const SPEC_DOC = { item: 'write-doc', doc: 'spec', status: 'draft', source: { file: 'docs/work/write-doc/spec.md', markdown: SPEC_MD }, translation: null };
const NOTE = { anchor: 'r1', severity: 'minor', quote: 'work items', text: 'Name the offline case.' };
const REVIEW = { type: 'step.finished', step_id: 'review', output: { score: 8.4, summary: 'ok', checks: [], notes: [NOTE] } };
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
// #566: no Queue mode toggle; the writer busy with a request (a writer turn of the edit gate running) makes requests wait
const BUSY = () => ({ ts: new Date().toISOString(), type: 'session.message_sent', session_id: 'w', turn: 2, step_id: 'edit' });

async function editorApp(api = {}) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => ITEMS,
      readDoc: async () => SPEC_DOC,
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      applyDocRequest: async () => ({}),
      resolveApproval: async () => ({}),
      ...api,
    },
  });
  await app.boot();
  app.run("showView('docs')");
  await app.settle(10);
  return app;
}
async function openSpec(app, events = []) {
  await app.run("DocsActions.openDoc('write-doc', 'spec')");
  await app.settle(10);
  if (events.length) {
    await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
    await app.settle(10);
  }
}

let clicks = 0;
async function clickIn(app, name, value = '') {
  clicks += 1;
  const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  await app.click(`#t-click-${clicks}`, { dataset: { [key]: value }, attrs: { [name]: value }, within: ['#docs-editor'] });
  await app.settle(10);
}
async function select(app, { src, passage, heading }) {
  const head = { nodeType: 1, tagName: 'H2', textContent: heading, previousElementSibling: null };
  const block = { nodeType: 1, tagName: 'P', dataset: { src }, textContent: passage, previousElementSibling: head };
  block.closest = (sel) => (String(sel).includes('data-src') ? block : null);
  const selection = { isCollapsed: false, rangeCount: 1, toString: () => passage, getRangeAt: () => ({ startContainer: block }), removeAllRanges() {} };
  const listeners = {};
  const page = { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, removeEventListener() {}, getSelection: () => selection };
  const reader = app.el('#docs-reader');
  reader.contentDocument = page;
  for (const fn of reader.listeners.load || []) await fn({ type: 'load', target: reader });
  for (const fn of listeners.mouseup || []) await fn({ type: 'mouseup' });
  await app.settle(10);
}

// `message` sent from the writer's text box: every chat's submit listener is tried, newest first, until `sent()`
async function sendFromChat(app, message, sent) {
  const input = app.el('[data-testid="agent-chat-input"]');
  for (const fn of [...(app.el('[data-agent-chat-form]').listeners.submit || [])].reverse()) {
    input.value = message;
    fn({ type: 'submit', preventDefault() {} });
    await app.settle(10);
    if (sent()) return;
  }
}

const elementsOf = (app) => [...app.elements.values(), ...app.created];
const allMarkup = (app) => elementsOf(app).map((e) => e.innerHTML || '').join('\n');
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (;;) {
    const at = html.indexOf(mark, from);
    if (at < 0) return out;
    const start = html.lastIndexOf('<', at);
    const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
    const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
    re.lastIndex = start;
    let depth = 0;
    let end = html.length;
    for (let m = re.exec(html); m; m = re.exec(html)) {
      if (m[1]) depth -= 1;
      else if (!m[0].endsWith('/>')) depth += 1;
      if (depth === 0) { end = m.index + m[0].length; break; }
    }
    out.push(html.slice(start, end));
    from = at + mark.length;
  }
}
const fragments = (html, id) => elementsWith(html, `data-testid="${id}"`);
const fragment = (html, id) => fragments(html, id)[0] || '';
const openTag = (html) => html.slice(0, html.indexOf('>') + 1);
const queueItems = (app) => fragments(allMarkup(app), 'docs-queue-item');

// ---- Queue mode ------------------------------------------------------------------------------------------
test('#328 a request that waits (the writer busy) refuses only an image: the error shows, the selection and the image stay', async () => {
  const app = await editorApp({ clipboardSaveImage: async () => ({ path: 'C:/shots/image-1.png' }), requestEdit: async () => ({}) });
  app.sandbox.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,QUFB'; this.onload?.(); } };
  await openSpec(app, [REVIEW, EDIT_GATE, BUSY()]); // #566: the writer busy instead of the removed Queue mode toggle
  await select(app, { src: '5-5', passage: 'work items', heading: 'Requirements' });
  const input = app.el('[data-testid="agent-chat-input"]');
  const file = { name: 'shot.png', type: 'image/png', size: 3 };
  for (const fn of input.listeners.paste || []) fn({ type: 'paste', clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }] }, preventDefault() {} });
  await app.settle(10);
  const needsText = 'a request needs text'; // #566: no "queued" in the words (the queue is "Your requests")
  await sendFromChat(app, '', () => text(allMarkup(app)).includes(needsText));
  assert.equal(text(allMarkup(app)).includes(needsText), true, 'no "needs text" error');
  assert.equal(queueItems(app).length, 0, 'an image-only request entered the queue');
  assert.equal(app.callsTo('requestEdit').length, 0);
  assert.equal(text(fragment(allMarkup(app), 'doc-selection-chip')).includes('Requirements'), true, 'the selection was cleared');
  assert.equal(allMarkup(app).includes('data:image/png;base64,QUFB') || text(allMarkup(app)).includes('shot.png'), true, 'the image left the text box');
});

test('#328 the open queue with no request says it is empty', async () => {
  const app = await editorApp();
  await openSpec(app, [EDIT_GATE]);
  await clickIn(app, 'data-docs-queue-toggle');
  const queue = fragment(allMarkup(app), 'docs-writer-queue');
  assert.equal(queueItems(app).length, 0);
  assert.equal(text(queue).includes('No pending requests.'), true, text(queue));
});

test('#328 a queued request shows the section of the selection, as the drawer\'s header names it, and its passage', async () => {
  const app = await editorApp();
  await openSpec(app, [REVIEW, EDIT_GATE, BUSY()]); // #566: the writer busy instead of the removed Queue mode toggle
  await select(app, { src: '5-5', passage: 'work items', heading: 'Requirements' });
  await sendFromChat(app, 'Name the offline case.', () => queueItems(app).length > 0);
  const items = queueItems(app);
  assert.equal(items.length, 1);
  const section = text(fragment(items[0], 'docs-queue-item-section'));
  assert.equal(section, 'Requirements');
  assert.equal(text(fragment(items[0], 'docs-queue-item-passage')).length > 0, true, 'no passage');
  assert.equal(text(items[0]).includes('Name the offline case.'), true);
});

// ---- the run's end and its moments -----------------------------------------------------------------------
test('#829 run.interrupted clears the progress without surfacing the internal review', async () => {
  const app = await editorApp();
  const ts = new Date().toISOString();
  await openSpec(app, [{ ts, type: 'step.started', step_id: 'review', visit: 1 }, REVIEW, { ts, type: 'run.interrupted' }]);
  assert.equal(fragments(allMarkup(app), 'docs-run-moment').length, 0, 'a moment after the run ended');
  assert.equal(fragment(allMarkup(app), 'docs-review-note'), '');
});

// two past write-doc runs of the project: a real one whose first draft took 4 min, a simulated one of 2 s
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const draftOf = (s) => [
  { ts: new Date(T0).toISOString(), type: 'step.started', step_id: 'draft', visit: 1 },
  { ts: new Date(T0 + s * 1000).toISOString(), type: 'step.finished', step_id: 'draft', visit: 1 },
];
const PAST = {
  runs: [
    { runId: 'past-sim', workflow: 'write-doc', file: 'write-doc.yaml', projectId: 'p1', mock: true, status: 'success' },
    { runId: 'past-real', workflow: 'write-doc', file: 'write-doc.yaml', projectId: 'p1', mock: false, status: 'success' },
  ],
};
const PAST_EVENTS = { 'past-sim': draftOf(2), 'past-real': draftOf(240) };

test('#328 the usual duration of a real run\'s moment reads the real past runs only, never the simulated ones', async () => {
  const app = await editorApp({ listRuns: async () => PAST, runEvents: async (id) => PAST_EVENTS[id] || [] });
  await openSpec(app, [{ ts: new Date().toISOString(), type: 'step.started', step_id: 'draft', visit: 1 }]);
  await app.settle(10);
  const moment = fragment(allMarkup(app), 'docs-run-moment');
  assert.equal(openTag(moment).includes('data-moment="first-draft"'), true, openTag(moment) || 'no moment');
  const usual = text(fragment(moment, 'docs-run-usual'));
  assert.equal(usual.includes('4 min'), true, `usual "${usual}" (runs:list ${app.callsTo('listRuns').length}, runs:events ${app.callsTo('runEvents').map((a) => a[0]).join(',')})`);
  assert.equal(/\b2 s\b|\b2 min\b/.test(usual), false, `a simulated run counted: "${usual}"`);
});
