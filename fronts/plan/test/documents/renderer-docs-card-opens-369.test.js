// #369 the Documents card opens the document; the next step runs inside it. Acceptance tests written before the
// code: the real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api
// and a fake window.BacklogPO whose ask() records the request, in pt-BR unless a test says otherwise.
//
// The contract (read through the rendered page only):
// - a card's action area (`.docs-item-actions` inside `[data-testid="docs-item-card"]`) holds ONE button, its filled
//   (primary, class `primary`) one, whose visible label opens the document ("Abrir o plano", "Abrir a spec", "Abrir e
//   editar"…: it starts with "Abrir" in pt-BR); no card carries a step: no data-action="create-issues" (nor its label
//   "Criar épico e issues das fases"), no data-action="send-review" (nor "Enviar para revisão");
// - a click on that button (its own data-* attributes, delegated from #docs-list) opens the document in the editor
//   (readDoc of that document, #docs-editor's data-stage) and starts nothing: no BacklogPO.ask, no api.startRun;
// - an accepted plan with no issues opens with #331's plan sign-off in front: `[data-testid="signoff-preview"]` with
//   its issues (`signoff-issue`), its epic (`signoff-epic`) and its roadmap stage (`signoff-stage`), as at the plan's
//   approval gate (docs-signoff.js), without a write-doc run on it;
// - the card's line (`[data-testid="docs-item-detail"]`) says what comes next in words: "Próximo: …" (en "Next: …"),
//   for an accepted plan naming the issues and the roadmap ("Próximo: criar as issues e colocar no roadmap").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

// ---- fixtures ---------------------------------------------------------------------------------------
const PLANNED = '2026-12-01-offline-mode';
const SIGNED = '2026-12-01-export-csv';
const DRAFT = '2026-12-01-dark-mode';
const INTENDED = '2026-12-01-archive-runs';
const doc = (item, d, status) => ({ doc: d, file: `intents/${item}/${d}.md`, status, translation: null });
const ITEMS = [
  // plan-ready: intent accepted, spec signed off, plan accepted, no issue yet
  { item: PLANNED, stage: 'build', title: 'Offline mode', docs: [doc(PLANNED, 'intent', 'accepted'), doc(PLANNED, 'spec', 'signed off'), doc(PLANNED, 'plan', 'accepted')] },
  // spec-signed-off: no plan yet
  { item: SIGNED, stage: 'design', title: 'Export to CSV', docs: [doc(SIGNED, 'intent', 'accepted'), doc(SIGNED, 'spec', 'signed off')] },
  // draft-ready: the intent's draft waiting at its write-doc run's edit gate
  { item: DRAFT, title: 'Dark mode', docs: [doc(DRAFT, 'intent', 'draft')], runId: 'r2', runDoc: 'intent', runStatus: 'waiting', runStep: 'edit', gate: { step: 'edit' } },
  // intent-accepted: no spec yet
  { item: INTENDED, stage: 'intent', title: 'Archive old runs', docs: [doc(INTENDED, 'intent', 'accepted')] },
];
const PLAN_MD = '# Plan: Offline mode\n\n## Order of work\n\n1. Sync engine\n2. Conflict screen\n';
const STATUS = { intent: 'accepted', spec: 'signed off', plan: 'accepted' };
const readerOf = (planMd) => async (_p, item, d) => ({
  item, doc: d, status: item === DRAFT ? 'draft' : STATUS[d],
  source: { file: `intents/${item}/${d}.md`, markdown: d === 'plan' ? planMd : `# ${d}\n\n## Problem\n\nText.\n` },
  translation: null,
});
const readDoc = readerOf(PLAN_MD);

// the Documents screen of p1 in `lang`; window.BacklogPO.ask records into app.asks; `over` replaces api methods
async function documents(lang = 'pt-BR', over = {}) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      // This fixture exercises the mechanical sign-off path. The refined path has its own tests.
      refinePlanIssues: undefined,
      planIssueProgress: undefined,
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', developerMode: true }),
      listDocItems: async () => ITEMS.map((it) => ({ ...it })),
      listDocIntents: async () => [],
      readDoc,
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => [{ runId: 'r2', gates: [{ approval_id: 'a2', step_id: 'edit', edit: { agent: 'writer' } }] }],
      getBacklog: async () => ({ epics: [] }),
      getRoadmap: async () => ({ state: 'planned', stages: [] }),
      planSignoff: async () => null,
      startRun: async () => ({ runId: 'r9' }),
      ...over,
    },
  });
  await app.boot();
  app.sandbox.I18n.setLanguage(lang);
  app.asks = [];
  app.sandbox.BacklogPO = { ...(app.sandbox.BacklogPO || {}), ask: async (msg) => { app.asks.push(String(msg)); } };
  app.run("showView('docs')");
  await app.settle(20);
  return app;
}

// ---- reading the page -------------------------------------------------------------------------------
// each element whose opening tag carries `mark`, from its opening tag to its matching close
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (;;) {
    const at = html.indexOf(mark, from);
    if (at < 0) return out;
    const start = html.lastIndexOf('<', at);
    const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
    if (!tag) { from = at + mark.length; continue; }
    const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
    re.lastIndex = start;
    let depth = 0;
    let end = html.length;
    for (let m = re.exec(html); m; m = re.exec(html)) {
      if (m[1]) depth -= 1;
      else if (!m[0].endsWith('/>') && !/^<(input|img|br|hr)\b/i.test(m[0])) depth += 1;
      if (depth === 0) { end = m.index + m[0].length; break; }
    }
    out.push(html.slice(start, end));
    from = html.indexOf('>', at) + 1;
  }
}
const fragment = (html, mark) => elementsWith(html, mark)[0] || '';
function attrsOf(html) {
  const attrs = {};
  const open = html.slice(0, html.indexOf('>') + 1);
  for (const m of open.replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}

// a card as primitives: its action area's buttons ({ label, primary, attrs }), its data-action ids, its line, its text
function cardOf(app, item) {
  const html = elementsWith(String(app.el('#docs-list').innerHTML || ''), 'data-testid="docs-item-card"')
    .find((c) => attrsOf(c)['data-item'] === item) || '';
  const area = fragment(html, 'docs-item-actions');
  const list = elementsWith(area, '<button').map((b) => {
    const attrs = attrsOf(b);
    return { label: text(b).trim(), primary: String(attrs.class || '').split(/\s+/).includes('primary'), attrs };
  });
  return {
    found: html !== '',
    buttons: list,
    primary: list.find((b) => b.primary) || null,
    actions: elementsWith(html, 'data-action="').map((x) => attrsOf(x)['data-action']).filter(Boolean),
    detail: text(fragment(html, 'data-testid="docs-item-detail"')).trim(),
    text: text(html),
  };
}

// clicks a card's button through #docs-list with that button's own data-* attributes
async function press(app, button) {
  const dataset = {};
  for (const [k, v] of Object.entries(button?.attrs || {})) {
    if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  await app.click('#docs-list', { dataset });
  await app.settle(20);
}
const reads = (app) => app.callsTo('readDoc').map(([, item, d]) => `${item}/${d}`);
// every element's markup the page holds now (the editor's gate box, its head, the list)
const pageHtml = (app) => [...app.elements.values(), ...app.created].map((e) => String(e.innerHTML || '')).join('\n');

async function backToList(app) {
  await app.click('#back', { attrs: { 'data-docs-back': '' }, dataset: { docsBack: '' }, within: ['#docs-editor'] });
  await app.settle(20);
}

for (const [lang, badge] of [['en', 'Interview in progress'], ['pt-BR', 'Entrevista em andamento']]) {
  test('#757 the card reopens the pending interview before the first draft in ' + lang, async () => {
    const gate = { approval_id: 'a1', step_id: 'interview_answers' };
    const app = await documents(lang, {
      listDocItems: async () => [{ ...ITEMS.find((it) => it.item === DRAFT), runStep: gate.step_id, gate: { step: gate.step_id } }],
      listActiveRuns: async () => [{ runId: 'r2', gates: [gate] }],
      runEvents: async () => [{ type: 'step.finished', step_id: 'interview', output: { understanding: 'Use a dark theme', questions: [] } }],
    });
    await press(app, cardOf(app, DRAFT).primary);
    assert.match(app.el('#docs-interview-box').innerHTML, /docs-interview-confirm/);
    await backToList(app);
    const card = cardOf(app, DRAFT);
    assert.ok(card.text.includes(badge), card.text);
    assert.doesNotMatch(card.text, /Draft ready|Rascunho pronto/i);
    assert.equal(card.primary.attrs['data-action'], 'open-intent');
    await press(app, card.primary);
    assert.match(app.el('#docs-interview-box').innerHTML, /docs-interview-confirm/);
    assert.equal(app.callsTo('resolveApproval').length, 0);
    assert.equal(app.callsTo('startRun').length, 0);
  });
}

test('#758 Back restores the same title and scroll position even after refreshing the list', async () => {
  const app = await documents();
  const view = app.el('#view-docs');
  const list = app.el('#docs-list');
  const page = app.sandbox.document;
  const title = (selector) => {
    const button = app.el(selector);
    Object.assign(button.dataset, { item: SIGNED, docsOpen: 'spec', testid: 'docs-open-name' });
    button.closest = (sel) => sel === '#docs-list-area' ? list : sel === '[data-docs-open]' ? button : null;
    button.focus = () => { page.activeElement = button; };
    return button;
  };
  const original = title('#original');
  const refreshed = title('#refreshed');
  const initial = app.callsTo('listDocItems').length;
  list.querySelectorAll = () => [app.callsTo('listDocItems').length > initial ? refreshed : original];
  let reveals = 0;
  original.scrollIntoView = refreshed.scrollIntoView = () => { reveals++; };
  original.focus();
  view.scrollTop = 1375;
  await app.click('#original', { within: ['#docs-list'] });
  assert.equal(app.el('#docs-editor').dataset.stage, 'spec');
  view.scrollTop = 0;
  page.activeElement = null;
  await backToList(app);
  assert.equal(page.activeElement === refreshed, true);
  assert.equal(view.scrollTop, 1375);
  assert.equal(reveals, 1, 'only Back should reveal the card');
  view.scrollTop = 2120;
  app.run("DocsList.renderHome({ items: [], intents: [] }, null, '')");
  assert.equal(view.scrollTop, 2120);
  assert.equal(reveals, 1, 'a background refresh should not reveal the focused card again');
});

// ---- the plan-ready card ----------------------------------------------------------------------------
test('#369 an accepted plan\'s card has one filled button and it opens the plan ("Abrir…"), no create-issues', async () => {
  const app = await documents();
  const card = cardOf(app, PLANNED);
  assert.equal(card.found, true, 'no card for the accepted plan');
  assert.equal(card.actions.includes('create-issues'), false, `card actions: ${card.actions.join(', ')}`);
  assert.equal(card.text.includes('Criar épico e issues das fases'), false, `card text: ${card.text}`);
  assert.equal(card.buttons.length, 1, `buttons: ${card.buttons.map((b) => b.label).join(' | ')}`);
  assert.equal(card.primary?.label || '', card.buttons[0]?.label || '', 'the only button is not the filled one');
  assert.equal(card.primary?.label, 'Abrir');
  assert.equal(card.primary?.attrs.title, 'Abrir o plano');
  assert.equal(card.primary?.attrs['aria-label'], 'Abrir o plano · Offline mode');
});

test('#369 an accepted plan\'s card in English: its one button reads Open…, no Create epic and phase issues', async () => {
  const app = await documents('en');
  const card = cardOf(app, PLANNED);
  assert.equal(card.text.includes('Create epic and phase issues'), false, `card text: ${card.text}`);
  assert.equal(card.buttons.length, 1, `buttons: ${card.buttons.map((b) => b.label).join(' | ')}`);
  assert.equal(card.primary?.label, 'Open');
  assert.equal(card.primary?.attrs.title, 'Open the plan');
  assert.equal(card.primary?.attrs['aria-label'], 'Open the plan · Offline mode');
});

test('#369 the accepted plan\'s card opens the plan in the editor and starts nothing (no PO request, no run)', async () => {
  const app = await documents();
  await press(app, cardOf(app, PLANNED).primary);
  assert.deepEqual(app.asks, [], 'the card asked the Product Owner');
  assert.equal(app.callsTo('startRun').length, 0, 'the card started a run');
  assert.equal(reads(app).includes(`${PLANNED}/plan`), true, `readDoc calls: ${reads(app).join(', ')}`);
  assert.equal(String(app.el('#docs-editor').dataset.stage || ''), 'plan');
  assert.equal(app.el('#docs-editor-area').classList.contains('hidden'), false, 'the editor is hidden');
});

test('#369 the accepted plan opens with #331\'s plan sign-off in front: its issues and its epic, no roadmap stage', async () => {
  const app = await documents();
  await press(app, cardOf(app, PLANNED).primary);
  await app.settle(20);
  const signoff = fragment(pageHtml(app), 'data-testid="signoff-preview"');
  assert.notEqual(signoff, '', 'no plan sign-off (signoff-preview) in the editor');
  assert.equal((signoff.match(/data-testid="signoff-issue"/g) || []).length, 2, 'not one issue per step of the plan');
  assert.equal(text(signoff).includes('Sync engine'), true, `sign-off text: ${text(signoff)}`);
  assert.equal(signoff.includes('data-testid="signoff-epic"'), true, 'no epic in the sign-off');
  assert.equal(signoff.includes('data-testid="signoff-stage"'), false, 'a roadmap stage in the sign-off'); // #566: the roadmap stage choice left the sign-off (the Roadmap is its own step)
  assert.deepEqual(app.asks, [], 'opening the plan asked the Product Owner');
});

test('#369 the accepted plan\'s card says what comes next in words: "Próximo:" creating the issues and the roadmap', async () => {
  const app = await documents();
  const { detail } = cardOf(app, PLANNED);
  assert.equal(detail.includes('Próximo:'), true, `detail: ${detail}`);
  assert.match(detail, /issues/i, `detail: ${detail}`);
  assert.match(detail, /roadmap/i, `detail: ${detail}`);
});

test('#369 in English the accepted plan\'s line reads "Next:" with the issues and the roadmap', async () => {
  const app = await documents('en');
  const { detail } = cardOf(app, PLANNED);
  assert.equal(detail.includes('Next:'), true, `detail: ${detail}`);
  assert.match(detail, /issues/i, `detail: ${detail}`);
  assert.match(detail, /roadmap/i, `detail: ${detail}`);
});

// ---- the other cards that ran a step from the list --------------------------------------------------
test('#369 a draft at its edit gate: no Send for review on the card, its one button opens the draft', async () => {
  const app = await documents();
  const card = cardOf(app, DRAFT);
  assert.equal(card.found, true, 'no card for the draft');
  assert.equal(card.actions.includes('send-review'), false, `card actions: ${card.actions.join(', ')}`);
  assert.equal(card.text.includes('Enviar para revisão'), false, `card text: ${card.text}`);
  assert.equal(card.buttons.length, 1, `buttons: ${card.buttons.map((b) => b.label).join(' | ')}`);
  assert.match(card.primary?.label || '', /^Abrir\b/, `primary label: ${card.primary?.label}`);
  await press(app, card.primary);
  assert.equal(reads(app).includes(`${DRAFT}/intent`), true, `readDoc calls: ${reads(app).join(', ')}`);
  assert.equal(app.callsTo('resolveApproval').length, 0, 'the card answered the edit gate');
  assert.equal(app.callsTo('startRun').length, 0, 'the card started a run');
});

test('#369 a signed-off spec without a plan: no create-issues on the card, its one button opens the spec', async () => {
  const app = await documents();
  const card = cardOf(app, SIGNED);
  assert.equal(card.found, true, 'no card for the signed-off spec');
  assert.equal(card.actions.includes('create-issues'), false, `card actions: ${card.actions.join(', ')}`);
  assert.equal(card.buttons.length, 1, `buttons: ${card.buttons.map((b) => b.label).join(' | ')}`);
  assert.match(card.primary?.label || '', /^Abrir\b/, `primary label: ${card.primary?.label}`);
  await press(app, card.primary);
  assert.equal(reads(app).includes(`${SIGNED}/spec`), true, `readDoc calls: ${reads(app).join(', ')}`);
  assert.deepEqual(app.asks, [], 'the card asked the Product Owner');
  assert.equal(app.callsTo('startRun').length, 0, 'the card started a run');
});

// review of #369: the accepted intent's card ran "Write the spec" from the list
test('#369 an accepted intent: its one button opens the intent and starts no run, its line says "Próximo:"', async () => {
  const app = await documents();
  const card = cardOf(app, INTENDED);
  assert.equal(card.found, true, 'no card for the accepted intent');
  assert.equal(card.actions.includes('write-spec'), false, `card actions: ${card.actions.join(', ')}`);
  assert.equal(card.buttons.length, 1, `buttons: ${card.buttons.map((b) => b.label).join(' | ')}`);
  assert.match(card.primary?.label || '', /^Abrir\b/, `primary label: ${card.primary?.label}`);
  assert.equal(card.detail.startsWith('Próximo:'), true, `detail: ${card.detail}`);
  await press(app, card.primary);
  assert.equal(reads(app).includes(`${INTENDED}/intent`), true, `readDoc calls: ${reads(app).join(', ')}`);
  assert.equal(app.callsTo('startRun').length, 0, 'the card started a run');
  assert.deepEqual(app.asks, [], 'the card asked the Product Owner');
});

// review of #369: with no run to answer, the editor's "Create the issues" files what the sign-off shows: the language,
// the epic and the roadmap stage chosen in its preview reach the request (whatever channel carries it: an api call or
// the Product Owner's request), never a request that ignores them
const READS = /^(list|get|read|planSignoff|projectInputHints|on[A-Z])/;
test('#369 Create the issues on an accepted plan with no run uses the sign-off\'s language, epic and roadmap stage', async () => {
  const app = await documents('pt-BR', { listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo', manifest: { language: 'en' } }] });
  await press(app, cardOf(app, PLANNED).primary);
  await app.settle(20);
  const signoff = fragment(pageHtml(app), 'data-testid="signoff-preview"');
  assert.notEqual(signoff, '', 'no plan sign-off (signoff-preview) in the editor');
  assert.doesNotMatch(signoff, /data-docs-signoff-lang/);
  assert.equal(signoff.includes('data-docs-signoff-stage='), false, 'a roadmap stage choice in the sign-off'); // #566: no stage choice, the stage is 'none' by default
  const sent = await createIssues(app);
  assert.notEqual(sent, '', 'Create the issues sent nothing');
  // #746 "Create issues" calls backlog:create-issue once per issue: the English titles (the language chosen), the
  // new epic first (its `epic` label), and no `stage` (off the Roadmap: its own step after)
  const calls = sent.split('\n').filter((l) => l.startsWith('createBacklogIssue ')).map((l) => JSON.parse(l.slice('createBacklogIssue '.length)));
  assert.deepEqual(calls.map((c) => c[1]), ['Offline mode', 'Offline mode: Sync engine', 'Offline mode: Conflict screen'], `the calls: ${sent}`);
  assert.deepEqual(calls[0][3], ['epic'], `the epic's call: ${sent}`);
  assert.equal(calls.every((c) => c[5] == null), true, `a call asks for a roadmap stage: ${sent}`);
});

// clicks the editor's primary action (Create the issues) and returns what it sent: the non-read api calls and the
// Product Owner's requests, one per line ('' when nothing)
async function createIssues(app) {
  const next = fragment(pageHtml(app), 'data-testid="docs-next-step"');
  assert.notEqual(next, '', 'no primary action in the editor');
  const dataset = {};
  for (const [k, v] of Object.entries(attrsOf(next))) if (k.startsWith('data-') && k !== 'data-testid') dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  const before = app.apiCalls.length;
  const asked = app.asks.length;
  await app.click('#docs-editor', { dataset });
  await app.settle(20);
  return app.apiCalls.slice(before).filter(([name]) => !READS.test(name)).map(([name, args]) => `${name} ${JSON.stringify(args)}`).concat(app.asks.slice(asked)).join('\n');
}

// a running roadmap: stage 1 runs (one item running, one planned), stage 2 is the next open stage
const roadmapItem = (status, number) => ({ id: `i-${number}`, workflow: 'feature.yaml', number, issues: [{ number }], status, runId: status === 'planned' ? null : `run-${number}` });
const RUNNING = { state: 'running', stages: [
  { id: 's1', name: '', items: [roadmapItem('running', 1), roadmapItem('planned', 2)] },
  { id: 's2', name: '', items: [roadmapItem('planned', 3)] },
] };

test('#369 Create the issues with no run and a running Roadmap leaves them off the Roadmap (its own step after)', async () => {
  const app = await documents('pt-BR', { getRoadmap: async () => RUNNING });
  await press(app, cardOf(app, PLANNED).primary);
  await app.settle(20);
  const signoff = fragment(pageHtml(app), 'data-testid="signoff-preview"');
  assert.equal(signoff.includes('data-docs-signoff-stage="next"'), false, `a "next open stage" choice: ${text(signoff)}`); // #566: the roadmap stage choice left the sign-off
  const sent = await createIssues(app);
  // #746 one backlog:create-issue call per issue, none with a roadmap stage (its 6th argument)
  const calls = sent.split('\n').filter((l) => l.startsWith('createBacklogIssue ')).map((l) => JSON.parse(l.slice('createBacklogIssue '.length)));
  assert.equal(calls.length, 3, `the calls: ${sent}`);
  assert.equal(calls.every((c) => c[5] == null), true, `a call asks for a roadmap stage: ${sent}`);
  assert.match(sent, /Sync engine/, `the plan's issues are not created: ${sent}`);
});

// review of #369: a plan whose every step already names an issue files none; the Product Owner never gets a request
// to create an empty list of issues
test('#369 an accepted plan whose steps all name an issue: Create the issues never asks to create an empty list', async () => {
  const plan = '# Plan: Offline mode\n\n## Order of work\n\n1. Sync engine (#7)\n2. Conflict screen (#8)\n';
  const app = await documents('en', { readDoc: readerOf(plan) });
  await press(app, cardOf(app, PLANNED).primary);
  await app.settle(20);
  const next = fragment(pageHtml(app), 'data-testid="docs-next-step"');
  if (next === '') return; // no Create the issues at all: nothing to send
  const sent = await createIssues(app);
  const asksForIssues = /Create the issues of the accepted plan/.test(sent);
  const listed = (sent.match(/^\d+\. /gm) || []).length;
  assert.equal(asksForIssues && listed === 0, false, `the request asks to create issues but lists none: ${sent}`);
});

// review of #369: Create the issues clicked before the sign-off's preview loaded (backlog and roadmap still pending)
// still files the plan's issues, never the old request built from the spec
test('#369 Create the issues before the sign-off loaded never falls back to the spec\'s request', async () => {
  const pending = () => new Promise(() => {});
  const app = await documents('en', { getBacklog: pending, getRoadmap: pending });
  await press(app, cardOf(app, PLANNED).primary);
  await app.settle(20);
  const next = fragment(pageHtml(app), 'data-testid="docs-next-step"');
  if (next === '') return; // the editor waits for the sign-off: nothing to click
  const sent = await createIssues(app);
  assert.equal(/signed-off spec/.test(sent), false, `the request falls back to the spec: ${sent}`);
});
