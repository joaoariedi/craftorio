// #800 the editor says when the writer's draft was refused, never showing the skeleton as the writer's draft. The run's
// document read (docs:read) carries `draftRefused: { problems }` (packages/engine/fronts/plan/channels/docs.js); the
// editor's block (fronts/plan/views/docs/docs-draft-refused.js, #docs-draft-refused):
// - says "The writer's draft was not written" with each problem, translated (pt-BR too);
// - offers "Write the draft again", enabled only while the writer waits at its edit gate (its reason said otherwise);
// - sends nothing until it is clicked; then ONE writer turn (run:request-edit) naming the problems, its whole answer
//   written through docs:apply-draft with the run, and the document read again;
// - shows nothing without a refusal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox.js');

const FILE = path.join(__dirname, '..', '..', 'views', 'docs', 'docs-draft-refused.js');
const PROBLEMS = ['the intent has no "Problem" section', 'the front matter has no "date"'];
const GATE = { step_id: 'edit', approval_id: 'g1' };

function load() {
  const box = { hidden: true, innerHTML: '' };
  const calls = [];
  const api = {
    requestEdit: async (...a) => { calls.push(['requestEdit', ...a]); return { output: { source_text: '# Intent: Probe\n', reply: 'Done.' } }; },
    applyDocDraft: async (...a) => { calls.push(['applyDocDraft', ...a]); return { commit: 'abc', problems: [] }; },
  };
  const sandbox = { api, document: { getElementById: (id) => (id === 'docs-draft-refused' ? box : null) } };
  sandbox.window = sandbox;
  vm.createContext(withI18n(sandbox));
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sandbox);
  return { M: sandbox.DocsDraftRefused, box, calls };
}

const open = (over = {}) => ({ item: '2026-12-13-probe', doc: 'intent', runId: 'r800', data: { draftRefused: { problems: PROBLEMS } }, gate: GATE, ...over });

test('#800 the refusal is said with its problems, and Write the draft again is offered at the edit gate', () => {
  const { M } = load();
  const html = M.html(open());
  assert.match(html, /The writer&#39;s draft was not written/);
  for (const p of PROBLEMS) assert.ok(html.includes(p.replace(/"/g, '&quot;')), html);
  assert.match(html, /data-testid="docs-draft-again"(?![^>]*disabled)[^>]*>Write the draft again</);
});

test('#800 Write the draft again waits for the edit gate, and says why', () => {
  const { M } = load();
  const html = M.html(open({ gate: { step_id: 'review' } }));
  assert.match(html, /data-testid="docs-draft-again" disabled title="The writer can write it again once the run waits for your edits\."/);
  assert.match(M.html(open({ requesting: true })), /disabled title="The writer is answering another request/);
});

test('#800 no refusal, nothing shown', () => {
  const { M, box } = load();
  assert.equal(M.html(open({ data: { source: { markdown: '# Intent' } } })), '');
  const o = open({ data: {} });
  M.create({ docs: { open: o }, reload: async () => {}, editorError: () => {} }).render(o);
  assert.equal(box.hidden, true);
  assert.equal(box.innerHTML, '');
});

test('#800 in pt-BR the refusal and its action are translated', (t) => {
  const I18n = require('@craftorio/shared/i18n.js');
  const before = I18n.getLanguage();
  t.after(() => I18n.setLanguage(before));
  I18n.setLanguage('pt-BR');
  const { M } = load();
  const html = M.html(open());
  assert.match(html, /O rascunho do Escritor não foi gravado/);
  assert.match(html, />Escrever o rascunho de novo</);
});

test('#800 nothing is sent before the click; the click asks the writer once, naming the problems, and writes its draft', async () => {
  const { M, box, calls } = load();
  const o = open();
  let reloads = 0;
  const ui = M.create({ docs: { open: o, projectId: 'app' }, reload: async () => { reloads += 1; }, editorError: (m) => assert.fail(m) });
  ui.render(o);
  assert.equal(box.hidden, false);
  assert.match(box.innerHTML, /docs-draft-again/);
  assert.deepEqual(calls, [], 'drawn: nothing sent');

  assert.equal(ui.click((sel) => (sel === '[data-docs-draft-again]' ? {} : null), o), true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.map((c) => c[0]), ['requestEdit', 'applyDocDraft']);
  const [, runId, approvalId, prompt] = calls[0];
  assert.deepEqual([runId, approvalId], ['r800', 'g1']);
  for (const p of PROBLEMS) assert.ok(prompt.includes(p), prompt);
  assert.deepEqual(calls[1].slice(1), ['app', '2026-12-13-probe', 'intent', '# Intent: Probe\n', null, 'r800']);
  assert.equal(reloads, 1);
  assert.equal(o.draftAgain, false);
  assert.equal(ui.click(() => null, o), false, 'another click is not its own');
});
