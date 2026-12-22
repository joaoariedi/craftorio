const { readSections } = require('./reading-steps.js');
// #263 the Documents editor (fronts/plan/views/docs/docs.js, docs-panels.js) has ONE highlighted primary
// action that moves the document on, by its state: a draft/proposed document without a run is accepted
// (#384 Go to the Spec / Go to the Plan / Accept plan, after a confirmation, docs:accept without a runId, then
// the document and the list read again, nothing pushed); a run's edit gate sends it to review; a run's
// approval gate accepts it; an accepted document offers the next stage (Write the spec / Write the plan /
// Create the issues). A disabled primary says why in its title. The real page in the renderer harness
// (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api; the primary button is the
// element carrying `data-docs-primary`, read from the editor's markup (toolbar, gate, head).
// The confirmation is app.js's confirmDialog (the one docs.js already uses to stop a run), stubbed in the
// page's realm (window.confirm too, should the screen use it).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const DOCS = ['intent', 'spec', 'plan'];
const ACCEPTED = { intent: 'accepted', spec: 'signed off', plan: 'accepted' };

const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
const APPROVAL_GATE = { type: 'approval.requested', approval_id: 'a7', step_id: 'approval', choices: ['accept', 'revise'] };

// the page with item `write-doc` whose documents have the statuses of `statuses` (doc → status),
// changed by `acceptDoc` (the service's docs:accept writes the accepted status)
async function editorApp({ statuses = { intent: 'proposed' }, lang = 'en', api = {}, item = {} } = {}) {
  const status = { ...statuses };
  const items = () => [{
    ...item,
    item: ITEM,
    stage: 'intent',
    docs: Object.keys(status).map((doc) => ({ doc, file: `docs/work/${ITEM}/${doc}.md`, status: status[doc], translation: null })),
  }];
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => items(),
      readDoc: async (_p, item, doc) => ({ item, doc, status: status[doc] || 'draft', source: { file: `docs/work/${item}/${doc}.md`, markdown: '# Doc\n\n## Summary\n\nText.\n' }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      acceptDoc: async (_p, _item, doc) => { status[doc] = ACCEPTED[doc]; return {}; },
      resolveApproval: async () => ({}),
      startRun: async () => ({ runId: 'r9' }),
      ...api,
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  stubConfirm(app, true);
  return app;
}

// the confirmation's answer; every confirmation asked is recorded in window.__confirms
function stubConfirm(app, answer) {
  app.sandbox.__confirms = [];
  app.sandbox.__confirmAnswer = answer;
  app.run('confirmDialog = function (...a) { window.__confirms.push(a.map(String)); return Promise.resolve(window.__confirmAnswer); };');
  app.run('window.confirm = function (...a) { window.__confirms.push(a.map(String)); return window.__confirmAnswer; };');
}
const confirmsAsked = (app) => app.sandbox.__confirms.length;

async function open(app, doc, events = []) {
  await app.run(`DocsActions.openDoc('${ITEM}', '${doc}')`);
  await app.settle(10);
  if (events.length) {
    await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
    await app.settle(10);
  }
}

// the editor's markup where the primary action may be drawn
// #376 the plan's sign-off takes the document's place (#docs-read-finish), no longer the foot's #docs-gate
const editorMarkup = (app) => ['#docs-toolbar-box', '#docs-gate', '#docs-editor-head', '#docs-read-finish'].map((s) => String(app.el(s).innerHTML || '')).join('\n');

// each element carrying data-docs-primary: its open tag, its text, disabled, its title and attributes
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
    from = html.indexOf('>', at) + 1;
  }
}
function attrsOf(openTag) {
  const attrs = {};
  for (const m of openTag.replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
function primaries(app) {
  return elementsWith(editorMarkup(app), 'data-docs-primary').map((html) => {
    const open = html.slice(0, html.indexOf('>') + 1);
    const attrs = attrsOf(open);
    return { label: text(html), disabled: 'disabled' in attrs, title: attrs.title || '', attrs };
  });
}
const enabledPrimaries = (app) => primaries(app).filter((p) => !p.disabled);

// a click on the (only) primary button: a fake element with the drawn button's attributes, seen by the
// editor's click listeners
let clicks = 0;
async function clickPrimary(app) {
  const [p] = primaries(app);
  if (p && app.el('#docs-section-nav').innerHTML.includes('data-docs-read="mark"') && /^Approve/.test(p.label)) {
    await readSections(app);
    return require('./reading-steps.js').pressReading(app, 'approve');
  }
  assert.equal(!!p, true, 'no primary button (data-docs-primary) to click');
  clicks += 1;
  const dataset = {};
  for (const [k, v] of Object.entries(p.attrs)) {
    if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  await app.click(`#t-primary-${clicks}`, { dataset, attrs: p.attrs, within: ['#docs-toolbar-box', '#docs-gate', '#docs-editor'] });
  await app.settle(20);
}

// #384 the intent's and the spec's accept are named by where they go; their title says they accept / sign it first
// #566: one verb saying both things it does; the help title is gone
const LABEL_TO_ACCEPT = { intent: 'Approve the intention and write the spec', spec: 'Approve the spec and write the plan', plan: 'Approve the plan' };
const ACCEPT_HELP = { intent: '', spec: '', plan: '' };
const NOT_ACCEPTED = { intent: 'proposed', spec: 'draft', plan: 'draft' };
// #568 an accepted plan's button names the issues its sign-off lists (one in this mock), as its approve does
const NEXT_STAGE = { intent: 'Write the spec', spec: 'Write the plan', plan: 'Create issues' }; // #746 the approved plan's preview creates its issues

// ---- a draft / proposed document without a run ------------------------------------------------------
for (const doc of DOCS) {
  test(`#263 a ${NOT_ACCEPTED[doc]} ${doc} without a run has one enabled primary button "${LABEL_TO_ACCEPT[doc]}"`, async () => {
    const app = await editorApp({ statuses: { intent: doc === 'intent' ? 'proposed' : 'accepted', ...(doc !== 'intent' ? { [doc]: NOT_ACCEPTED[doc] } : {}) } });
    await open(app, doc);
    const list = primaries(app);
    assert.equal(list.length, 1, `primary buttons: ${list.length}`);
    assert.equal(list[0].label, LABEL_TO_ACCEPT[doc]);
    assert.equal(list[0].disabled, false);
    assert.equal(list[0].title, ACCEPT_HELP[doc]);
  });
}

test('#263 the primary approve of the intent asks for confirmation and calls docs:accept for the document without a runId', async () => {
  const app = await editorApp({ statuses: { intent: 'proposed' } });
  await open(app, 'intent');
  await clickPrimary(app);
  assert.equal(confirmsAsked(app), 1);
  const calls = app.callsTo('acceptDoc');
  assert.equal(calls.length, 1, `acceptDoc calls: ${calls.length}`);
  assert.equal(calls[0][0], 'p1');
  assert.equal(calls[0][1], ITEM);
  assert.equal(calls[0][2], 'intent');
  assert.equal(calls[0][3] === undefined || calls[0][3] === null, true, `runId sent: ${String(calls[0][3])}`);
  assert.equal(app.callsTo('resolveApproval').length, 0, 'no gate to answer without a run');
});

test('#263 canceling the approval leaves the Intent unapproved', async () => {
  const app = await editorApp({ statuses: { intent: 'proposed' } });
  await open(app, 'intent');
  stubConfirm(app, false);
  await clickPrimary(app);
  assert.equal(confirmsAsked(app), 1);
  assert.equal(app.callsTo('acceptDoc').length, 0);
});

test('#263 after an accept without a run the list of items is read again', async () => {
  const app = await editorApp({ statuses: { intent: 'proposed' } });
  await open(app, 'intent');
  const before = app.callsTo('listDocItems').length;
  await clickPrimary(app);
  assert.equal(app.callsTo('acceptDoc').length, 1, 'acceptDoc was not called');
  assert.equal(app.callsTo('listDocItems').length > before, true, 'the list was not read again');
});

test('#263 after an accept without a run the document is read again and the spec is written right after', async () => {
  const app = await editorApp({ statuses: { intent: 'proposed' } });
  await open(app, 'intent');
  const before = app.callsTo('readDoc').length;
  await clickPrimary(app);
  assert.equal(app.callsTo('acceptDoc').length, 1, 'acceptDoc was not called');
  assert.equal(app.callsTo('readDoc').length > before, true, 'the document was not read again');
  // #566: the next document is written automatically (no "Write the spec" primary); no main button while it writes
  assert.deepEqual(app.callsTo('startRun').map(([p]) => p.inputs.document), ['spec']);
  assert.deepEqual(primaries(app).map((p) => p.label), []);
});

test('#263 an accept without a run pushes nothing', async () => {
  const app = await editorApp({ statuses: { intent: 'proposed' } });
  await open(app, 'intent');
  const before = app.apiCalls.length;
  await clickPrimary(app);
  assert.equal(app.callsTo('acceptDoc').length, 1, 'acceptDoc was not called');
  // Only what the click caused, and only writes: reads such as listUnpushed (the boot and a
  // refresh may call it) push nothing.
  const pushes = app.apiCalls.slice(before).map(([n]) => n)
    .filter((n) => /push/i.test(n) && !/^(list|get|read|count|has)/i.test(n));
  assert.deepEqual(pushes, []);
});

// ---- a run on the document ----------------------------------------------------------------------
// #366 the draft comes out reviewed: the edit gate's primary is the sign-off.
test('#263 at the run\'s edit gate the primary button is an enabled "Approve the intention and write the spec" (#566)', async () => {
  const app = await editorApp({ statuses: { intent: 'draft' } });
  await open(app, 'intent', [EDIT_GATE]);
  const list = primaries(app);
  assert.equal(list.length, 1, `primary buttons: ${list.length}`);
  assert.equal(list[0].label, LABEL_TO_ACCEPT.intent); // #566: the approve's new label
  assert.equal(list[0].disabled, false);
  assert.equal(list[0].title, ACCEPT_HELP.intent);
});

test('#263 at the run\'s approval gate the primary button is an enabled "Approve the intention and write the spec" (the accept, #566)', async () => {
  const app = await editorApp({ statuses: { intent: 'draft' } });
  await open(app, 'intent', [APPROVAL_GATE]);
  const list = primaries(app);
  assert.equal(list.length, 1, `primary buttons: ${list.length}`);
  assert.equal(list[0].label, LABEL_TO_ACCEPT.intent); // #566: the approve's new label
  assert.equal(list[0].disabled, false);
});

test('#263 the primary Accept at the approval gate accepts with the run and answers its gate', async () => {
  const app = await editorApp({ statuses: { intent: 'draft' } });
  await open(app, 'intent', [APPROVAL_GATE]);
  await clickPrimary(app);
  const calls = app.callsTo('acceptDoc');
  assert.equal(calls.length, 1, `acceptDoc calls: ${calls.length}`);
  assert.equal(calls[0][3], 'r1');
  assert.deepEqual(app.callsTo('resolveApproval').map((a) => [a[0], a[1]]), [['a7', 'accept']]);
});

// ---- an accepted document: the next stage -------------------------------------------------------
for (const doc of DOCS) {
  test(`#263 an accepted ${doc} has one enabled primary button "${NEXT_STAGE[doc]}"`, async () => {
    const statuses = { intent: 'accepted' };
    if (doc !== 'intent') statuses.spec = 'signed off';
    if (doc === 'plan') statuses.plan = 'accepted';
    const app = await editorApp({ statuses });
    await open(app, doc);
    const list = primaries(app);
    assert.equal(list.length, 1, `primary buttons: ${list.length}`);
    assert.equal(list[0].label, NEXT_STAGE[doc]);
    assert.equal(list[0].disabled, false);
  });
}

// ---- a disabled primary says why ----------------------------------------------------------------
test('#263 while the writer works (a run, no gate yet) no primary button is drawn', async () => {
  const app = await editorApp({ statuses: { intent: 'draft' } });
  // a run followed with no gate open: an unrelated gate resolved redraws the gate area and the toolbar
  await open(app, 'intent', [{ type: 'approval.resolved', approval_id: 'none' }]);
  const list = primaries(app);
  assert.equal(list.length, 0, `primary buttons: ${list.length}`); // #566: no main button while a run writes (the status line says why)
});

// ---- no dead end --------------------------------------------------------------------------------
const STATES = [
  ['a proposed intent', { intent: 'proposed' }, 'intent', []],
  ['a draft spec', { intent: 'accepted', spec: 'draft' }, 'spec', []],
  ['a draft plan', { intent: 'accepted', spec: 'signed off', plan: 'draft' }, 'plan', []],
  ['an intent at the edit gate', { intent: 'draft' }, 'intent', [EDIT_GATE]],
  ['an intent at the approval gate', { intent: 'draft' }, 'intent', [APPROVAL_GATE]],
  ['an accepted intent', { intent: 'accepted' }, 'intent', []],
  ['a signed-off spec', { intent: 'accepted', spec: 'signed off' }, 'spec', []],
  ['an accepted plan', { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, 'plan', []],
];
for (const [name, statuses, doc, events] of STATES) {
  test(`#263 no dead end: ${name} has an enabled primary action`, async () => {
    const app = await editorApp({ statuses });
    await open(app, doc, events);
    assert.equal(enabledPrimaries(app).length >= 1, true, `enabled primary buttons: ${enabledPrimaries(app).length}`);
  });
}

// ---- the label is translated ------------------------------------------------------------------
test('#263 in pt-BR the primary of a proposed intent is translated (not the English approve)', async () => {
  const app = await editorApp({ statuses: { intent: 'proposed' }, lang: 'pt-BR' });
  await open(app, 'intent');
  const list = primaries(app);
  assert.equal(list.length, 1, `primary buttons: ${list.length}`);
  assert.equal(list[0].label.length > 0, true);
  assert.notEqual(list[0].label, LABEL_TO_ACCEPT.intent); // #566: the English approve's new label
  assert.equal(list[0].label, 'Aprovar a intenção e escrever a spec'); // #566: the pt-BR approve's new label
});

// ---- the next document exists, the last stage, a failed accept -----------------------------------
test('#263 an accepted intent whose spec exists already offers no primary, not a second writer', async () => {
  const app = await editorApp({ statuses: { intent: 'accepted', spec: 'draft' } });
  await open(app, 'intent');
  assert.deepEqual(enabledPrimaries(app).map((p) => p.label), []); // #566: shown only, the steps on top lead on
});

test('#755 the original issue leaves the Roadmap pending on a signed Spec', async () => {
  const app = await editorApp({ statuses: { intent: 'accepted', spec: 'signed off' }, item: { issue: '#1' } });
  await open(app, 'spec');
  const steps = elementsWith(editorMarkup(app), 'data-testid="doc-step"');
  assert.match(steps.at(-1), /data-state="pending"/);
  assert.deepEqual(enabledPrimaries(app).map((p) => p.label), ['Write the plan']);
});

test('#755 the editor marks Roadmap done only for a confirmed placement', async () => {
  const delivery = [
    { build: { status: 'running' } }, { build: { status: 'waiting' } }, { build: { status: 'failed' } },
    { pr: { state: 'open', number: 10 } }, { pr: { state: 'merged' } }, { release: { version: '1.0' } },
  ];
  for (const extra of [{}, { roadmap: false }, { roadmap: true }, ...delivery.map((data) => ({ ...data, roadmap: true }))]) {
    const item = { issues: [{ number: 19 }], ...extra };
    const { roadmap } = item;
    const app = await editorApp({ statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, item });
    await open(app, 'spec');
    const step = elementsWith(editorMarkup(app), 'data-testid="doc-step"').at(-1);
    assert.equal(step.includes('data-state="roadmap-done"'), roadmap === true);
    assert.equal(step.includes('✓'), roadmap === true);
    assert.equal(step.includes('data-docs-step-open="roadmap"'), roadmap === true);
  }
});

test('#755 the original issue leaves both steps of an accepted Plan to create', async () => {
  const markdown = '# Plan\n\n## Order of work\n\n1. Export runs\n2. Test the export\n';
  const app = await editorApp({
    statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, item: { issue: '#1' },
    api: {
      // The mechanical preview must keep both steps when the plan links to the original issue.
      refinePlanIssues: undefined,
      planIssueProgress: undefined,
      readDoc: async () => ({ status: 'accepted', source: { file: 'plan.md', markdown } }),
    },
  });
  await open(app, 'plan');
  assert.doesNotMatch(editorMarkup(app), /data-testid="doc-last-stage"/);
  assert.equal(elementsWith(editorMarkup(app), 'data-testid="signoff-issue"').length, 2);
  assert.deepEqual(enabledPrimaries(app).map((p) => p.label), ['Create issues']);
  assert.equal(app.callsTo('createBacklogIssue').length, 0);
});

// #331 the duplicate trap: the sign-off filed the plan's issues (docs:list gives them, or the sign-off's done state)
test('#331 an accepted plan whose issues were filed at its sign-off offers no "Create the issues"', async () => {
  const app = await editorApp({ statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, item: { issues: [{ number: 19 }, { number: 20 }, { number: 21 }], roadmap: true } });
  await open(app, 'plan');
  assert.equal(primaries(app).length, 0, `primary buttons: ${primaries(app).map((p) => p.label).join(', ')}`);
  assert.equal(editorMarkup(app).includes('data-testid="doc-last-stage"'), true, 'no last-stage message');
});

test('#331 an accepted plan with the sign-off\'s done state (the list not read again yet) offers no "Create the issues"', async () => {
  const record = { projectId: 'p1', item: ITEM, runId: 'r1', result: { created: [{ number: 19, title: 'T: CSV builder', url: 'u' }], epic: { number: 22, title: 'T', url: 'e' }, stage: { id: 's2', number: 2 } } };
  const app = await editorApp({ statuses: { intent: 'accepted', spec: 'signed off', plan: 'accepted' }, api: { planSignoff: async () => record } });
  await open(app, 'plan');
  await app.settle(10);
  assert.equal(editorMarkup(app).includes('data-testid="signoff-done"'), true, 'the sign-off\'s done state is shown');
  assert.equal(primaries(app).length, 0, `primary buttons: ${primaries(app).map((p) => p.label).join(', ')}`);
});

// the list row carries the document's run (runId, runDoc) until the run ends; once it ends the service's
// docs:list no longer names it, and the primary must not stay on "the writer is working"
for (const [name, statuses, ev, label] of [
  ['an accepted intent whose run finished', { intent: 'accepted' }, 'workflow.finished', 'Write the spec'],
  ['a draft intent whose run was cancelled', { intent: 'draft' }, 'run.cancelled', LABEL_TO_ACCEPT.intent], // #566: the approve's new label
]) {
  test(`#263 ${name}: the primary is an enabled "${label}" once the list no longer carries the run`, async () => {
    const item = { runId: 'r1', runDoc: 'intent' };
    const app = await editorApp({ statuses, item });
    await open(app, 'intent');
    delete item.runId;
    delete item.runDoc;
    await app.run(`DocsActions.follow('r1', ${JSON.stringify([{ type: ev }])})`);
    await app.settle(20);
    assert.deepEqual(primaries(app).map((p) => `${p.label}${p.disabled ? ' (disabled)' : ''}`), [label]);
  });
}

// the list still names a run that ended meanwhile: opening the document from the list finds no active run
test('#263 a draft intent opened from the list with a run that already ended: the primary is an enabled approve', async () => {
  const item = { runId: 'r1', runDoc: 'intent' };
  const app = await editorApp({ statuses: { intent: 'draft' }, item, api: { listActiveRuns: async () => { delete item.runId; delete item.runDoc; return []; } } });
  await app.click('#docs-list', { dataset: { item: ITEM, docsOpen: 'intent', run: 'r1' } });
  await app.settle(20);
  assert.deepEqual(primaries(app).map((p) => `${p.label}${p.disabled ? ' (disabled)' : ''}`), [LABEL_TO_ACCEPT.intent]); // #566: the approve's new label
});

test('#263 a failed accept without a run shows the error and enables the primary again', async () => {
  const app = await editorApp({ statuses: { intent: 'proposed' }, api: { acceptDoc: async () => { throw new Error('repository is locked'); } } });
  await open(app, 'intent');
  await clickPrimary(app);
  assert.equal(String(app.el('#docs-editor-error').textContent || '').includes('repository is locked'), true, 'the error is not shown');
  assert.deepEqual(enabledPrimaries(app).map((p) => p.label), [LABEL_TO_ACCEPT.intent]); // #566: the approve's new label
});
