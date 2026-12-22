const { readSections } = require('./reading-steps.js');
// #568 Documents: approving starts the next document, and the plan goes to the Roadmap in one step
// (fronts/plan/views/docs/docs.js, docs-primary.js, docs-signoff.js, docs-new-item.js, docs-list.js; proposal
// craftorio-docs assets/issues/documents-simple-flow/proposta.md and its mockup.html; #566 and #567 built the one main
// button per state, this joins the documents):
// 1. approving the intention writes the spec, approving the spec writes the plan, with no other click; "Approve … without
//    writing … now" sits in the editor's ⋯ menu (it approves and starts nothing);
// 2. docs:accept (packages/engine/fronts/plan/domains/docs.js acceptDoc) does NOT refuse changes not marked reviewed
//    (checked before writing these tests), so no engine guard is tested here; the screen marks the writer's changes
//    reviewed when the person approves, and the approve is never held by them;
// 3. the plan (#746): "Approve the plan" only saves it; the approved plan's "Create issues" creates them
//    (backlog:create-issue, the epic first, then each step with `parent` and `key`), then the Roadmap step's main button
//    "Put in stage N of the Roadmap" (docs:place-issues, api.placePlanOnRoadmap: today it places them in a new stage at
//    the end, N = the roadmap's stages + 1), or leave them for later (a quiet button that places nothing);
// 4. the New item composer's start: the owner revoked "More options" (PR #680): the choice "Start with an interview"
//    (recommended, already chosen) / "Write directly" is shown open again, as before #568;
// 5. leaving the editor and coming back lands on the same state with the same main button;
// 6. (#746) the run no longer files the plan's issues, so its failures (issues_blocked, file_issues failing) are gone;
// 7. Home (a write-doc run's row) and the item cards open the editor at the same step, with the same main button;
// 8. no coloured border on one side of notes, cards or messages (here: a stripe drawn as a narrow ::before/::after bar;
//    border-left and one-sided shadows are already refused by docs-words-566 and renderer-docs-note-answers-567);
// 9. both languages: the new labels in pt-BR, with the stage name in English.
// Acceptance tests written before the code: the real page in the renderer harness
// (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api, read through the editor's markup only
// (the helpers as renderer-docs-simple-flow-566.test.js). A "main button" is a <button> of the editor whose class has
// `primary`; a "quiet" one is a button without it. The api calls are recorded by their real names (acceptDoc,
// resolveApproval, startRun, markDocReviewed, choosePlanSignoff, planSignoff, placePlanOnRoadmap).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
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
const ACCEPTED = { intent: 'accepted', spec: 'signed off', plan: 'accepted' };

const at = (ms) => new Date(Date.now() - ms).toISOString();
const review = (notes = []) => ({ ts: at(5000), type: 'step.finished', step_id: 'review', output: { score: notes.length ? 5.5 : 9.5, summary: 'ok', checks: [], notes: notes.map((n) => ({ ...n })) } });
const EDIT_GATE = { ts: at(4000), type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' }, choices: [{ id: 'accept' }, { id: 'review_again' }, { id: 'stop' }] };
const runEnded = (status, error = 'stopped') => ({ ts: at(1000), type: 'workflow.finished', status, error: status === 'success' ? null : error });
const NOTES = [
  { anchor: 'problem', severity: 'major', text: 'Say who is hurt.' },
  { anchor: 'outcome', severity: 'major', text: 'Say how it is measured.' },
];

// the plan's issues once created, their epic; not on the Roadmap (the sign-off leaves them out: stage 'none', #566)
const CREATED = [11, 12, 13, 14].map((n, k) => ({ number: n, title: `Write doc: ${['Summary calculations', 'Screen and menu entry', 'Docs and version', 'Release notes'][k]}`, url: `https://github.com/o/r/issues/${n}` }));
const EPIC = { number: 10, title: 'Write doc', url: 'https://github.com/o/r/issues/10' };
const CHOICES = { epic: { title: 'Write doc' }, stage: 'none', language: 'en', execution: 'together' };
const doneRecord = (live) => ({ runId: 'r1', item: ITEM, choices: CHOICES, filed: CREATED, result: { created: CREATED, epic: EPIC, stage: null }, live });
// two stages on the Roadmap, none open after the current one: "stage 3" whether the issues join the next open stage or a new one
const ROADMAP = { state: 'planned', stages: [{ id: 's1', name: 'One', items: [] }, { id: 's2', name: 'Two', items: [] }] };

// the Documents screen of p1; `status` the item's documents' statuses (acceptDoc changes them as docs:accept does),
// `ctx.issues` the item's issues as docs:list gives them
async function editorApp({ doc = 'intent', lang = 'en', api = {}, statuses = null, issues = [], stage = null } = {}) {
  const status = { ...(statuses || STATUSES[doc]) };
  const ctx = { status, issues: [...issues] };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      // This fixture exercises the mechanical sign-off path. The refined path has its own tests.
      refinePlanIssues: undefined,
      planIssueProgress: undefined,
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{
        item: ITEM, stage: stage || doc, title: 'Write doc',
        docs: Object.keys(status).map((d) => ({ doc: d, file: `docs/work/${ITEM}/${d}.md`, status: status[d], translation: null })),
        // the issues created, off the Roadmap (docs:list's `roadmap: false`, doc-item-state.js plan-accepted)
        ...(ctx.issues.length ? { issues: ctx.issues.map((i) => ({ ...i })), roadmap: false } : {}),
      }],
      readDoc: async (_p, item, d) => ({ item, doc: d, status: status[d] || 'draft', source: { file: `docs/work/${item}/${d}.md`, markdown: MD[d] }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => [],
      getBacklog: async () => ({ epics: [] }),
      getRoadmap: async () => ROADMAP,
      planSignoff: async () => null,
      choosePlanSignoff: async () => ({}),
      resolveApproval: async () => ({}),
      acceptDoc: async (_p, _item, d) => { status[d] = ACCEPTED[d]; return { commit: 'f1aaaaaaaa', status: ACCEPTED[d] }; },
      startRun: async () => ({ runId: 'r2' }),
      ...api,
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  // The harness does not parse static markup. Seed the editor's actual classes
  // so removing one during a transition is observable, just as in the browser.
  const tag = /<[^>]+id="docs-editor"[^>]*>/.exec(staticMarkup(app))[0];
  app.el('#docs-editor').className = attrsOf(tag).class;
  app.ctx = ctx;
  return app;
}

async function open(app, doc, events = []) {
  await app.run(`DocsActions.openDoc('${ITEM}', '${doc}')`);
  await app.settle(10);
  if (events.length) await follow(app, events);
}
async function follow(app, events) {
  await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
  await app.settle(30);
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// ---- reading the page (as renderer-docs-simple-flow-566.test.js) --------------------------------------------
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
  const tagOpen = html.slice(0, html.indexOf('>') + 1);
  for (const m of tagOpen.replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
const staticMarkup = (app) => String(app.defs.get('docs')?.markup || '');
const NOT_EDITOR = /^#docs-(new|list|intents|filters|views|sort|lead|chat)/;
const editorElements = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k)).map(([, e]) => e);
const editorHtml = (app) => [fragment(staticMarkup(app), 'id="docs-editor-area"'), ...editorElements(app).map((e) => String(e.innerHTML || ''))].join('\n');

function buttonsIn(html) {
  const out = [];
  for (const m of html.matchAll(/<button\b[^>]*>/gi)) {
    const attrs = attrsOf(m[0]);
    if ('hidden' in attrs) continue;
    out.push({ text: text(elementAt(html, m.index)).replace(/\s+/g, ' ').trim(), primary: String(attrs.class || '').split(/\s+/).includes('primary'), disabled: 'disabled' in attrs, attrs });
  }
  return out;
}
const buttons = (app) => buttonsIn(editorHtml(app));
let clicks = 0;
async function clickButton(app, button, within = ['#docs-toolbar-box', '#docs-gate', '#docs-read-finish', '#docs-editor-head', '#docs-editor']) {
  assert.equal(!!button, true, 'no such button drawn');
  clicks += 1;
  const dataset = {};
  for (const [k, v] of Object.entries(button.attrs)) {
    if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  const sel = button.attrs.id ? `#${button.attrs.id}` : `#t-button-${clicks}`;
  await app.click(sel, { dataset, attrs: button.attrs, within });
  await app.settle(20);
}
function stubConfirm(app, answer) {
  app.sandbox.__confirms = [];
  app.sandbox.__confirmAnswer = answer;
  app.run('confirmDialog = function (...a) { window.__confirms.push(a.map(String)); return Promise.resolve(window.__confirmAnswer); };');
  app.run('window.confirm = function (...a) { window.__confirms.push(a.map(String)); return window.__confirmAnswer; };');
}
const mainButtons = (app) => buttons(app).filter((b) => b.primary).map((b) => b.text);
const quietButtons = (app) => buttons(app).filter((b) => !b.primary).map((b) => b.text);
const editorText = (app) => text(editorHtml(app)).replace(/\s+/g, ' ');
const callNames = (app) => app.apiCalls.map(([n]) => n);
const startedDocs = (app) => app.callsTo('startRun').map(([req]) => req?.inputs?.document);

// the editor's ⋯ menu opened (its toggle clicked), as renderer-docs-simple-flow-566.test.js's pauseOffered
async function openMore(app) {
  clicks += 1;
  await app.click(`#t-more-${clicks}`, { dataset: { docsMore: '' }, attrs: { 'data-docs-more': '', 'data-testid': 'docs-more-menu' }, within: ['#docs-toolbar-box', '#docs-editor-head', '#docs-editor'] });
  await app.settle(10);
}
// the ⋯ item's one label (the mockup's aprovarSo), the same the E2E names (docs.feature): its visible text is its name
const APPROVE_ONLY_EN = /^Approve the (intention without writing the spec|spec without writing the plan) now$/;
const APPROVE_ONLY_PT = /^Aprovar a (intenção sem escrever a spec|spec sem escrever o plano) agora$/;
const approveOnly = (app, re = APPROVE_ONLY_EN) => buttons(app).find((b) => re.test(b.text));

// the main button clicked, its label checked first
async function clickMain(app, label) {
  const main = buttons(app).filter((b) => b.primary);
  assert.deepEqual(main.map((b) => b.text), [label]);
  if (/^Approve the (intention|spec) and write/.test(label)) {
    await readSections(app);
    await require('./reading-steps.js').pressReading(app, 'approve');
  } else await clickButton(app, main[0]);
}

function assertReading(app, doc) {
  const editor = app.el('#docs-editor');
  assert.equal(editor.dataset.stage, doc);
  assert.ok(editor.classList.contains('docs-reading'), doc + ' lost its reading layout');
  assert.equal(app.el('#docs-editor-area').classList.contains('hidden'), false);
}

test('#568 the reading layout is present before the first document arrives', async () => {
  const requested = Promise.withResolvers();
  const response = Promise.withResolvers();
  const app = await editorApp({ api: {
    listDocItems: async () => [{ item: ITEM, title: 'Move documents', stage: 'intent', docs: [] }],
    readDoc: () => { requested.resolve(); return response.promise; },
  } });
  const opening = open(app, 'intent');
  await Promise.race([requested.promise, opening]);
  assert.match(text(app.el('#docs-editor-head').innerHTML), /Move documents/);
  assertReading(app, 'intent');
  assert.equal(app.el('#docs-editor-area').getAttribute('aria-busy'), 'true');
  response.resolve({ item: ITEM, doc: 'intent', status: 'draft', source: { file: 'intent.md', markdown: MD.intent } });
  await opening;
  assertReading(app, 'intent');
  assert.equal(app.el('#docs-editor-area').getAttribute('aria-busy'), null);
  assert.match(app.el('#docs-section-nav').innerHTML, /data-docs-read="mark"/);
  assert.match(text(app.el('#docs-editor-head').innerHTML), /Move documents/);
});

for (const doc of ['intent', 'spec']) {
  test('#568 signed ' + doc + ' allows free reading without approving it again', async () => {
    const app = await editorApp({ doc, statuses: ACCEPTED, stage: 'build' });
    await open(app, doc);
    assertReading(app, doc);
    const nav = () => app.el('#docs-section-nav').innerHTML;
    const next = buttonsIn(nav()).find((b) => b.attrs['data-testid'] === 'docs-section-next');
    const first = app.el('#docs-reader').srcdoc;
    await clickButton(app, next, ['#docs-section-nav', '#docs-editor']);
    assertReading(app, doc);
    assert.notEqual(app.el('#docs-reader').srcdoc, first);
    assert.match(nav(), /data-testid="docs-section-prev"/);
    assert.doesNotMatch(nav() + app.el('#docs-read-finish').innerHTML, /data-docs-read="(?:mark|approve)"/);
    assert.equal(app.callsTo('acceptDoc').length, 0);
    assert.equal(app.callsTo('startRun').length, 0);
  });
}

// ---- 1. approve and go on ------------------------------------------------------------------------------------
for (const [doc, label, next] of [
  ['intent', 'Approve the intention and write the spec', 'spec'],
  ['spec', 'Approve the spec and write the plan', 'plan'],
]) {
  test(`#568 "${label}" at the edit gate starts the ${next}'s writer once the run ends well, with no other click`, async () => {
    const app = await editorApp({ doc });
    await open(app, doc, [review([]), EDIT_GATE]);
    stubConfirm(app, true);
    assertReading(app, doc);
    await clickMain(app, label);
    assertReading(app, doc);
    await follow(app, [runEnded('success')]);
    assertReading(app, next);
    assert.deepEqual(startedDocs(app), [next]);
  });
}

test('#568 "Approve the intention and write the spec" on an intent no run is writing approves it and starts the spec\'s writer', async () => {
  const app = await editorApp();
  await open(app, 'intent');
  stubConfirm(app, true);
  await clickMain(app, 'Approve the intention and write the spec');
  assert.deepEqual(app.callsTo('acceptDoc').map(([, item, d]) => `${item}/${d}`), [`${ITEM}/intent`]);
  assert.deepEqual(startedDocs(app), ['spec']);
});

test('#568 the editor\'s ⋯ menu offers "Approve the intention without writing the spec now" on a ready intention', async () => {
  const app = await editorApp();
  await open(app, 'intent', [review([]), EDIT_GATE]);
  await readSections(app);
  await require('./reading-steps.js').pressReading(app, 'revisit');
  await require('./reading-steps.js').pressReading(app, 'finish');
  assert.match(app.el('#docs-read-finish').innerHTML, /data-docs-read="approve"/);
  assert.equal(app.callsTo('acceptDoc').length, 0);
  await openMore(app);
  const offered = approveOnly(app);
  assert.deepEqual(offered ? { text: offered.text, primary: offered.primary } : `missing: ${quietButtons(app).join(' | ')}`,
    { text: 'Approve the intention without writing the spec now', primary: false });
});

test('#568 "Approve … without writing … now" approves the intention (docs:accept, the gate answered accept) and writes no spec', async () => {
  const app = await editorApp();
  await open(app, 'intent', [review([]), EDIT_GATE]);
  stubConfirm(app, true);
  await readSections(app);
  await openMore(app);
  await clickButton(app, approveOnly(app));
  await follow(app, [runEnded('success')]);
  assert.deepEqual({
    accepted: app.callsTo('acceptDoc').map(([, item, d]) => `${item}/${d}`),
    answered: app.callsTo('resolveApproval').map((args) => args[1]),
    started: app.callsTo('startRun').length,
  }, { accepted: [`${ITEM}/intent`], answered: ['accept'], started: 0 });
});

test('#568 "Approve … without writing … now" on a spec no run is writing approves it and writes no plan', async () => {
  const app = await editorApp({ doc: 'spec' });
  await open(app, 'spec');
  stubConfirm(app, true);
  await readSections(app);
  await openMore(app);
  await clickButton(app, approveOnly(app));
  assert.deepEqual({ accepted: app.callsTo('acceptDoc').map(([, item, d]) => `${item}/${d}`), started: app.callsTo('startRun').length }, { accepted: [`${ITEM}/spec`], started: 0 });
});

// ---- 2. the writer's changes left to review: approving marks them reviewed (docs:accept refuses nothing) -----
const SHAS = ['c1aaaaaaaa', 'c2bbbbbbbb'];
const withChanges = () => ({
  listDocChanges: async () => ({
    changes: SHAS.map((commit, k) => ({ commit, messageId: `req-${k + 1}`, subject: `Change ${k + 1}`, files: [`docs/work/${ITEM}/intent.md`], undone: false })),
    unreviewed: [...SHAS], base: 'abc123',
  }),
  markDocReviewed: async (_runId, commit) => ({ commit }),
});

test('#568 two changes not yet reviewed never hold the approve: its main button is on', async () => {
  const app = await editorApp({ api: withChanges() });
  await open(app, 'intent', [review([]), EDIT_GATE]);
  const main = buttons(app).filter((b) => b.primary);
  assert.deepEqual(main.map((b) => [b.text, b.disabled]), [['Approve the intention and write the spec', false]]);
});

test('#568 approving marks each change not yet reviewed as reviewed before docs:accept', async () => {
  const app = await editorApp({ api: withChanges() });
  await open(app, 'intent', [review([]), EDIT_GATE]);
  stubConfirm(app, true);
  await clickMain(app, 'Approve the intention and write the spec');
  const names = callNames(app);
  assert.deepEqual(app.callsTo('markDocReviewed').map(([runId, commit]) => `${runId}:${commit}`).sort(), SHAS.map((c) => `r1:${c}`));
  assert.equal(names.lastIndexOf('markDocReviewed') < names.indexOf('acceptDoc'), true, `calls in order: ${names.join(', ')}`);
});

// ---- 3. the plan: approve and create the issues, then the Roadmap step -------------------------------------
// the plan approved at its edit gate; planSignoff answers `record` for the run (the issues filed, or not)
test('#756 selecting Plan from a signed Spec opens its text before its issues', async () => {
  const app = await editorApp({ doc: 'plan', statuses: ACCEPTED, stage: 'build' });
  await open(app, 'spec');
  const plan = buttons(app).find((b) => b.attrs['data-docs-step-open'] === 'plan');
  await clickButton(app, plan);
  await app.settle(30);
  assertReading(app, 'plan');
  assert.equal(app.el('#docs-read-finish').hidden, true);
  assert.match(app.el('#docs-reader').srcdoc, /Summary calculations/);
  assert.equal(app.callsTo('createBacklogIssue').length, 0);
});

async function approvePlan({ lang = 'en', label = 'Approve the plan', api = {} } = {}) {
  const app = await editorApp({ doc: 'plan', lang, api });
  await open(app, 'plan', [review([]), EDIT_GATE]);
  stubConfirm(app, true);
  await clickMain(app, label);
  return app;
}
// #746 the approved plan opened again: "Create issues" calls backlog:create-issue once per issue (the epic first)
async function issuesCreated(lang = 'en') {
  let next = 10;
  const app = await editorApp({
    doc: 'plan', lang, stage: 'build', statuses: ACCEPTED,
    api: {
      createBacklogIssue: async (_p, title, _body, labels, parent, _stage, key) => {
        app.ctx.progress ??= app.el('#docs-read-finish').innerHTML;
        const issue = { number: next++, title, labels, parent, key, url: `https://github.com/o/r/issues/${next - 1}` };
        if (parent) app.ctx.issues.push(issue);
        return { issues: [issue] };
      },
    },
  });
  await open(app, 'plan');
  await app.settle(30);
  await clickMain(app, lang === 'en' ? 'Create issues' : 'Criar issues');
  await app.settle(30);
  return app;
}

test('#746 approving the plan sends the sign-off\'s choices, then docs:accept, then answers its gate, and creates no issue', async () => {
  const app = await approvePlan();
  const names = callNames(app).filter((n) => ['choosePlanSignoff', 'acceptDoc', 'resolveApproval', 'createBacklogIssue'].includes(n));
  assert.deepEqual(names, ['choosePlanSignoff', 'acceptDoc', 'resolveApproval']);
});

test('#746 "Create issues" creates the epic, then each step with the epic as parent and a stable key', async () => {
  const app = await issuesCreated();
  const calls = app.callsTo('createBacklogIssue').map(([, title, , labels, parent, , key]) => ({ title, epic: (labels || []).includes('epic'), parent, key }));
  assert.equal(calls.length, 5, `the calls: ${JSON.stringify(calls)}`);
  assert.deepEqual(calls[0], { title: 'Write doc', epic: true, parent: null, key: `${ITEM}/epic` });
  assert.deepEqual(calls.slice(1).map((c) => [c.parent, c.key]), [1, 2, 3, 4].map((n) => [10, `${ITEM}/${n}`]));
});

test('#568 once the plan\'s issues are created the one main button is "Put in stage 3 of the Roadmap"', async () => {
  const app = await issuesCreated();
  assertReading(app, 'plan');
  assert.match(app.ctx.progress, /data-testid="signoff-creating"/);
  const finish = app.el('#docs-read-finish');
  assert.equal(finish.hidden, false);
  assert.match(finish.innerHTML, /data-testid="signoff-done"/);
  assert.deepEqual(mainButtons(app), ['Put in stage 3 of the Roadmap'], `the screen: ${editorText(app).slice(0, 500)}`);
});

test('#568 in pt-BR once the plan\'s issues are created the one main button is "Colocar na etapa 3 do Roadmap"', async () => {
  const app = await issuesCreated('pt-BR');
  assert.deepEqual(mainButtons(app), ['Colocar na etapa 3 do Roadmap'], `a tela: ${editorText(app).slice(0, 500)}`);
});

test('#568 reading the plan again after creating issues never files or places them twice', async () => {
  const app = await issuesCreated();
  await require('./reading-steps.js').pressReading(app, 'revisit');
  assertReading(app, 'plan');
  assert.equal(app.el('#docs-read-finish').hidden, true);
  assert.match(app.el('#docs-reader').srcdoc, /Summary calculations/);
  assert.equal(app.callsTo('createBacklogIssue').length, 5);
  assert.equal(app.callsTo('placePlanOnRoadmap').length, 0);
});

// the plan approved earlier, its issues created and off the Roadmap; opened again with no run on it
async function plannedApp({ lang = 'en', api = {} } = {}) {
  const app = await editorApp({
    doc: 'plan', lang, statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, issues: CREATED,
    api: {
      planSignoff: async () => doneRecord(false), // the latest sign-off of the item (no run) or the run's record alike
      placePlanOnRoadmap: async () => ({ ...doneRecord(false), choices: { ...CHOICES, stage: 'new' }, result: { created: CREATED, epic: EPIC, stage: { id: 's3', number: 3 } } }),
      ...api,
    },
  });
  await open(app, 'plan');
  await app.settle(30);
  return app;
}

test('#568 "Put in stage 3 of the Roadmap" places the plan\'s issues (docs:place-issues for its run)', async () => {
  const app = await plannedApp();
  assertReading(app, 'plan');
  assert.match(app.el('#docs-read-finish').innerHTML, /data-testid="signoff-done"/);
  await clickMain(app, 'Put in stage 3 of the Roadmap');
  assert.deepEqual(app.callsTo('placePlanOnRoadmap').map(([p, runId]) => `${p}:${runId}`), ['p1:r1']);
});

test('#568 beside "Put in stage 3 of the Roadmap" a quiet button leaves the issues for later', async () => {
  const app = await plannedApp();
  const later = quietButtons(app).filter((b) => /\blater\b|off the roadmap|not now/i.test(b));
  assert.equal(later.length, 1, `the quiet buttons: ${quietButtons(app).join(' | ')}`);
});

test('#568 leaving the issues for later places nothing on the Roadmap', async () => {
  const app = await plannedApp();
  const later = buttons(app).find((b) => !b.primary && /\blater\b|off the roadmap|not now/i.test(b.text));
  await clickButton(app, later);
  assert.equal(app.callsTo('placePlanOnRoadmap').length, 0);
});

test('#568 in pt-BR the quiet way to leave the issues for later is in Portuguese', async () => {
  const app = await plannedApp({ lang: 'pt-BR' });
  const later = quietButtons(app).filter((b) => /\bdepois\b|fora do roadmap|agora não/i.test(b));
  assert.equal(later.length, 1, `os botões discretos: ${quietButtons(app).join(' | ')}`);
});

// ---- 4. a new idea starts directly ---------------------------------------------------------------------------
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
const composerHtml = (app) => String(app.el('#docs-new-item').innerHTML || '');
const IDEA = 'I want to export the runs to a CSV file, with the filter the screen shows.';
async function composer(lang = 'en') {
  const app = await editorApp({ lang, api: { readDoc: async () => { throw new Error('not written yet'); }, startRun: async () => ({ runId: 'r9' }) } });
  app.run("showView('docs')");
  await app.settle(20);
  return app;
}
// whether the element carrying `mark` is inside a hidden element or a closed <details>
function concealed(html, mark) {
  const i = html.indexOf(mark);
  if (i < 0) return true;
  for (const m of html.matchAll(/<([a-zA-Z][\w-]*)\b[^>]*>/g)) {
    if (m.index > i) break;
    const attrs = attrsOf(m[0]);
    const closed = ('hidden' in attrs) || (m[1].toLowerCase() === 'details' && !('open' in attrs));
    if (closed && m.index + elementAt(html, m.index).length > i) return true;
  }
  return false;
}

// the composer's how-to-start choices as drawn: [id, checked]
const howChoices = (html) => elementsWith(html, 'data-docs-how=').map((b) => [attrsOf(b)['data-docs-how'], attrsOf(b)['aria-checked']]);

test('#568 the New item composer starts with the interview by default: the writer is asked for it (PR #680)', async () => {
  const app = await composer();
  await type(app, 'docs-new-idea', IDEA);
  await press(app, '#docs-new-start', { dataset: { testid: 'docs-new-start' } });
  const [req] = app.callsTo('startRun').map(([r]) => r);
  assert.notEqual(req, undefined, 'the composer started no writer');
  assert.equal(req.inputs?.interview, true, `the writer's inputs: ${JSON.stringify(req.inputs)}`);
});

for (const [locale, label] of [['en', 'Start interview'], ['pt-BR', 'Começar entrevista']]) {
  test('#568 only an interview is offered in ' + locale, async () => {
    const html = composerHtml(await composer(locale));
    assert.deepEqual(howChoices(html), []);
    assert.ok(text(html).includes(label));
  });
}

// ---- 5. coming back: the same state, the same main button -----------------------------------------------------
// the intention waiting at its run's edit gate, reviewed with `notes`: the run, its gate and the recorded verdict as
// docs:list, the active runs and docs:changes give them to an editor opened again
const atGate = (notes = []) => ({
  listDocItems: async () => [{ item: ITEM, stage: 'intent', title: 'Write doc', runId: 'r1', runDoc: 'intent', runStatus: 'waiting', runStep: 'edit', gate: { step: 'edit' },
    docs: [{ doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'draft', translation: null }] }],
  listActiveRuns: async () => [{ runId: 'r1', gates: [{ approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' }, choices: [{ id: 'accept' }, { id: 'review_again' }, { id: 'stop' }] }] }],
  listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123', review: { visit: 1, output: review(notes).output, reviewed: [] } }),
});
async function back(app) {
  await app.click('#t-back', { dataset: { docsBack: '' }, attrs: { 'data-docs-back': '' }, within: ['#docs-editor-head', '#docs-editor'] });
  await app.settle(20);
}
const openRun = async (app) => { await app.run(`DocsActions.openDoc('${ITEM}', 'intent', { runId: 'r1' })`); await app.settle(30); };

for (const notes of [[], NOTES]) {
  test(`#829 leaving the editor and coming back preserves sign-off with ${notes.length ? 'legacy notes' : 'no notes'}`, async () => {
    const label = 'Approve the intention and write the spec';
    const app = await editorApp({ api: atGate(notes) });
    await openRun(app);
    const before = mainButtons(app);
    await back(app);
    await openRun(app);
    assert.deepEqual({ before, after: mainButtons(app) }, { before: [label], after: [label] });
  });
}

test('#568 a plan whose issues were created, opened again, has the one main button "Put in stage 3 of the Roadmap"', async () => {
  const app = await plannedApp();
  assert.deepEqual(mainButtons(app), ['Put in stage 3 of the Roadmap']);
});

test('#568 left during the Roadmap step and opened again, the plan is still at "Put in stage 3 of the Roadmap"', async () => {
  const app = await plannedApp();
  await back(app);
  await open(app, 'plan');
  await app.settle(30);
  assert.deepEqual(mainButtons(app), ['Put in stage 3 of the Roadmap']);
});

// ---- 6. a plan whose steps already name their issues --------------------------------------------------------
// the plan's steps each name an issue (e.g. filed by the Product Owner): nothing left to create
const PLAN_FILED = '# Plan: Write doc\n\n## Order of work\n\n1. Summary calculations (#11)\n2. Screen and menu entry (#12)\n3. Docs and version (#13)\n4. Release notes (#14)\n';

// ---- 7. Home and the item cards open the same step -------------------------------------------------------
test('#568 Home\'s row of the intention\'s run opens the editor at "Approve the intention and write the spec"', async () => {
  const app = await editorApp({ api: atGate() });
  app.run(`state.runs.set('r1', { run: { runId: 'r1', file: 'write-doc.yaml', workflow: 'write-doc', projectId: 'p1', inputs: { item: '${ITEM}', document: 'intent' } } })`);
  await app.run("openHomeRun('r1')");
  await app.settle(30);
  assert.deepEqual(mainButtons(app), ['Approve the intention and write the spec']);
});

// a card's button that opens it (its filled one, else its first), clicked through #docs-list with its own data-* attributes
async function openCard(app) {
  const card = elementsWith(String(app.el('#docs-list').innerHTML || ''), 'data-testid="docs-item-card"').find((c) => attrsOf(c)['data-item'] === ITEM) || '';
  const all = buttonsIn(fragment(card, 'docs-item-actions'));
  const filled = all.find((b) => b.primary) || all[0];
  assert.notEqual(filled, undefined, `no button on the card: ${text(card)}`);
  const dataset = {};
  for (const [k, v] of Object.entries(filled.attrs)) if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  await app.click('#docs-list', { dataset });
  await app.settle(30);
}

test('#568 the card of the intention waiting at its gate opens the editor at "Approve the intention and write the spec"', async () => {
  const app = await editorApp({ api: atGate() });
  await openCard(app);
  assert.deepEqual(mainButtons(app), ['Approve the intention and write the spec']);
});

test('#568 the card of a plan whose issues were created opens the editor at "Put in stage 3 of the Roadmap"', async () => {
  const app = await editorApp({
    doc: 'plan', stage: 'build', statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, issues: CREATED,
    api: { planSignoff: async () => doneRecord(false) },
  });
  await openCard(app);
  await app.settle(30);
  const opened = app.callsTo('readDoc').map(([, item, d]) => `${item}/${d}`);
  assert.deepEqual(mainButtons(app), ['Put in stage 3 of the Roadmap'], `documents read after the card's click: ${opened.join(', ') || 'none (the editor did not open)'}`);
});

// the plan accepted, its issues created off the Roadmap, its run over: Home (the view `dashboard`) of p1
const PLACED_PLAN = { doc: 'plan', stage: 'build', statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, issues: CREATED, api: { planSignoff: async () => doneRecord(false) } };
const homeBody = (app) => String(app.el('#home-body').innerHTML || '');
const homeRows = (app) => elementsWith(homeBody(app), 'data-testid="home-needs-item"').map((r) => text(r).replace(/\s+/g, ' ').trim());

test('#568 Home lists the plan whose issues wait off the Roadmap: its title, "Ready for the Roadmap" and "Open plan"', async () => {
  const app = await editorApp(PLACED_PLAN);
  app.run("showView('dashboard')");
  await app.settle(30);
  const rows = homeRows(app).filter((r) => r.includes('Write doc'));
  assert.equal(rows.length, 1, `the "What needs you" rows: ${homeRows(app).join(' | ') || 'none'}`);
  assert.deepEqual({ ready: rows[0].includes('Ready for the Roadmap'), open: rows[0].includes('Open plan'), button: homeBody(app).includes(`data-home-plan="${ITEM}"`) }, { ready: true, open: true, button: true }, rows[0]);
});

test('#568 Home lists no Roadmap row for a plan whose issues are not created yet', async () => {
  const app = await editorApp({ ...PLACED_PLAN, issues: [] });
  app.run("showView('dashboard')");
  await app.settle(30);
  assert.equal(homeBody(app).includes('data-home-plan='), false, `the "What needs you" rows: ${homeRows(app).join(' | ') || 'none'}`);
});

test('#568 Home\'s "Open plan" opens the plan\'s editor at "Put in stage 3 of the Roadmap"', async () => {
  const app = await editorApp(PLACED_PLAN);
  app.run("showView('dashboard')");
  await app.settle(30);
  await app.click('[data-home-plan]', { dataset: { homePlan: ITEM }, attrs: { 'data-home-plan': ITEM }, within: ['#view-dashboard'] });
  await app.settle(30);
  assert.deepEqual({ view: app.state().view, main: mainButtons(app) }, { view: 'docs', main: ['Put in stage 3 of the Roadmap'] });
});

// an accepted plan with no run whose issues are still to create, opened from its card: its button names them
test('#568 #746 an accepted plan whose issues are still to create has the one main button "Create issues"', async () => {
  let resolveRoadmap;
  const roadmap = new Promise((resolve) => { resolveRoadmap = resolve; });
  const app = await editorApp({ doc: 'plan', stage: 'build', statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, api: { getRoadmap: () => roadmap } });
  await open(app, 'plan');
  // Replacing the title bar would detach the focused button, even with identical markup.
  const head = app.el('#docs-editor-head');
  assert.match(elementsWith(head.innerHTML, 'data-testid="doc-step"')[3], /aria-current="step"/);
  let html = head.innerHTML, redraws = 0;
  Object.defineProperty(head, 'innerHTML', { get: () => html, set(value) { html = value; redraws++; } });
  resolveRoadmap(ROADMAP);
  await app.settle(30);
  assert.equal(redraws, 0, 'the preview keeps focus in the unchanged Roadmap header');
  assert.deepEqual(mainButtons(app), ['Create issues'], `the screen: ${editorText(app).slice(0, 500)}`);
});

// the accepted plan's preview read with nothing left to create (each step names its issue, e.g. filed by the Product
// Owner), its item listing none yet: approving again is no step of it (docs-primary.js's label from signoffAccept)
test('#568 an accepted plan with nothing left to create never offers "Approve the plan" again as its main button', async (t) => {
  const planMd = MD.plan;
  t.after(() => { MD.plan = planMd; });
  MD.plan = PLAN_FILED;
  let resolveRoadmap;
  const roadmap = new Promise((resolve) => { resolveRoadmap = resolve; });
  const app = await editorApp({ doc: 'plan', stage: 'build', statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, api: { getRoadmap: () => roadmap } });
  const steps = () => elementsWith(app.el('#docs-editor-head').innerHTML, 'data-testid="doc-step"');
  await open(app, 'plan');
  assert.match(steps()[3], /aria-current="step"/, 'Roadmap while waiting for the preview');
  resolveRoadmap(ROADMAP);
  await app.settle(30);
  assert.match(steps()[2], /aria-current="step"/, 'Plan when the preview has nothing to create');
  assert.doesNotMatch(steps()[2], /data-docs-step-open/);
  assert.doesNotMatch(steps()[3], /aria-current|data-docs-step-open/);
  assert.equal(app.el('#docs-read-finish').hidden, true);
  const before = app.apiCalls.length;
  const main = buttons(app).find((b) => b.primary);
  if (main) await clickButton(app, main);
  const names = app.apiCalls.slice(before).map(([n]) => n);
  assert.deepEqual({ approveAgain: mainButtons(app).filter((b) => /^Approve the plan\b/.test(b)), deadMain: !!main && !names.length },
    { approveAgain: [], deadMain: false }, `the main buttons: ${mainButtons(app).join(' | ')}; calls after its click: ${names.join(', ') || 'none'}`);
});

// the menu's Documents entry from an open document: the list on its Items tab, even when the Intents tab was chosen
test('#568 leaving a document through the menu\'s Documents lands on the Items tab, never on Intents', async () => {
  const app = await editorApp();
  await app.click('#docs-views', { dataset: { docsView: 'intents' }, attrs: { 'data-docs-view': 'intents' } });
  await app.settle(10);
  const before = app.el('#docs-intents').classList.contains('hidden');
  await open(app, 'intent');
  app.run("viewRegistry.get('docs').fromMenu(); showView('docs')");
  await app.settle(30);
  assert.deepEqual({
    intentsBefore: before ? 'hidden' : 'shown',
    items: app.el('#docs-list').classList.contains('hidden') ? 'hidden' : 'shown',
    intents: app.el('#docs-intents').classList.contains('hidden') ? 'hidden' : 'shown',
    editor: app.el('#docs-editor-area').classList.contains('hidden') ? 'hidden' : 'shown',
  }, { intentsBefore: 'shown', items: 'shown', intents: 'hidden', editor: 'hidden' });
});

// ---- 8. no coloured stripe on one side, drawn as a narrow bar ----------------------------------------------------
test('#568 no note, card or message of the docs styles draws a coloured bar on its left (a narrow ::before / ::after)', () => {
  const dir = path.join(__dirname, '..', '..', 'views', 'docs');
  const found = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!/::?(before|after)\b/.test(m[1])) continue;
      const d = m[2];
      const atLeft = /(?:^|;)\s*(left|inset-inline-start)\s*:\s*0(px)?\s*(;|$)/.test(d);
      const narrow = /(?:^|;)\s*(width|inline-size)\s*:\s*[1-6]px\b/.test(d);
      const tall = /(?:^|;)\s*(top\s*:\s*0|bottom\s*:\s*0|height\s*:\s*100%|inset\s*:)/.test(d);
      const painted = /(?:^|;)\s*background(-color)?\s*:\s*(?!transparent|none)/.test(d);
      if (atLeft && narrow && tall && painted) found.push(`${file}: ${m[1].trim()}`);
    }
  }
  assert.deepEqual(found, []);
});

// ---- 9. both languages -------------------------------------------------------------------------------------
test('#568 in pt-BR the ⋯ menu\'s approve without writing reads "Aprovar a intenção sem escrever a spec agora"', async () => {
  const app = await editorApp({ lang: 'pt-BR' });
  await open(app, 'intent', [review([]), EDIT_GATE]);
  await readSections(app);
  await openMore(app);
  const offered = approveOnly(app, APPROVE_ONLY_PT);
  assert.equal(offered?.text || `missing: ${quietButtons(app).join(' | ')}`, 'Aprovar a intenção sem escrever a spec agora');
});

test('#568 in pt-BR the plan opened again at the Roadmap step reads "Colocar na etapa 3 do Roadmap", no English left', async () => {
  const app = await plannedApp({ lang: 'pt-BR' });
  const main = mainButtons(app);
  assert.deepEqual(main, ['Colocar na etapa 3 do Roadmap']);
  assert.equal(main.some((b) => /\b(put|stage|later|try again)\b/i.test(b)), false);
});
