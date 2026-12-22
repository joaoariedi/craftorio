const { readSections } = require('./reading-steps.js');
// #566 the Documents screen as one simple flow (fronts/plan/views/docs/docs.js, docs-primary.js, docs-review.js,
// docs-signoff.js; proposal craftorio-docs assets/issues/documents-simple-flow/proposta.md and its mockup.html):
// - one main button per state, the same for the Intention, the Spec and the Plan: none while the writer writes or the
//   reviewer reads (the status line says what happens and about how long, "~2 min"); "Apply the N recommended" while
//   notes are to resolve (recommended = the `major` notes); "Approve the intention and write the spec" / "Approve the
//   spec and write the plan" / "Approve the plan and create N issues" when ready; "Review again" when the review failed,
//   the screen saying the draft is whole and "go on without a review" a quiet button beside it;
// - a note's answers are Apply and "Leave as it is" (no Discard);
// - the steps on top are Intention · Spec · Plan · Roadmap (Build, Shipped and Maintain leave the editor's top);
//   a click on an approved step only shows that document (nothing is written);
// - while the writer only reads the code (scope / evidence, before the interview) the screen does not say it writes.
// Acceptance tests written before the code: the real page in the renderer harness
// (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api, read through the editor's markup only
// (the helpers as renderer-docs-review-329.test.js). A "main button" is a <button> of the editor whose class has
// `primary`; a "quiet" one is a button without it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const MD = {
  intent: '# Write doc\n\n## Problem\n\nThe documents are hard to follow.\n\n## Outcome\n\nOne flow.\n',
  spec: '# Spec: Write doc\n\n## Requirements\n\n**R1. One flow.** One main button per state.\n\n## Design\n\nThe editor.\n',
  // four steps of work: four issues
  plan: '# Plan: Write doc\n\n## Order of work\n\n1. Summary calculations\n2. Screen and menu entry\n3. Docs and version\n4. Release notes\n',
};
const STATUSES = {
  intent: { intent: 'draft' },
  spec: { intent: 'accepted', spec: 'draft' },
  plan: { intent: 'accepted', spec: 'signed off', plan: 'draft' },
};

const at = (ms) => new Date(Date.now() - ms).toISOString();
const DRAFT_STARTED = { ts: at(30000), type: 'step.started', step_id: 'draft', visit: 1 };
const DRAFT_FINISHED = { ts: at(20000), type: 'step.finished', step_id: 'draft', visit: 1 };
const REVIEW_STARTED = { ts: at(10000), type: 'step.started', step_id: 'review', visit: 1 };
const review = (notes = []) => ({ ts: at(5000), type: 'step.finished', step_id: 'review', output: { score: notes.length ? 5.5 : 9.5, summary: 'ok', checks: [], notes: notes.map((n) => ({ ...n })) } });
const EDIT_GATE = { ts: at(4000), type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' }, choices: [{ id: 'accept' }, { id: 'review_again' }, { id: 'stop' }] };
// the reviewer could not finish: the draft is untouched. The engine's event for a step with `on_error`
// (packages/engine/engine/workflow.js: step.finished with error: true and output.error, then the transition to
// write-doc.yaml's `edit` gate), never a `step.failed`
const REVIEW_FAILED = { ts: at(4500), type: 'step.finished', step_id: 'review', visit: 1, error: true, output: { error: 'reviewer timed out' } };
const REVIEW_TO_EDIT = { ts: at(4400), type: 'step.transition', from: 'review', to: 'edit', when: 'on_error' };
// how a run ends (workflow.finished's status): success, or failed ("Stop as failed" at merge_blocked), cancelled (paused)
const runEnded = (status) => ({ ts: at(1000), type: 'workflow.finished', status, error: status === 'success' ? null : 'stopped' });
// three important (major) notes and one optional (minor)
const NOTES = [
  { anchor: 'problem', severity: 'major', text: 'Say who is hurt.' },
  { anchor: 'problem', severity: 'major', text: 'Give one example.' },
  { anchor: 'outcome', severity: 'major', text: 'Say how it is measured.' },
  { anchor: 'outcome', severity: 'minor', text: 'Shorter title.' },
];

async function editorApp({ doc = 'intent', lang = 'en', api = {} } = {}) {
  const status = { ...STATUSES[doc] };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{
        item: ITEM, stage: doc, title: 'Write doc',
        docs: Object.keys(status).map((d) => ({ doc: d, file: `docs/work/${ITEM}/${d}.md`, status: status[d], translation: null })),
      }],
      readDoc: async (_p, item, d) => ({ item, doc: d, status: status[d] || 'draft', source: { file: `docs/work/${item}/${d}.md`, markdown: MD[d] }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => [],
      getBacklog: async () => ({ epics: [] }),
      getRoadmap: async () => ({ state: 'planned', stages: [] }),
      planSignoff: async () => null,
      resolveApproval: async () => ({}),
      acceptDoc: async () => ({}),
      ...api,
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  return app;
}

async function open(app, doc, events = []) {
  await app.run(`DocsActions.openDoc('${ITEM}', '${doc}')`);
  await app.settle(10);
  if (events.length) {
    await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
    await app.settle(20);
  }
}

// ---- reading the page (as renderer-docs-review-329.test.js) ------------------------------------------------
function elementAt(html, start) {
  const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
  if (!tag) return '';
  const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) depth -= 1;
    else if (!m[0].endsWith('/>') && !/^<(input|img|br|hr)\b/i.test(m[0])) depth += 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  return html.slice(start);
}
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (;;) {
    const i = html.indexOf(mark, from);
    if (i < 0) return out;
    const el = elementAt(html, html.lastIndexOf('<', i));
    if (el) out.push(el);
    from = i + mark.length;
  }
}
const fragment = (html, mark) => elementsWith(html, mark)[0] || '';
function attrsOf(html) {
  const attrs = {};
  const open = html.slice(0, html.indexOf('>') + 1);
  for (const m of open.replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
const staticMarkup = (app) => String(app.defs.get('docs')?.markup || '');
const NOT_EDITOR = /^#docs-(new|list|intents|filters|views|sort|lead|chat)/;
const editorElements = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k)).map(([, e]) => e);
const editorHtml = (app) => [fragment(staticMarkup(app), 'id="docs-editor-area"'), ...editorElements(app).map((e) => String(e.innerHTML || ''))].join('\n');

// every <button> of the editor: its text and whether it is a main (primary) one; a hidden one is not counted
function buttons(app) {
  const html = editorHtml(app);
  const out = [];
  for (const m of html.matchAll(/<button\b[^>]*>/gi)) {
    const attrs = attrsOf(m[0]);
    if ('hidden' in attrs) continue;
    out.push({ text: text(elementAt(html, m.index)).replace(/\s+/g, ' ').trim(), primary: String(attrs.class || '').split(/\s+/).includes('primary'), disabled: 'disabled' in attrs, attrs });
  }
  return out;
}
// a click on a drawn button: a fake element with its attributes, seen by the editor's click listeners
let clicks = 0;
async function clickButton(app, button) {
  assert.equal(!!button, true, 'no such button drawn');
  clicks += 1;
  const dataset = {};
  for (const [k, v] of Object.entries(button.attrs)) {
    if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  await app.click(`#t-button-${clicks}`, { dataset, attrs: button.attrs, within: ['#docs-toolbar-box', '#docs-gate', '#docs-editor-head', '#docs-editor'] });
  await app.settle(20);
}
// every confirmation asked is recorded (title, message, button) and answered `answer`
function stubConfirm(app, answer) {
  app.sandbox.__confirms = [];
  app.sandbox.__confirmAnswer = answer;
  app.run('confirmDialog = function (...a) { window.__confirms.push(a.map(String)); return Promise.resolve(window.__confirmAnswer); };');
  app.run('window.confirm = function (...a) { window.__confirms.push(a.map(String)); return window.__confirmAnswer; };');
}
const startedRuns = (app) => app.apiCalls.filter(([n]) => n === 'startRun').length;
const mainButtons = (app) => buttons(app).filter((b) => b.primary).map((b) => b.text);
const quietButtons = (app) => buttons(app).filter((b) => !b.primary).map((b) => b.text);
// what the screen says about the run: the next step bar's status line and the band under the header
const said = (app) => [
  text(fragment(editorHtml(app), 'data-testid="docs-next-step-status"')),
  app.el('#docs-run-band').hidden ? '' : text(String(app.el('#docs-run-band').innerHTML || '')),
].join(' ').replace(/\s+/g, ' ').trim();
const editorText = (app) => text(editorHtml(app)).replace(/\s+/g, ' ');
const ABOUT = /~\s?\d+\s?(s|min)\b/; // "~2 min", "~30 s"

// ---- writing and reviewing: no main button, the screen says what happens and about how long -----------------
test('#566 while the writer writes the draft there is no main button', async () => {
  const app = await editorApp();
  await open(app, 'intent', [DRAFT_STARTED]);
  assert.deepEqual(mainButtons(app), []);
});

test('#566 while the writer writes the draft the screen says it is writing and about how long it takes', async () => {
  const app = await editorApp();
  await open(app, 'intent', [DRAFT_STARTED]);
  const s = said(app);
  assert.match(s, /\bwriting\b/i, `the screen says: "${s}"`);
  assert.match(s, ABOUT, `no approximate time in: "${s}"`);
});

test('#566 while the internal review runs the screen only says the document is being prepared', async () => {
  const app = await editorApp();
  await open(app, 'intent', [DRAFT_STARTED, DRAFT_FINISHED, { ...REVIEW_STARTED, step_id: 'automatic_review' }]);
  const s = said(app);
  assert.deepEqual(mainButtons(app), []);
  assert.match(s, /Preparing the document/);
  assert.doesNotMatch(s, /review/i);
});

// ---- true states: reading the code is not writing -------------------------------------------------------
for (const step of ['scope', 'evidence']) {
  test(`#566 while the writer only reads the code (${step}) the screen does not say it is writing the draft`, async () => {
    const app = await editorApp();
    await open(app, 'intent', [{ ts: at(5000), type: 'step.started', step_id: step, visit: 1 }]);
    const s = said(app);
    assert.doesNotMatch(s, /\bwriting\b/i, `the screen says: "${s}"`);
    assert.match(s, /\bread/i, `the screen does not say the writer reads: "${s}"`);
  });
}

test('#566 in pt-BR while the writer only reads the code the screen does not say "escrevendo"', async () => {
  const app = await editorApp({ lang: 'pt-BR' });
  await open(app, 'intent', [{ ts: at(5000), type: 'step.started', step_id: 'scope', visit: 1 }]);
  const s = said(app);
  assert.doesNotMatch(s, /escrevendo/i, `a tela diz: "${s}"`);
});

test('#829 an internal verdict leaves no score or note to act on, in either language', async () => {
  for (const [lang, label] of [
    ['en', 'Approve the intention and write the spec'],
    ['pt-BR', 'Aprovar a intenção e escrever a spec'],
  ]) {
    const app = await editorApp({ lang });
    await open(app, 'intent', [review(NOTES), EDIT_GATE]);
    assert.deepEqual(mainButtons(app), [label]);
    assert.equal(app.el('#docs-verdict').innerHTML, '');
    assert.equal(NOTES.some((note) => editorText(app).includes(note.text)), false);
  }
});

// ---- ready to approve: one verb, saying both things it does --------------------------------------------
for (const [doc, label] of [
  ['intent', 'Approve the intention and write the spec'],
  ['spec', 'Approve the spec and write the plan'],
  ['plan', 'Approve the plan'], // #746 approving the plan only saves it (its issues are created after, from the preview)
]) {
  test(`#566 a reviewed ${doc} with nothing to resolve has the one main button "${label}"`, async () => {
    const app = await editorApp({ doc });
    await open(app, doc, [review([]), EDIT_GATE]);
    assert.deepEqual(mainButtons(app), [label]);
  });
}

test('#829 a failed internal review exposes no manual review actions while the run is preparing', async () => {
  const app = await editorApp();
  await open(app, 'intent', [DRAFT_STARTED, DRAFT_FINISHED, REVIEW_STARTED, REVIEW_FAILED]);
  assert.deepEqual(mainButtons(app), []);
  assert.doesNotMatch(quietButtons(app).join(' '), /review again|without a review/i);
});

test('#829 an older run that continued after a failed review can sign directly at its edit gate', async () => {
  const app = await editorApp();
  await open(app, 'intent', [DRAFT_STARTED, DRAFT_FINISHED, REVIEW_STARTED, REVIEW_FAILED, REVIEW_TO_EDIT, EDIT_GATE]);
  const main = buttons(app).filter((b) => b.primary);
  assert.deepEqual(main.map((b) => [b.text, b.disabled]), [['Approve the intention and write the spec', false]]);
  assert.doesNotMatch(quietButtons(app).join(' '), /review again|without a review/i);
  stubConfirm(app, true);
  await clickButton(app, main[0]);
  assert.deepEqual(app.callsTo('resolveApproval').map((args) => args[1]), ['accept']);
});

// ---- approving writes the next document only when the run really ended well --------------------------------
// the run ends with `status` (and an error when it did not succeed)
async function endRun(app, status) {
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([runEnded(status)])})`);
  await app.settle(30);
}
// approve the reviewed intent at the edit gate, then the run ends with `status`
async function approveThenEnd(app, status) {
  await open(app, 'intent', [review([]), EDIT_GATE]);
  stubConfirm(app, true);
  const [main] = buttons(app).filter((b) => b.primary);
  assert.equal(main?.text, 'Approve the intention and write the spec');
  await readSections(app); await require('./reading-steps.js').pressReading(app, 'approve');
  await endRun(app, status);
}
const listReads = (app) => app.apiCalls.filter(([n]) => n === 'listDocItems').length;
// whether the editor's ⋯ menu offers "Pause this document" (the menu opened, read, closed again)
async function pauseOffered(app) {
  const toggle = { dataset: { docsMore: '' }, attrs: { 'data-docs-more': '', 'data-testid': 'docs-more-menu' }, within: ['#docs-toolbar-box', '#docs-editor-head', '#docs-editor'] };
  clicks += 1;
  await app.click(`#t-more-${clicks}`, toggle);
  await app.settle(10);
  const offered = editorHtml(app).includes('data-testid="docs-pause"');
  clicks += 1;
  await app.click(`#t-more-${clicks}`, toggle);
  await app.settle(10);
  return offered;
}
// after a run that ended stopped or failed the editor is out of the run: no Pause in the ⋯ menu, the list read
// again, the bar's one main button the document's own action without a run, enabled
async function assertLeftTheRun(app, readsBefore) {
  assert.equal(await pauseOffered(app), false, 'the ⋯ menu still offers "Pause this document" after the run ended');
  assert.equal(listReads(app) > readsBefore, true, 'the items were not read again after the run ended');
  const main = buttons(app).filter((b) => b.primary);
  assert.deepEqual(main.map((b) => b.disabled), [false], `the main buttons: ${main.map((b) => b.text).join(' | ')}`);
}

test('#566 approving the intention writes the spec once the run ends with success', async () => {
  const app = await editorApp({ api: { startRun: async () => ({ runId: 'r2' }) } });
  await approveThenEnd(app, 'success');
  assert.equal(startedRuns(app) > 0, true, 'the spec\'s writer was not started');
});

for (const [status, how] of [['failed', 'the merge was blocked and stopped as failed'], ['cancelled', 'the document was paused during the merge']]) {
  test(`#566 approving the intention does not write the spec when the run ends ${status} (${how}), and the editor leaves the run`, async () => {
    const app = await editorApp({ api: { startRun: async () => ({ runId: 'r2' }) } });
    await open(app, 'intent', [review([]), EDIT_GATE]);
    assert.equal(await pauseOffered(app), true, 'during the run the ⋯ menu offers "Pause this document"');
    stubConfirm(app, true);
    const [main] = buttons(app).filter((b) => b.primary);
    assert.equal(main?.text, 'Approve the intention and write the spec');
    await readSections(app); await require('./reading-steps.js').pressReading(app, 'approve');
    const readsBefore = listReads(app);
    await endRun(app, status);
    assert.equal(startedRuns(app), 0);
    await assertLeftTheRun(app, readsBefore);
  });
}

test('#566 a draft paused while the writer writes (the run ends cancelled) leaves the run: no Pause, the list read again, the document\'s own action', async () => {
  const app = await editorApp({ api: { startRun: async () => ({ runId: 'r2' }) } });
  await open(app, 'intent', [DRAFT_STARTED]);
  assert.equal(await pauseOffered(app), true, 'while the writer writes the ⋯ menu offers "Pause this document"');
  const readsBefore = listReads(app);
  await endRun(app, 'cancelled');
  assert.equal(startedRuns(app), 0);
  await assertLeftTheRun(app, readsBefore);
});

test('#566 approving the intention does not write the spec again when the item already has one', async () => {
  const app = await editorApp({
    api: {
      startRun: async () => ({ runId: 'r2' }),
      listDocItems: async () => [{
        item: ITEM, stage: 'spec', title: 'Write doc',
        docs: [{ doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'draft', translation: null }, { doc: 'spec', file: `docs/work/${ITEM}/spec.md`, status: 'draft', translation: null }],
      }],
    },
  });
  await approveThenEnd(app, 'success');
  assert.equal(startedRuns(app), 0);
});

// ---- pausing: the confirmation speaks of pausing, not of stopping a run ---------------------------------------
test('#566 "Pause this document" asks to pause, never "Stop the run?"', async () => {
  const app = await editorApp();
  await open(app, 'intent', [DRAFT_STARTED]);
  stubConfirm(app, false);
  await app.click('#t-pause', { dataset: { docsStop: '' }, attrs: { 'data-docs-stop': '', 'data-testid': 'docs-pause' }, within: ['#docs-toolbar-box', '#docs-editor-head', '#docs-editor'] });
  await app.settle(20);
  const asked = app.sandbox.__confirms.map((a) => Array.from(a).join(' | '));
  assert.equal(asked.length, 1, `confirmations asked: ${asked.join(' ;; ')}`);
  assert.match(asked[0], /\bpaus/i);
  assert.doesNotMatch(asked[0], /stop the run/i);
});

test('#566 in pt-BR "Pausar este documento" asks to pause, never "Parar a execução?"', async () => {
  const app = await editorApp({ lang: 'pt-BR' });
  await open(app, 'intent', [DRAFT_STARTED]);
  stubConfirm(app, false);
  await app.click('#t-pause', { dataset: { docsStop: '' }, attrs: { 'data-docs-stop': '', 'data-testid': 'docs-pause' }, within: ['#docs-toolbar-box', '#docs-editor-head', '#docs-editor'] });
  await app.settle(20);
  const asked = app.sandbox.__confirms.map((a) => Array.from(a).join(' | '));
  assert.equal(asked.length, 1, `confirmações: ${asked.join(' ;; ')}`);
  assert.match(asked[0], /\bpaus/i);
  assert.doesNotMatch(asked[0], /parar a execução/i);
});

// ---- the steps on top -------------------------------------------------------------------------------------
// each step of the editor head: its name (the <b> when there is one, else its text), its state, whether current
const stepsOf = (app) => [...String(app.el('#docs-editor-head').innerHTML || '').matchAll(/<li\b([^>]*data-testid="doc-step"[^>]*)>([\s\S]*?)<\/li>/g)].map((m) => ({
  name: text((/<b>([\s\S]*?)<\/b>/.exec(m[2]) || [])[1] ?? m[2]).replace(/\s+/g, ' ').trim(),
  state: attrsOf(`<li${m[1]}>`)['data-state'] || '',
  current: /aria-current="step"/.test(m[1]),
}));

test('#566 the steps on top are exactly Intention · Spec · Plan · Roadmap, each with its state', async () => {
  const app = await editorApp({ doc: 'spec' });
  await open(app, 'spec');
  const steps = stepsOf(app);
  assert.equal(steps.length, 4, `the steps: ${steps.map((s) => s.name).join(' → ')}`);
  assert.match(steps[0].name, /^Intent(ion)?$/);
  assert.deepEqual(steps.slice(1).map((s) => s.name), ['Spec', 'Plan', 'Roadmap']);
  assert.deepEqual(steps.map((s) => s.state.length > 0), [true, true, true, true]);
});

test('#566 in pt-BR the steps on top are Intent · Spec · Plan · Roadmap, no Construção, Entregue or Manter', async () => {
  const app = await editorApp({ doc: 'spec', lang: 'pt-BR' });
  await open(app, 'spec');
  assert.deepEqual(stepsOf(app).map((s) => s.name), ['Intent', 'Spec', 'Plan', 'Roadmap']);
});

test('#566 a click on an approved step only shows its document: nothing is approved, written or answered', async () => {
  const app = await editorApp({ doc: 'spec' });
  await open(app, 'spec');
  const head = String(app.el('#docs-editor-head').innerHTML || '');
  const button = fragment(head, 'data-docs-step-open="intent"');
  assert.notEqual(button, '', 'the approved Intention step cannot be clicked');
  await app.click('#t-step-intent', { dataset: { docsStepOpen: 'intent' }, attrs: { 'data-docs-step-open': 'intent' }, within: ['#docs-editor-head', '#docs-editor'] });
  await app.settle(20);
  const current = stepsOf(app).filter((s) => s.current).map((s) => s.name);
  assert.equal(current.length, 1, `current steps: ${current.join(', ')}`);
  assert.match(current[0], /^Intent(ion)?$/);
  const writes = app.apiCalls.map(([n]) => n).filter((n) => ['acceptDoc', 'startRun', 'resolveApproval', 'requestEdit'].includes(n));
  assert.deepEqual(writes, []);
});
