const { readSections } = require('./reading-steps.js');
// #329 the reviewer's verdict and its notes in the Documents editor (Plan & Design › Documents,
// fronts/plan/views/docs/docs.js with docs-review.js, DocsReview): the review score as its own element coloured by
// quality (never amber) with a verdict in words; the open notes listed apart, pinned to the sections, each with
// Aplicar (sends it to the writer), Editar and Descartar; the section list counts each section's open notes; the
// next step bar's filled button is the next note action while notes are open, else the sign-off (the approval
// gate's accept); the old sign-off panel over the document is gone. Acceptance tests written before the code: the
// real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api.
//
// The contract (the developer renders exactly these; id == data-testid):
// - `[data-testid="docs-review-verdict"]`, shown when the review has a score: `data-quality` = good | acceptable |
//   weak (DocsReview.quality: >= 9, >= 7, else); its visible text holds the score ("9.7" or "9,7") and the verdict
//   in words (docs.verdict_good / _acceptable / _weak in the UI language); no class of it or inside it contains
//   'amber' or 'warn'. Absent before any review.
// - `[data-testid="docs-review-notes"]` lists the open notes apart, grouped under a heading per section; each
//   `[data-testid="docs-review-note"]` carries `data-docs-section="<section id | general>"` (DocsReview.group) and
//   holds `[data-testid="docs-note-apply"]`, `[data-testid="docs-note-edit"]`, `[data-testid="docs-note-discard"]`
//   (their click wired on `#docs-editor` or one of its boxes, from the data-* attributes they carry). A note without
//   anchor, or whose anchor matches no section, sits under a group whose text has docs.notes_general.
// - each section item (`[data-testid="docs-section-item"][data-docs-section=id]`, #325) holds
//   `[data-testid="docs-section-notes"]` whose text is the number of that section's open notes; none at 0.
// - Descartar removes the note (its count goes down / disappears). Aplicar at the approval gate: the note leaves
//   the open list (queued) and goes to the writer (today: the gate answered `revise`, resolveApproval; at the edit
//   gate a requestEdit about the note).
// - `#docs-next-step` (data-testid docs-next-step, the editor's only `primary` button), at the approval gate
//   (step_id 'approval', choices accept / revise / stop): its text is the document's accept label (#384 docs.go_to_plan
//   for a spec); with open notes it is off with docs.notes_open ("5 open notes") and `[data-testid="docs-apply-notes"]`
//   ("Apply 5 notes", a ghost, never `primary`) sits beside it; with none open (all discarded, or a review with
//   notes: []) it is on and no Apply is drawn. Disabled, it has a non-empty title.
// - no old sign-off panel (`[data-testid="doc-signoff"]`, DocsPanels.signoff) over the document: the accept label
//   is the text of exactly one button of the editor.
// - each group of the notes list is an element with `data-docs-notes-group="<section id | general>"` whose first
//   heading (h1-h6) is the section's title as the document writes it, or docs.notes_general (pt-BR "Geral").
// - at the edit gate (step_id 'edit', edit: { agent: 'writer' }) with N >= 2 open notes the ghost
//   `[data-testid="docs-apply-notes"]` reads docs.apply_notes ("Apply 2 notes"), `#docs-next-step` still the only
//   primary button (#384); its click (its data-* replayed on `#docs-editor`)
//   sends every open note to the writer (a requestEdit whose arguments hold the note's text) and the list empties.
//   Leaving the editor while those requests are on their way (another document opened, then this one again) loses
//   no note and duplicates none: once the request in flight answers, each note was either sent or is still listed,
//   exactly once.
// - #567 a note left as it is stays in the list (docs-answer-done) with its own Undo, which puts it back among the open
//   ones and in its section's count.
// - a failed revise at the approval gate (resolveApproval rejecting) when applying a note: the note stays open
//   (still listed, its section's count unchanged) and `#docs-editor-error`'s text holds the rejection's message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const I18N = path.join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'i18n');
const catalogs = { en: JSON.parse(fs.readFileSync(path.join(I18N, 'en.json'), 'utf8')), 'pt-BR': JSON.parse(fs.readFileSync(path.join(I18N, 'pt-BR.json'), 'utf8')) };
const tr = (key, lang = 'en') => catalogs[lang][key];

const ITEM = 'write-doc';
const SPEC_MD = [
  '# Write doc',
  '',
  '## Requirements',
  '',
  '**R1. Documents screen.** The list of the work items and their documents.',
  '',
  '**R2. The living document.** The document is edited by request, one commit each.',
  '',
  '## Design',
  '',
  'The editor draws the document in a sandboxed page.',
  '',
  '## Open questions',
  '',
  '**D1. Offline list?** Should the list work offline? **Recommended:** yes.',
  '',
].join('\n');

// requirements: 2 notes (r1, spec-r2), design: 1, general: 2 (no anchor, an anchor matching no section)
const NOTES = [
  { anchor: 'r1', severity: 'minor', quote: 'Documents screen', text: 'Name the offline case.' },
  { anchor: '#design', severity: 'major', text: 'Say how the page is sandboxed.' },
  { severity: 'minor', text: 'An old note without anchor.' },
  { anchor: 'spec-r2', severity: 'minor', text: 'Say who commits.' },
  { anchor: 'costs', severity: 'minor', text: 'A note on a section that is gone.' },
];
const review = (score, notes = NOTES) => ({ type: 'step.finished', step_id: 'review', output: { score, summary: 'ok', checks: [], notes: notes.map((n) => ({ ...n })) } });
const APPROVAL = {
  type: 'approval.requested', approval_id: 'a4', step_id: 'approval', message: 'The reviewer scored the spec.',
  choices: [{ id: 'accept', label: 'Sign off spec' }, { id: 'revise', label: 'Back to the edit' }, { id: 'stop', label: 'Stop without accepting' }],
};
const ACCEPT_KEY = 'docs.approve_spec_write_plan'; // #566: the spec's approve, one verb saying both things it does
// #566: the main button while major notes / unanswered recommended decisions remain
const applyRecommended = (count) => `Apply the ${count} recommended`;
// the writer's edit gate (as renderer-docs-sections-325.test.js)
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
// two open notes: requirements (r1) and design
const TWO = NOTES.slice(0, 2);
const WRITER_OUT = { output: { source_text: 'x', translation_text: 'x', reply: 'Done.' } };

async function editorApp({ lang = 'en', api = {} } = {}) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{ item: ITEM, stage: 'design', docs: [
        { doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'accepted', translation: 'intent.pt-BR.md' },
        { doc: 'spec', file: `docs/work/${ITEM}/spec.md`, status: 'draft', translation: null },
      ] }],
      readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: `docs/work/${ITEM}/spec.md`, markdown: SPEC_MD }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      requestEdit: async () => ({ output: { source_text: 'x', translation_text: 'x', reply: 'Done.' } }),
      applyDocRequest: async () => ({}),
      resolveApproval: async () => ({}),
      acceptDoc: async () => ({}),
      ...api,
    },
  });
  app.sandbox.DocsPrimary.MANUAL_REVIEW = true; // Exercise the dormant review controls.
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  return app;
}

async function openSpec(app, events = []) {
  await app.run(`DocsActions.openDoc('${ITEM}', 'spec')`);
  await app.settle(10);
  if (events.length) {
    await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
    await app.settle(10);
  }
}

// ---- reading the page (as renderer-docs-sections-325.test.js) -------------------------------------------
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
    const at = html.indexOf(mark, from);
    if (at < 0) return out;
    const el = elementAt(html, html.lastIndexOf('<', at));
    if (el) out.push(el);
    from = at + mark.length;
  }
}
const fragment = (html, mark) => elementsWith(html, mark)[0] || '';
const openTag = (html) => html.slice(0, html.indexOf('>') + 1);
function attrsOf(html) {
  const attrs = {};
  for (const m of openTag(html).replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
const staticMarkup = (app) => String(app.defs.get('docs')?.markup || '');
const NOT_EDITOR = /^#docs-(new|list|intents|filters|views|sort|lead|chat)/;
const editorElements = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k)).map(([, e]) => e);
const editorHtml = (app) => [fragment(staticMarkup(app), 'id="docs-editor-area"'), ...editorElements(app).map((e) => String(e.innerHTML || ''))].join('\n');
const byTestid = (app, id) => elementsWith(editorHtml(app), `data-testid="${id}"`);

function controls(app) {
  const html = editorHtml(app);
  const out = [];
  for (const m of html.matchAll(/<(button|input|select|textarea|a)\b[^>]*>/gi)) {
    out.push({ tag: m[1].toLowerCase(), attrs: attrsOf(m[0]), text: text(elementAt(html, m.index) || m[0]) });
  }
  return out;
}
const primaryButtons = (app) => controls(app).filter((c) => c.tag === 'button' && String(c.attrs.class || '').split(/\s+/).includes('primary'))
  .map((c) => c.attrs['data-testid'] || c.text);
const nextStep = (app) => {
  const live = app.el('#docs-next-step');
  const html = fragment(fragment(editorHtml(app), 'data-testid="docs-next-step-bar"'), 'data-testid="docs-next-step"');
  const drawn = attrsOf(html);
  return {
    text: text(html),
    disabled: live.disabled === true || 'disabled' in drawn,
    title: String(live.title || live.getAttribute('title') || drawn.title || '').trim(),
  };
};

const verdict = (app) => {
  const html = byTestid(app, 'docs-review-verdict')[0];
  if (!html) return null;
  const classes = [...html.matchAll(/class="([^"]*)"/g)].map((m) => m[1]).join(' ');
  return { quality: attrsOf(html)['data-quality'] ?? null, text: text(html), classes };
};
// the open notes: { section, text, buttons: the testids of the buttons inside }
const notes = (app) => byTestid(app, 'docs-review-note').map((html) => ({
  section: attrsOf(html)['data-docs-section'] ?? null,
  text: text(html),
  buttons: [...html.matchAll(/<button\b[^>]*>/g)].map((m) => attrsOf(m[0])['data-testid']).filter(Boolean),
}));
// the open notes' count each section item shows: { [section id]: 'n' }
function sectionCounts(app) {
  const out = {};
  for (const html of byTestid(app, 'docs-section-item')) {
    const badge = fragment(html, 'data-testid="docs-section-notes"');
    if (badge) out[attrsOf(html)['data-docs-section']] = text(badge);
  }
  return out;
}

// ---- driving the page -----------------------------------------------------------------------------------
let clicks = 0;
const camel = (name) => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
// a click on the drawn button `testid` of the note whose text holds `noteText` (first note when null): the
// button's own data-* attributes replayed on a fake target, the click bubbling through the editor
async function clickNote(app, testid, noteText = null) {
  const html = byTestid(app, 'docs-review-note').find((h) => noteText === null || text(h).includes(noteText));
  const button = html && fragment(html, `data-testid="${testid}"`);
  if (!button) return false;
  const attrs = Object.fromEntries(Object.entries(attrsOf(button)).filter(([k]) => k.startsWith('data-')));
  const dataset = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [camel(k), v]));
  clicks += 1;
  await app.click(`#t-note-${clicks}`, { dataset, attrs, within: ['#docs-notes', '#docs-section-list', '#docs-editor'] });
  await app.settle(10);
  return true;
}

// a click on the drawn next step button (its data-* replayed on a fake target, bubbling through the editor); the
// click's promise (it resolves once the handler is done), null when no next step is drawn
function clickNextStep(app, testid = 'docs-next-step') {
  const button = fragment(fragment(editorHtml(app), 'data-testid="docs-next-step-bar"'), `data-testid="${testid}"`);
  if (!button) return null;
  const attrs = Object.fromEntries(Object.entries(attrsOf(button)).filter(([k]) => k.startsWith('data-')));
  const dataset = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [camel(k), v]));
  clicks += 1;
  return app.click(`#t-step-${clicks}`, { dataset, attrs, within: ['#docs-gate', '#docs-editor'] });
}

// the toast's action button: its label ('' when none) and its click (as renderer-toast-action-281.test.js)
const toastAction = (app) => {
  const html = String(app.el('#toast').innerHTML || '');
  return text(fragment(html, 'data-toast-action'));
};
const clickToastAction = (app) => app.click('[data-toast-action]', { dataset: { toastAction: '' }, within: ['#toast'] });

// the first heading's text of the notes group (data-docs-notes-group) holding the note whose text has `noteText`
const groupHeadingOf = (app, noteText) => {
  const all = elementsWith(byTestid(app, 'docs-review-notes')[0] || '', 'data-docs-notes-group=');
  const g = all.find((html) => text(html).includes(noteText));
  return g ? text(/<h[1-6]\b[\s\S]*?<\/h[1-6]>/.exec(g)?.[0] ?? '') : null;
};
// the requestEdit calls whose arguments hold `t`
const sentWith = (app, t) => app.callsTo('requestEdit').filter((args) => args.some((a) => String(a).includes(t))).length;

// ---- the verdict ----------------------------------------------------------------------------------------
test('#329 the review score is its own element: good quality, the score and the verdict in words, never amber; none before a review', async () => {
  const app = await editorApp();
  await openSpec(app);
  assert.equal(verdict(app), null, 'a verdict before any review');
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([review(9.7)])})`);
  await app.settle(10);
  const v = verdict(app);
  assert.notEqual(v, null, 'no docs-review-verdict after the review');
  assert.equal(v.quality, 'good');
  assert.match(v.text, /9[.,]7/);
  assert.equal(v.text.includes(tr('docs.verdict_good')), true, `the verdict words are missing: "${v.text}"`);
  assert.equal(/amber|warn/i.test(v.classes), false, `amber / warning class: "${v.classes}"`);
});

test('#329 the verdict follows the score (8 acceptable, 5 weak), in the UI language (pt-BR)', async () => {
  for (const [score, quality, key] of [[8, 'acceptable', 'docs.verdict_acceptable'], [5, 'weak', 'docs.verdict_weak']]) {
    const app = await editorApp({ lang: 'pt-BR' });
    await openSpec(app, [review(score)]);
    const v = verdict(app) || { quality: null, text: '', classes: '' };
    assert.equal(v.quality, quality, `score ${score}`);
    assert.equal(v.text.includes(tr(key, 'pt-BR')), true, `score ${score}: "${v.text}"`);
    assert.equal(/amber|warn/i.test(v.classes), false, `score ${score}: amber / warning class "${v.classes}"`);
  }
});

// ---- the notes ------------------------------------------------------------------------------------------
test('#329 the open notes are listed apart, each pinned to its section (or general) with Apply, Edit and Discard', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8)]);
  assert.equal(byTestid(app, 'docs-review-notes').length > 0, true, 'no docs-review-notes list');
  const list = notes(app);
  const sectionOf = (t) => list.find((n) => n.text.includes(t))?.section ?? null;
  assert.deepEqual(NOTES.map((n) => sectionOf(n.text)), ['requirements', 'design', 'general', 'requirements', 'general']);
  for (const n of list) {
    for (const id of ['docs-note-apply', 'docs-note-edit', 'docs-note-discard']) assert.equal(n.buttons.includes(id), true, `"${n.text}" has no ${id}`);
  }
});

test('#329 the notes without a section (no anchor, an anchor matching none) sit under the General group', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8)]);
  const box = text(byTestid(app, 'docs-review-notes')[0] || '');
  assert.equal(box.includes(tr('docs.notes_general')), true, `no "${tr('docs.notes_general')}" group: "${box}"`);
  const general = fragment(byTestid(app, 'docs-review-notes')[0] || '', tr('docs.notes_general'));
  assert.notEqual(general, '', 'the General heading is not in the list');
  assert.deepEqual(notes(app).filter((n) => n.section === 'general').map((n) => n.text.includes('old note') || n.text.includes('section that is gone')), [true, true]);
});

test('#329 each section item counts its open notes; a section without notes has no count', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8)]);
  assert.deepEqual(sectionCounts(app), { requirements: '2', design: '1' });
});

test('#329 Discard removes the note: its section\'s count goes away and the note leaves the list', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8), APPROVAL]);
  assert.equal(await clickNote(app, 'docs-note-discard', 'sandboxed'), true, 'no Discard on the design note');
  assert.deepEqual(sectionCounts(app), { requirements: '2' });
  assert.deepEqual(notes(app).map((n) => n.text.includes('sandboxed')), [false, false, false, false]);
});

test('#329 Apply at the approval gate sends the note to the writer and it leaves the open notes', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8), APPROVAL]);
  assert.equal(await clickNote(app, 'docs-note-apply', 'Name the offline case.'), true, 'no Apply on the r1 note');
  const revised = app.callsTo('resolveApproval').some((args) => args[0] === 'a4' && args[1] === 'revise');
  const asked = app.callsTo('requestEdit').some((args) => args.some((a) => String(a).includes('Name the offline case.')));
  assert.equal(revised || asked, true, 'the note was not sent to the writer (no revise answer, no request)');
  assert.equal(sectionCounts(app).requirements, '1', 'the applied note still counts as open');
});

// the bar's "Apply N notes" (#384: a ghost beside the next step, never the filled button)
const applyNotes = (app) => {
  const html = fragment(fragment(editorHtml(app), 'data-testid="docs-next-step-bar"'), 'data-testid="docs-apply-notes"');
  const attrs = attrsOf(html);
  return { text: text(html), disabled: 'disabled' in attrs, ghost: /\bghost\b/.test(attrs.class || ''), primary: /\bprimary\b/.test(attrs.class || '') };
};

// ---- the next step --------------------------------------------------------------------------------------
// #384 the bar keeps the document's next step: with open notes the sign-off waits, off with "N open notes", and
// "Apply N notes" is a ghost beside it (the editor's one filled button stays the next step)
test('#329 at the approval gate with open notes the main button is "Apply the 2 recommended" (the major note and D1), no ghost', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8), APPROVAL]);
  const step = nextStep(app);
  assert.deepEqual([step.text, step.disabled, step.title], [applyRecommended(2), false, '']); // #566: apply the recommended, on (no disabled "5 open notes")
  assert.deepEqual(applyNotes(app), { text: '', disabled: false, ghost: false, primary: false }); // #566: no "Apply N notes" ghost
  assert.deepEqual(primaryButtons(app), ['docs-next-step']);
});

test('#329 at the approval gate with no open note the main button only applies the open decision (a review without notes, every note discarded)', async () => {
  const app = await editorApp();
  await openSpec(app, [review(9.5, []), APPROVAL]);
  // #566: the unanswered D1 (with a recommended option) holds the approve at any gate: "Apply the 1 recommended"
  assert.deepEqual([nextStep(app).text, nextStep(app).disabled, applyNotes(app).text], [applyRecommended(1), false, ''], 'a review without notes');
  const other = await editorApp();
  await openSpec(other, [review(8), APPROVAL]);
  assert.equal(notes(other).length, NOTES.length, 'the open notes are not listed before Discard');
  for (let i = 0; i < NOTES.length && notes(other).length; i++) await clickNote(other, 'docs-note-discard');
  assert.deepEqual([notes(other).length, nextStep(other).text], [0, applyRecommended(1)], 'every note discarded'); // #566: only D1 left
});

test('#329 the sign-off off while its answer is on its way has a title saying why', async () => {
  let release = () => {};
  const app = await editorApp({ api: { readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: 'spec.md', markdown: '## Design\nReady.' } }), acceptDoc: () => new Promise((resolve) => { release = resolve; }) } });
  await openSpec(app, [review(9.5, []), APPROVAL]);
  app.run('confirmDialog = async () => true');
  await readSections(app);
  const clicked = app.click('#docs-editor', { dataset: { docsRead: 'approve' } });
  await app.settle(10);
  const step = nextStep(app);
  release({});
  await clicked;
  assert.equal(step.disabled, true, 'the sign-off is still on while its answer is on its way');
  assert.notEqual(step.title, '', 'the disabled sign-off has no title');
});

test('#329 no old sign-off panel over the document: the main step is the text of exactly one button', async () => {
  const app = await editorApp();
  await openSpec(app, [review(9.5, []), APPROVAL]);
  assert.equal(byTestid(app, 'doc-signoff').length, 0, 'the old sign-off panel is still drawn');
  // #566: D1 unanswered, the one main button is "Apply the 1 recommended" and no button carries the approve yet
  const steps = controls(app).filter((c) => c.tag === 'button' && c.text === applyRecommended(1)).map((c) => c.attrs['data-testid'] || '');
  assert.deepEqual(steps, ['docs-next-step']);
  assert.equal(controls(app).filter((c) => c.tag === 'button' && c.text === tr(ACCEPT_KEY)).length, 0); // #566: the approve waits for D1
});

// ---- the group titles in pt-BR ----------------------------------------------------------------------------
test('#329 in pt-BR a note without section sits under the group "Geral"', async () => {
  const app = await editorApp({ lang: 'pt-BR' });
  await openSpec(app, [review(8)]);
  const heading = groupHeadingOf(app, 'An old note without anchor.') ?? '';
  assert.equal(heading.includes('Geral'), true, `the group heading: "${heading}"`);
});

test('#329 in pt-BR a pinned note\'s group is titled with its section\'s title', async () => {
  const app = await editorApp({ lang: 'pt-BR' });
  await openSpec(app, [review(8)]);
  assert.equal(groupHeadingOf(app, 'Say how the page is sandboxed.'), 'Design');
});

// ---- Undo of a discard ------------------------------------------------------------------------------------
test('#329 Undo of a discard puts the note back in the open list and in its section\'s count', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8), APPROVAL]);
  assert.equal(await clickNote(app, 'docs-note-discard', 'sandboxed'), true, 'no Discard on the design note');
  const undo = attrsOf(byTestid(app, 'docs-answer-undo')[0] || '')['data-docs-answer-undo'];
  await app.click('#t-note-undo', { dataset: { docsAnswerUndo: undo }, attrs: { 'data-docs-answer-undo': undo }, within: ['#docs-notes', '#docs-editor'] });
  await app.settle(10);
  assert.deepEqual(sectionCounts(app), { requirements: '2', design: '1' });
  assert.equal(notes(app).filter((n) => n.text.includes('sandboxed')).length, 1);
});

// ---- a failed revise at the approval gate -----------------------------------------------------------------
const failingRevise = () => ({ api: { resolveApproval: async () => { throw new Error('The run is gone.'); } } });

test('#329 Apply at the approval gate whose revise fails keeps the note open (listed, its count unchanged)', async () => {
  const app = await editorApp(failingRevise());
  await openSpec(app, [review(8), APPROVAL]);
  assert.equal(await clickNote(app, 'docs-note-apply', 'Name the offline case.'), true, 'no Apply on the r1 note');
  assert.equal(notes(app).filter((n) => n.text.includes('Name the offline case.')).length, 1, 'the note left the open list');
  assert.equal(sectionCounts(app).requirements, '2');
});

test('#329 Apply at the approval gate whose revise fails shows the error in the editor', async () => {
  const app = await editorApp(failingRevise());
  await openSpec(app, [review(8), APPROVAL]);
  await clickNote(app, 'docs-note-apply', 'Name the offline case.');
  const shown = String(app.el('#docs-editor-error').textContent || '');
  assert.equal(shown.includes('The run is gone.'), true, `the editor error: "${shown}"`);
});

// ---- Apply N notes at the edit gate -----------------------------------------------------------------------
// #384 the spec's open decision D1 holds the sign-off first (the decisions' reason before the notes'); "Apply 2 notes"
// is the ghost beside it
// #566: both notes major, so "Apply the N recommended" sends them all (a minor note is never applied by it)
const TWO_MAJOR = TWO.map((n) => ({ ...n, severity: 'major' }));

test('#329 at the edit gate with two open notes the main button is "Apply the 2 recommended", the only primary, no ghost', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8, TWO), EDIT_GATE]);
  const step = nextStep(app);
  // #566: the major note and D1 give "Apply the 2 recommended", on (no disabled "1 decision has no answer yet")
  assert.deepEqual([step.text, step.disabled, step.title, primaryButtons(app)], [applyRecommended(2), false, '', ['docs-next-step']]);
  assert.deepEqual(applyNotes(app), { text: '', disabled: false, ghost: false, primary: false }); // #566: no "Apply N notes" ghost
});

test('#329 Apply the recommended at the edit gate sends every major open note to the writer and the open list empties', async () => {
  const app = await editorApp();
  await openSpec(app, [review(8, TWO_MAJOR), EDIT_GATE]); // #566: major notes are the recommended ones
  const clicked = clickNextStep(app); // #566: the main button "Apply the N recommended"
  assert.notEqual(clicked, null, 'no Apply the recommended drawn');
  await clicked;
  await app.settle(20);
  assert.deepEqual(TWO.map((n) => sentWith(app, n.text)), [1, 1], 'a note was not sent (or sent twice)');
  assert.equal(notes(app).length, 0);
});

test('#329 leaving the editor while Apply the recommended is on its way loses no note and duplicates none', async () => {
  let release = () => {};
  let calls = 0;
  const requestEdit = async () => {
    calls += 1;
    if (calls === 1) return new Promise((resolve) => { release = () => resolve(WRITER_OUT); });
    return WRITER_OUT;
  };
  const app = await editorApp({ api: { requestEdit } });
  await openSpec(app, [review(8, TWO_MAJOR), EDIT_GATE]); // #566: major notes are the recommended ones
  const clicked = clickNextStep(app); // #566: the main button "Apply the N recommended"
  assert.notEqual(clicked, null, 'no Apply the recommended drawn');
  await app.settle(10);
  await app.run(`DocsActions.openDoc('${ITEM}', 'intent')`); // another document
  await app.settle(10);
  await openSpec(app); // back to the spec
  release();
  await clicked;
  await app.settle(20);
  const listed = (t) => notes(app).filter((n) => n.text.includes(t)).length;
  // each note sent or still listed, exactly once
  assert.deepEqual(TWO.map((n) => sentWith(app, n.text) + listed(n.text)), [1, 1]);
});
