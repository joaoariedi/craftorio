// #857 the interview's option text is selectable and copyable (Documents screen, the interview before an intent's
// first draft): each option's label is not inside a <button> (the question card's options, its "Other" row and
// pendingHtml's options), docs.css gives the label `user-select: text` and `cursor: text`, a click that ends a text
// selection over a label does not choose that option while a plain click still does, each option keeps a focusable
// control (button or radio) named by its label, the "Recommended" badge stays, and an "Other" answer combining two
// options' text is sent as the owner's own answer. In English and pt-BR (packages/shared/i18n). Seam: the page part
// of views/docs/docs-interview.js (controller, pendingHtml) in a vm sandbox over packages/ui-kit/test/mini-dom.js,
// window/document getSelection() faked per test (a collapsed selection, or a range over one option's label).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createDom } = require('../../../../packages/ui-kit/test/mini-dom.js');

const VIEWS = path.join(__dirname, '..', '..', 'views', 'docs');
const FILE = path.join(VIEWS, 'docs-interview.js');
const CSS = fs.readFileSync(path.join(VIEWS, 'docs.css'), 'utf8');
const LANGS = ['en', 'pt-BR'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const LABEL_A = 'Keep the list offline';
const LABEL_B = 'Sync each time it opens';
const QUESTIONS = [{ id: 'sync', q: 'How should the list sync?', options: [{ id: 'a', label: LABEL_A, recommended: true }, { id: 'b', label: LABEL_B }] }];
const OPTION = '[data-docs-interview-option]';
const OTHER = '[data-docs-interview="other"]';

test.afterEach(() => require('@craftorio/shared/i18n').setLanguage('en'));

// ---- the harness -------------------------------------------------------------------------------------------------

const COLLAPSED = () => ({
  isCollapsed: true, type: 'Caret', rangeCount: 0, anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0,
  toString: () => '', getRangeAt: () => { throw new Error('no range'); }, containsNode: () => false, removeAllRanges() {}, addRange() {}, empty() {},
});

// a range selected over part of one text node (a drag over an option's label)
function rangeOver(textNode) {
  const text = textNode.data.trim().slice(0, Math.max(1, Math.floor(textNode.data.trim().length / 2)));
  const start = textNode.data.indexOf(text);
  const touches = (n) => !!n && (n === textNode || (typeof n.contains === 'function' && n.contains(textNode)));
  const range = {
    startContainer: textNode, endContainer: textNode, commonAncestorContainer: textNode,
    startOffset: start, endOffset: start + text.length, collapsed: false,
    toString: () => text, intersectsNode: touches, cloneContents: () => null,
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 10, bottom: 10, width: 10, height: 10 }), getClientRects: () => [],
  };
  return {
    isCollapsed: false, type: 'Range', rangeCount: 1,
    anchorNode: textNode, anchorOffset: start, focusNode: textNode, focusOffset: start + text.length,
    toString: () => text, getRangeAt: () => range, containsNode: (n) => touches(n),
    removeAllRanges() {}, addRange() {}, empty() {},
  };
}

function load(lang) {
  const i18n = require('@craftorio/shared/i18n');
  i18n.setLanguage(lang);
  const calls = [];
  const sandbox = {
    structuredClone, console, localStorage: undefined, esc,
    t: (...a) => i18n.t(...a),
    I18n: i18n,
    api: {
      runEvents: async () => [],
      resolveApproval: async (approvalId, choice, text, runId) => { calls.push({ approvalId, choice, text: String(text), runId }); return {}; },
    },
    DocsRun: { RUN_ENDED: ['run.finished', 'run.failed', 'run.cancelled'] },
    DocsPanels: { nextStepBar: (_a, text, _n, btn) => `<div class="docs-next-step-bar"><span>${esc(text)}</span>${btn || ''}</div>` },
    reportNotifyContext: () => {},
  };
  sandbox.window = sandbox;
  const dom = createDom({ window: sandbox });
  sandbox.document = dom.document;
  for (const [k, v] of Object.entries(dom.classes)) sandbox[k] = v;
  let selection = COLLAPSED();
  sandbox.getSelection = () => selection;
  dom.document.getSelection = () => selection;
  dom.document.body.innerHTML = '<div id="docs-editor-body"><div id="docs-interview-box" hidden></div></div>';
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sandbox, { filename: 'docs-interview.js' });
  return { m: sandbox.DocsInterview, dom, calls, t: sandbox.t, select: (s) => { selection = s; } };
}

// the controller driven as docs.js drives it, on the question card (its understanding confirmed)
function questionCard(lang, questions = QUESTIONS) {
  const h = load(lang);
  const docs = { open: null, projectId: 'p1' };
  const c = h.m.controller({ docs, renderGate() {}, error() {}, reload: async () => {} });
  const o = { runId: 'r1', item: 'i1', doc: 'intent', data: { source: { markdown: '# x\n' } }, events: [], messages: [], problems: [], gate: null };
  docs.open = o;
  c.event(o, { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions } });
  c.event(o, { type: 'approval.requested', step_id: 'interview_answers', approval_id: 'a1' });
  const box = () => h.dom.document.querySelector('#docs-interview-box');
  const confirm = box().querySelector('[data-docs-interview="confirm"]');
  assert.equal(confirm === null, false,'harness: the understanding card shows its confirm button');
  confirm.click();
  // the bar's next step as docs.js shows it: its html in an element, its button clicked through controller.click
  const bar = () => { const el = h.dom.document.createElement('div'); el.innerHTML = c.bar(o, ''); return el; };
  const next = () => { const el = bar(); return c.click((sel) => el.querySelector(sel)); };
  return { ...h, c, o, box, bar, next };
}

// every text node under `root` whose text is `label`
function textNodes(root, label) {
  const out = [];
  const walk = (n) => { for (const k of n.childNodes) { if (k.nodeType === 3 && k.data.trim() === label) out.push(k); else if (k.nodeType === 1) walk(k); } };
  walk(root);
  return out;
}
const labelNode = (root, label) => textNodes(root, label)[0] || null;

// the option's row: the smallest ancestor of its label's text that is or holds the option's control
function rowOf(node, sel) {
  let cur = node?.parentNode || null;
  while (cur && cur.nodeType === 1) { if (cur.matches(sel) || cur.querySelector(sel)) return cur; cur = cur.parentNode; }
  return null;
}
const inButton = (node) => { let cur = node?.parentNode || null; while (cur && cur.nodeType === 1) { if (cur.localName === 'button') return true; cur = cur.parentNode; } return false; };
const chosen = (row) => !!row && (row.matches('[aria-pressed="true"]') || row.querySelector('[aria-pressed="true"]') !== null
  || row.matches('input:checked') || row.querySelector('input:checked') !== null);
const controlOf = (row) => (row.matches('button, input[type="radio"]') ? row : row.querySelector('button, input[type="radio"]'));

// a click as a browser makes it: on the element, then (not prevented) a label's activation of its control
function browserClick(dom, el) {
  const ev = new dom.classes.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  el.dispatchEvent(ev);
  if (ev.defaultPrevented) return;
  const label = el.closest('label');
  if (!label) return;
  const forId = label.getAttribute('for');
  const control = forId ? dom.document.getElementById(forId) : label.querySelector('input, button, select, textarea');
  if (control && control !== el && !control.contains(el)) control.click();
}

function accessibleName(dom, control) {
  const aria = control.getAttribute('aria-label');
  if (aria) return aria;
  const by = control.getAttribute('aria-labelledby');
  if (by) return by.split(/\s+/).map((id) => dom.document.getElementById(id)?.textContent || '').join(' ');
  if (control.localName === 'input') {
    const wrap = control.closest('label');
    if (wrap) return wrap.textContent;
    const forLabel = control.id ? dom.document.querySelector(`label[for="${control.id}"]`) : null;
    return forLabel ? forLabel.textContent : '';
  }
  return control.textContent;
}

// the docs.css rules whose selector names `.cls` and whose body has both declarations
function selectableRule(cls) {
  const css = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const named = new RegExp(`\\.${cls.replace(/[-]/g, '\\-')}(?![\\w-])`);
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (named.test(m[1]) && /user-select\s*:\s*text\b/.test(m[2]) && /cursor\s*:\s*text\b/.test(m[2])) return true;
  }
  return false;
}
// the element holding the label text, or one of its ancestors up to its row, has such a class
function styledSelectable(node, row) {
  let cur = node?.parentNode || null;
  while (cur && cur.nodeType === 1) {
    if ([...cur.classList].some(selectableRule)) return true;
    if (cur === row) break;
    cur = cur.parentNode;
  }
  return false;
}

function pendingBox(lang) {
  const h = load(lang);
  const q = { id: 'd1', question: 'Should the list work offline?', options: [{ label: LABEL_A, recommended: true }, { label: LABEL_B }] };
  const el = h.dom.document.createElement('div');
  h.dom.document.body.appendChild(el);
  el.innerHTML = h.m.pendingHtml(q, { pick: null, text: '' }, 0, 3);
  return { ...h, el };
}

// ---- the tests ---------------------------------------------------------------------------------------------------

for (const lang of LANGS) {
  test(`#857 [${lang}] the question card's option labels and its "Other" label are not inside a <button>`, () => {
    const { box, t } = questionCard(lang);
    const labels = [LABEL_A, LABEL_B, t('docs.interview_other')];
    const found = labels.map((l) => labelNode(box(), l) !== null);
    assert.deepEqual(found, [true, true, true], 'harness: every label is rendered as text');
    const inside = labels.filter((l) => inButton(labelNode(box(), l)));
    assert.deepEqual(inside, [], 'these option labels sit inside a <button>, so their text cannot be selected');
  });

  test(`#857 [${lang}] pendingHtml's option labels and its "Other" label are not inside a <button>`, () => {
    const { el, t } = pendingBox(lang);
    const labels = [LABEL_A, LABEL_B, t('docs.interview_other')];
    assert.deepEqual(labels.map((l) => labelNode(el, l) !== null), [true, true, true], 'harness: every label is rendered as text');
    const inside = labels.filter((l) => inButton(labelNode(el, l)));
    assert.deepEqual(inside, [], 'these pending-question option labels sit inside a <button>, so their text cannot be selected');
  });

  // the pending questions' clicks go through docs.js's editor click, which asks DocsInterview.selecting(e) first
  test(`#857 [${lang}] on a pending question, selecting(e) holds back only a click that ends a selection over the row's label`, () => {
    const h = pendingBox(lang);
    const text = labelNode(h.el, LABEL_B);
    const row = rowOf(text, '[data-docs-pick]');
    const control = row ? controlOf(row) : null;
    assert.equal(control === null, false, 'harness: the pending option row has a button or radio control');
    const verdict = (target, selection) => {
      h.select(selection);
      const ev = new h.dom.classes.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
      let said = null;
      h.el.addEventListener('click', (e) => { said = h.m.selecting(e); }, { once: true });
      target.dispatchEvent(ev);
      h.select(COLLAPSED());
      return `${said}/${ev.defaultPrevented}`;
    };
    const other = labelNode(h.el, LABEL_A);
    assert.deepEqual({
      selectedLabel: verdict(text.parentNode, rangeOver(text)),
      plainClick: verdict(text.parentNode, COLLAPSED()),
      radioWhileSelected: verdict(control, rangeOver(text)),
      selectionElsewhere: verdict(text.parentNode, rangeOver(other)),
    }, { selectedLabel: 'true/true', plainClick: 'false/false', radioWhileSelected: 'false/false', selectionElsewhere: 'false/false' });
  });

  test(`#857 [${lang}] docs.css makes each option label selectable with a text cursor (user-select: text; cursor: text)`, () => {
    const { box, t } = questionCard(lang);
    const pending = pendingBox(lang);
    const card = [LABEL_A, LABEL_B, t('docs.interview_other')].map((l) => {
      const n = labelNode(box(), l);
      return `${l}: ${styledSelectable(n, rowOf(n, l === t('docs.interview_other') ? OTHER : OPTION))}`;
    });
    const pend = [LABEL_A, LABEL_B].map((l) => { const n = labelNode(pending.el, l); return `pending ${l}: ${styledSelectable(n, rowOf(n, '[data-docs-pick]'))}`; });
    assert.deepEqual([...card, ...pend], [
      `${LABEL_A}: true`, `${LABEL_B}: true`, `${t('docs.interview_other')}: true`, `pending ${LABEL_A}: true`, `pending ${LABEL_B}: true`,
    ], 'the label element needs a class with a docs.css rule holding both user-select: text and cursor: text');
  });

  test(`#857 [${lang}] a click that ends a text selection over an option's label does not choose it`, () => {
    const h = questionCard(lang);
    const text = labelNode(h.box(), LABEL_B);
    h.select(rangeOver(text));
    browserClick(h.dom, text.parentNode);
    h.select(COLLAPSED());
    const rows = [LABEL_A, LABEL_B].map((l) => chosen(rowOf(labelNode(h.box(), l), OPTION)));
    const nextOff = h.bar().querySelector('[data-docs-interview-next]')?.disabled;
    assert.deepEqual({ chosen: rows, nextOff }, { chosen: [false, false], nextOff: true },
      'selecting part of the label chose the option (it must only select text)');
  });

  test(`#857 [${lang}] selecting another option's text keeps the option already chosen`, () => {
    const h = questionCard(lang);
    browserClick(h.dom, labelNode(h.box(), LABEL_A).parentNode);
    const before = chosen(rowOf(labelNode(h.box(), LABEL_A), OPTION));
    assert.equal(before, true, 'harness: a plain click chose the first option');
    const text = labelNode(h.box(), LABEL_B);
    h.select(rangeOver(text));
    browserClick(h.dom, text.parentNode);
    h.select(COLLAPSED());
    const rows = [LABEL_A, LABEL_B].map((l) => chosen(rowOf(labelNode(h.box(), l), OPTION)));
    assert.deepEqual(rows, [true, false], 'selecting the second option\'s text switched the choice to it');
  });

  test(`#857 [${lang}] a plain click on an option's label (no selection) chooses it`, () => {
    const h = questionCard(lang);
    browserClick(h.dom, labelNode(h.box(), LABEL_B).parentNode);
    const rows = [LABEL_A, LABEL_B].map((l) => chosen(rowOf(labelNode(h.box(), l), OPTION)));
    const nextOff = h.bar().querySelector('[data-docs-interview-next]')?.disabled;
    assert.deepEqual({ chosen: rows, nextOff }, { chosen: [false, true], nextOff: false });
  });

  // review round 1: a selection still over the label does not stop the row's own control from choosing it
  test(`#857 [${lang}] a click on an option's control chooses it even while its label's text is selected`, () => {
    const h = questionCard(lang);
    const text = labelNode(h.box(), LABEL_B);
    const row = rowOf(text, OPTION);
    const control = row ? controlOf(row) : null;
    assert.equal(control === null, false, 'harness: the option row has a button or radio control');
    h.select(rangeOver(text));
    browserClick(h.dom, control);
    h.select(COLLAPSED());
    const rows = [LABEL_A, LABEL_B].map((l) => chosen(rowOf(labelNode(h.box(), l), OPTION)));
    assert.deepEqual(rows, [false, true], 'a click on the option\'s own control must choose it, a text selection or not');
  });

  // review round 1: the recommended option's accessible name keeps "Recommended", as the whole-row button gave it
  test(`#857 [${lang}] the recommended option's control is named with its label and the "Recommended" badge`, () => {
    const h = questionCard(lang);
    const row = rowOf(labelNode(h.box(), LABEL_A), OPTION);
    const control = row ? controlOf(row) : null;
    const name = control === null ? '' : accessibleName(h.dom, control);
    const badge = h.t('docs.interview_recommended');
    assert.deepEqual({ label: name.includes(LABEL_A), badge: name.includes(badge) }, { label: true, badge: true },
      `the accessible name "${name}" lacks the label or "${badge}"`);
  });

  test(`#857 [${lang}] each option has a focusable control (button or radio) whose accessible name holds its label`, () => {
    const h = questionCard(lang);
    const other = h.t('docs.interview_other');
    const named = [[LABEL_A, OPTION], [LABEL_B, OPTION], [other, OTHER]].map(([l, sel]) => {
      const row = rowOf(labelNode(h.box(), l), sel);
      const control = row ? controlOf(row) : null;
      return control === null ? `${l}: no control` : `${l}: ${accessibleName(h.dom, control).includes(l)}`;
    });
    assert.deepEqual(named, [`${LABEL_A}: true`, `${LABEL_B}: true`, `${other}: true`]);
  });

  test(`#857 [${lang}] the recommended option keeps its "Recommended" badge and every option its test id`, () => {
    const h = questionCard(lang);
    const rec = rowOf(labelNode(h.box(), LABEL_A), OPTION);
    const plain = rowOf(labelNode(h.box(), LABEL_B), OPTION);
    const badge = h.t('docs.interview_recommended');
    const has = (row, sel) => !!row && (row.matches(sel) || row.querySelector(sel) !== null);
    assert.deepEqual({
      badge: !!rec && rec.textContent.includes(badge),
      badgeClass: has(rec, '.docs-decision-rec'),
      recommended: has(rec, '[data-recommended="true"]'),
      plainRecommended: has(plain, '[data-recommended="true"]'),
      options: h.box().querySelectorAll('[data-testid="docs-interview-option"]').length,
    }, { badge: true, badgeClass: true, recommended: true, plainRecommended: false, options: 2 });
  });

  test(`#857 [${lang}] "Other" holding two options' text joined is sent as the owner's own answer`, () => {
    const h = questionCard(lang);
    h.box().querySelector(OTHER).click();
    const area = h.box().querySelector('[data-docs-interview-text="other"]');
    assert.equal(area === null, false, 'harness: "Other" opens its text field');
    h.dom.type(area, `${LABEL_A} and ${LABEL_B}`);
    const handled = h.next();
    const call = h.calls[0] || { choice: '', text: '', approvalId: '' };
    assert.deepEqual({
      handled, calls: h.calls.length, choice: call.choice, approval: call.approvalId,
      combined: call.text.includes(`${LABEL_A} and ${LABEL_B}`), own: call.text.includes("(the owner's own answer)"),
    }, { handled: true, calls: 1, choice: 'write', approval: 'a1', combined: true, own: true });
  });
}
