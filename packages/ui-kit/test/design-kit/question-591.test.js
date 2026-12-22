// #591 acceptance tests, written before the code: the UI kit's one question component (the import's
// form, used everywhere a person decides). One question, its options as cards (icon, one line of what
// it is, the recommended one marked, the usual name in small letters, "How it works" opening in
// place), the Oracle beside them (its face, its balloons: the reason it recommends, the ready
// questions with their answers, the line to write a question in) and the main button.
//
// The contract this file fixes for packages/ui-kit/question.js (+ question.css):
// - UMD like the other kit pieces: window.Question in the page, module.exports in Node;
// - Question.markup(spec) -> the component's HTML (pure, used by the layout test);
// - Question.mount(container, spec) -> draws it in `container` and wires it; returns
//   { choice() -> the selected option id or null, destroy() };
// - spec = { title, options: [{ id, icon, label, line, usualName, howItWorks }],
//   recommended: { id, reason }, readyQuestions: [{ question, answer }],
//   ask: async (text) -> answer (who answers a typed question; absent = no AI connected),
//   mainButton: { label }, onChoose(id) }. Every part may be left out. It knows nothing of the import.
// - test ids: question, question-title, question-option (role=radio, data-option-id, aria-checked,
//   inside a role=radiogroup), question-recommended, question-usual-name, question-how (button,
//   aria-expanded; in the radio's card: the radio itself or a question-card holding the radio and it as
//   siblings), question-how-body, question-oracle (the face), question-balloons (the Oracle's
//   balloon area, aria-live), question-balloon (data-kind: reason | asked | answer | error),
//   question-ready (a ready question, a button), question-ask-input, question-ask-send, question-main.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createDom } = require('../mini-dom');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox');
const { parseHtml, styleSheet, layoutOf, elements } = require('../css-layout.js');

const KIT = path.join(__dirname, '..', '..');
const tick = () => new Promise((r) => setTimeout(r, 0));

function spec(over = {}) {
  return {
    title: 'Where does the project keep its tests?',
    options: [
      { id: 'next', icon: 'folder', label: 'Next to the code', line: 'Each test file sits beside the file it tests.', usualName: 'colocated tests', howItWorks: 'The runner finds *.test.js files anywhere in the source tree.' },
      { id: 'folder', icon: 'folder-tree', label: 'In a test folder', line: 'All tests live in one folder at the root.', usualName: 'test directory', howItWorks: 'The runner reads only the test/ folder.' },
      { id: 'none', icon: 'circle-off', label: 'No tests yet', line: 'The project has no test runner.', usualName: 'untested', howItWorks: 'Nothing runs; the run reports it as not tested.' },
    ],
    recommended: { id: 'folder', reason: 'Your package.json runs node --test test/.' },
    readyQuestions: [
      { question: 'Why not next to the code?', answer: 'Your files under src/ have no test beside them.' },
      { question: 'Can I change it later?', answer: 'Yes, in the project settings.' },
    ],
    mainButton: { label: 'Continue' },
    ...over,
  };
}

// a page with the real kit script in a vm (mini-dom), the catalog and the kit's icons
function load() {
  const sandbox = { console, setTimeout, clearTimeout, Promise };
  const dom = createDom({ window: sandbox });
  Object.assign(sandbox, { window: sandbox, document: dom.document }, dom.classes);
  withI18n(sandbox);
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(KIT, 'question.js'), 'utf8'), sandbox, { filename: 'question.js' });
  const doc = dom.document;
  doc.body.innerHTML = '<div id="a"></div><div id="b"></div>';
  const { KeyboardEvent, MouseEvent, Event } = dom.classes;
  const Q = sandbox.Question;
  assert.equal(typeof Q?.mount, 'function', 'window.Question.mount is defined');
  const mount = (s, id = 'a') => Q.mount(doc.getElementById(id), s);
  const within = (id) => doc.getElementById(id);
  const all = (sel, root = doc) => [...root.querySelectorAll(`[data-testid="${sel}"]`)];
  const one = (sel, root = doc) => root.querySelector(`[data-testid="${sel}"]`);
  const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  const key = (el, k) => { el.focus?.(); const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
  const type = (el, text) => { el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const shown = (el) => { for (let n = el; n && n.getAttribute; n = n.parentNode) if (n.hidden || n.getAttribute('hidden') !== null) return false; return true; };
  const option = (id, root = doc) => all('question-option', root).find((o) => o.getAttribute('data-option-id') === id);
  // the option's card: the radio itself, or (so How it works is no button inside a radio) a
  // `question-card` holding the radio and, as its siblings, the How it works button and its body
  const card = (id, root = doc) => { const o = option(id, root); return o?.closest('[data-testid="question-card"]') || o; };
  const balloons = (root = doc) => all('question-balloon', root).filter(shown).map((b) => ({ kind: b.getAttribute('data-kind'), text: b.textContent.replace(/\s+/g, ' ').trim() }));
  return { sandbox, doc, Q, mount, within, all, one, click, key, type, shown, option, card, balloons };
}

test('#591 the component draws every part it is given: title, options, recommended mark, usual name, How it works, Oracle, ready questions, ask line, main button', () => {
  const p = load();
  p.mount(spec({ ask: async () => 'ok' }));
  assert.equal(p.one('question-title').textContent.trim(), 'Where does the project keep its tests?');
  assert.deepEqual(p.all('question-option').map((o) => o.getAttribute('data-option-id')), ['next', 'folder', 'none']);
  const labels = spec().options.map((o) => p.card(o.id).textContent);
  assert.equal(labels.every((txt, i) => txt.includes(spec().options[i].label) && txt.includes(spec().options[i].line)), true, 'each card shows its label and its one line');
  assert.equal(p.all('question-usual-name').length, 3, 'each card shows its usual name');
  assert.equal(p.one('question-usual-name', p.card('next')).textContent.trim(), 'colocated tests');
  assert.equal(p.all('question-how').length, 3, 'each card has its How it works');
  assert.equal(p.one('question-oracle') !== null, true, "the Oracle's face is beside the options");
  assert.deepEqual(p.all('question-ready').map((b) => b.textContent.trim()), ['Why not next to the code?', 'Can I change it later?']);
  assert.equal(p.one('question-ask-input') !== null, true, 'the line to write a question in');
  assert.equal(p.one('question-main').textContent.trim(), 'Continue');
});

test('#591 only the recommended option carries the recommended mark, with readable text', () => {
  const p = load();
  p.mount(spec());
  const marks = p.all('question-recommended');
  assert.equal(marks.length, 1);
  assert.equal(p.one('question-recommended', p.card('folder')) !== null, true, 'the mark is in the recommended card');
  assert.notEqual(marks[0].textContent.trim(), '', 'a screen reader reads the mark (not an icon only)');
});

test('#591 each part may be left out: no title, no recommended, no ready questions, no Oracle, no main button', () => {
  const p = load();
  p.mount({ options: spec().options.map(({ id, label }) => ({ id, label })) });
  assert.equal(p.all('question-option').length, 3, 'the options alone are drawn');
  for (const part of ['question-title', 'question-recommended', 'question-usual-name', 'question-how', 'question-ready', 'question-ask-input', 'question-main', 'question-balloon']) {
    assert.equal(p.all(part).length, 0, `${part} is left out when its data is not given`);
  }
});

test('#591 Question.markup is a pure function of the data and knows nothing of the import', () => {
  const Q = require('../../question.js');
  const html = Q.markup(spec());
  assert.equal(typeof html, 'string');
  assert.match(html, /data-testid="question"/);
  assert.equal(Q.markup(spec()), html, 'the same data draws the same markup');
  const src = fs.readFileSync(path.join(KIT, 'question.js'), 'utf8');
  assert.doesNotMatch(src, /import[-_ ]?(wizard|project)|ProjectImport|project-wizard/i, 'the component does not reach into the import');
});

test('#591 clicking an option selects it (one at a time) and the main button returns that choice', () => {
  const p = load();
  const chosen = [];
  const ctl = p.mount(spec({ onChoose: (id) => chosen.push(id) }));
  p.click(p.option('next'));
  assert.equal(p.option('next').getAttribute('aria-checked'), 'true');
  p.click(p.option('none'));
  assert.deepEqual(p.all('question-option').map((o) => o.getAttribute('aria-checked')), ['false', 'false', 'true'], 'one option selected at a time');
  assert.equal(ctl.choice(), 'none');
  p.click(p.one('question-main'));
  assert.deepEqual(chosen, ['none']);
});

test('#591 How it works opens in place, inside its card, and closes again', () => {
  const p = load();
  p.mount(spec());
  const card = p.card('next');
  const how = p.one('question-how', card);
  assert.equal(how.tagName.toLowerCase(), 'button');
  assert.equal(how.getAttribute('aria-expanded'), 'false');
  p.click(how);
  assert.equal(how.getAttribute('aria-expanded'), 'true');
  const body = p.one('question-how-body', card);
  assert.equal(body !== null && p.shown(body), true, 'the explanation opens inside the card');
  assert.match(body.textContent, /finds \*\.test\.js files/);
  assert.equal(p.option('next').getAttribute('aria-checked'), 'false', 'opening How it works does not choose the option');
  p.click(how);
  assert.equal(how.getAttribute('aria-expanded'), 'false');
});

test('#591 the Oracle says why it recommends: the reason is a balloon, not something to click', () => {
  const p = load();
  p.mount(spec());
  const said = p.balloons();
  assert.deepEqual(said.map((b) => b.kind), ['reason']);
  assert.match(said[0].text, /node --test test\//);
  const reason = p.all('question-balloon')[0];
  assert.equal(reason.tagName.toLowerCase() === 'button' || reason.querySelector('button') !== null, false, 'what was said is not clickable');
});

test('#591 a ready question is a button; its answer comes from the data and what was asked, answered and still clickable look apart', () => {
  const p = load();
  p.mount(spec());
  const ready = p.all('question-ready');
  assert.equal(ready.every((b) => b.tagName.toLowerCase() === 'button'), true, 'a ready question may be clicked');
  p.click(ready[0]);
  assert.deepEqual(p.balloons().map((b) => b.kind), ['reason', 'asked', 'answer']);
  assert.match(p.balloons()[1].text, /Why not next to the code\?/);
  assert.match(p.balloons()[2].text, /no test beside them/);
  p.click(p.one('question-open')); // "Another question" opens the person's turn again (the approved design)
  const still = p.all('question-ready').filter((b) => p.shown(b) && b.getAttribute('disabled') === null && b.getAttribute('aria-disabled') !== 'true').map((b) => b.textContent.trim());
  assert.deepEqual(still, ['Can I change it later?'], 'an asked ready question can no longer be clicked');
  const classOf = (kind) => p.all('question-balloon').find((b) => b.getAttribute('data-kind') === kind).getAttribute('class');
  assert.notEqual(classOf('asked'), classOf('answer'), 'what was asked and what was answered are styled apart');
});

test('#591 a typed question goes to the given answerer and its answer appears in a balloon', async () => {
  const p = load();
  const asked = [];
  p.mount(spec({ ask: async (text) => { asked.push(text); return 'Because the runner reads test/.'; } }));
  p.type(p.one('question-ask-input'), 'Does the runner read src/?');
  p.click(p.one('question-ask-send'));
  await tick(); await tick();
  assert.deepEqual(asked, ['Does the runner read src/?']);
  const said = p.balloons();
  assert.deepEqual(said.slice(-2).map((b) => b.kind), ['asked', 'answer']);
  assert.match(said.at(-1).text, /the runner reads test\//);
});

test('#591 Enter in the ask line sends the question', async () => {
  const p = load();
  const asked = [];
  p.mount(spec({ ask: async (text) => { asked.push(text); return 'yes'; } }));
  const input = p.one('question-ask-input');
  p.type(input, 'Is it safe?');
  p.key(input, 'Enter');
  await tick(); await tick();
  assert.deepEqual(asked, ['Is it safe?']);
});

test('#591 with no AI connected the options, the reason and the ready questions work all the same', () => {
  const p = load();
  const chosen = [];
  p.mount(spec({ onChoose: (id) => chosen.push(id) })); // no `ask`
  const input = p.one('question-ask-input');
  assert.equal(input === null || input.getAttribute('disabled') !== null, true, 'no line to write in (or it is disabled) without an answerer');
  assert.deepEqual(p.balloons().map((b) => b.kind), ['reason']);
  p.click(p.all('question-ready')[1]);
  assert.match(p.balloons().at(-1).text, /in the project settings/);
  p.click(p.option('folder'));
  p.click(p.one('question-main'));
  assert.deepEqual(chosen, ['folder']);
});

test('#591 when the AI fails the error is a balloon of its own and the rest keeps working', async () => {
  const p = load();
  const chosen = [];
  p.mount(spec({ ask: async () => { throw new Error('provider down'); }, onChoose: (id) => chosen.push(id) }));
  p.type(p.one('question-ask-input'), 'Anything?');
  p.click(p.one('question-ask-send'));
  await tick(); await tick();
  assert.equal(p.balloons().at(-1).kind, 'error');
  p.click(p.all('question-ready')[0]);
  assert.equal(p.balloons().at(-1).kind, 'answer', 'ready questions still answer after a failure');
  p.click(p.option('next'));
  p.click(p.one('question-main'));
  assert.deepEqual(chosen, ['next']);
});

test('#591 screen reader: the options are a radio group named by the title, the balloons are announced', () => {
  const p = load();
  p.mount(spec());
  const group = p.doc.querySelector('[role="radiogroup"]');
  assert.equal(group !== null, true, 'the options sit in a radiogroup');
  const named = group.getAttribute('aria-label') || p.doc.getElementById(group.getAttribute('aria-labelledby') || '')?.textContent || '';
  assert.match(named, /Where does the project keep its tests\?/);
  assert.equal(p.all('question-option').every((o) => o.getAttribute('role') === 'radio'), true);
  assert.equal(p.one('question-balloons').getAttribute('aria-live'), 'polite');
  assert.equal(p.one('question-oracle').getAttribute('aria-hidden'), 'true', "the Oracle's face is decoration");
});

test('opening the Oracle focuses typing before suggestions, with a fallback for offline use', () => {
  const p = load();
  p.mount(spec({ ask: async () => 'ok' }));
  p.click(p.one('question-open'));
  const input = p.one('question-ask-input');
  assert.equal(p.doc.activeElement, input);
  assert.equal(p.key(input, 'a'), false);
  assert.equal(p.key(p.one('question-ready'), ' '), true);
  p.mount(spec({ ask: undefined }), 'b');
  p.click(p.one('question-open', p.within('b')));
  assert.equal(p.doc.activeElement, p.one('question-ready', p.within('b')));
});

test('#591 keyboard: arrows move between the options, Enter chooses the focused one', () => {
  const p = load();
  const chosen = [];
  p.mount(spec({ onChoose: (id) => chosen.push(id) }));
  const tabbable = p.all('question-option').filter((o) => o.getAttribute('tabindex') === '0');
  assert.equal(tabbable.length, 1, 'one option in the tab order (roving tabindex)');
  p.option('next').focus();
  assert.equal(p.key(p.option('next'), 'ArrowDown'), true, 'ArrowDown is handled');
  assert.equal(p.doc.activeElement.getAttribute('data-option-id'), 'folder');
  p.key(p.doc.activeElement, 'ArrowRight');
  assert.equal(p.doc.activeElement.getAttribute('data-option-id'), 'none');
  p.key(p.doc.activeElement, 'ArrowUp');
  assert.equal(p.doc.activeElement.getAttribute('data-option-id'), 'folder');
  p.key(p.doc.activeElement, 'Enter');
  assert.equal(p.option('folder').getAttribute('aria-checked'), 'true');
  assert.deepEqual(chosen, ['folder'], 'Enter on an option chooses it');
});

test('#591 keyboard: Esc closes an open How it works', () => {
  const p = load();
  p.mount(spec());
  const how = p.one('question-how', p.card('none'));
  p.click(how);
  assert.equal(how.getAttribute('aria-expanded'), 'true');
  p.key(how, 'Escape');
  assert.equal(how.getAttribute('aria-expanded'), 'false');
});

test('#591 one Oracle balloon at a time in the whole app: the last question the Oracle spoke in keeps it', () => {
  const p = load();
  p.mount(spec(), 'a');
  p.mount(spec({ title: 'Which branch is the main one?' }), 'b');
  const open = () => p.all('question-balloons').filter(p.shown).map((el) => (p.within('a').contains(el) ? 'a' : 'b'));
  assert.equal(open().length <= 1, true, 'at most one balloon area open');
  p.click(p.all('question-ready', p.within('a'))[0]);
  assert.deepEqual(open(), ['a']);
  p.click(p.all('question-ready', p.within('b'))[1]);
  assert.deepEqual(open(), ['b'], "the first question's balloons close when the other one's Oracle speaks");
});

test('#591 destroy removes the component and its listeners', () => {
  const p = load();
  const ctl = p.mount(spec());
  ctl.destroy();
  assert.equal(p.all('question').length, 0);
});

// ---- styles ----------------------------------------------------------------------------------------
const cssText = () => fs.readFileSync(path.join(KIT, 'question.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('#591 reduced motion: question.css turns its animations and transitions off', () => {
  const css = cssText();
  const m = /@media\s*\([^)]*prefers-reduced-motion\s*:\s*reduce[^)]*\)\s*\{([\s\S]*?\}\s*)\}/.exec(css);
  assert.ok(m, 'question.css has a prefers-reduced-motion: reduce block');
  assert.match(m[1], /(animation|transition)\s*:\s*none/);
});

test('#591 question.css uses the kit tokens, not its own colours', () => {
  const hex = cssText().match(/#[0-9a-f]{3,8}\b/gi) || [];
  assert.deepEqual(hex, [], 'colours come from the :root tokens of style.css (var(--…))');
});

test('#591 the component is loaded by both pages', () => {
  for (const page of ['apps/desktop/renderer/index.html', 'apps/web/renderer/index.html']) {
    const html = fs.readFileSync(path.join(KIT, '..', '..', page), 'utf8');
    assert.match(html, /<script src="\.\.\/\.\.\/\.\.\/packages\/ui-kit\/question\.js"><\/script>/, `${page} loads question.js`);
    assert.match(html, /<link rel="stylesheet" href="\.\.\/\.\.\/\.\.\/packages\/ui-kit\/question\.css" \/>/, `${page} links question.css`);
  }
});

// ---- layout at two widths (test/css-layout.js: no browser, widths estimated) -------------------------
const LONG = { ...spec(), options: spec().options.map((o) => ({ ...o, line: `${o.line} It also keeps the fixtures, the snapshots and the helpers the tests share with each other.`, usualName: `${o.usualName} (also known as a very long conventional name)` })) };
// the @container rules are measured against the box's own width (css-layout's opts.container)
const drawn = () => elements(parseHtml(require('../../question.js').markup(LONG)));
const bodyColumns = (sheet, els) => sheet.computed(els.find((el) => el.classes.has('question-body'))).gridTemplateColumns.trim().split(/\s+(?![^(]*\))/).length;
for (const [viewport, width] of [[1366, 1100], [1024, 760]]) {
  test(`#591 layout at ${viewport}px: the question with long texts fits its ${width}px box`, () => {
    const root = drawn().find((el) => el.attrs['data-testid'] === 'question');
    assert.ok(root, 'the component root is drawn');
    const found = layoutOf(styleSheet(['style.css', 'question.css'], { viewport, container: width })).overflows(root, width);
    assert.deepEqual(found, [], `the question is wider than its box at ${viewport}px:\n${found.join('\n')}`);
  });
}

test('#591 layout: wide, the Oracle sits beside the options (two columns); narrow, it goes under them (one)', () => {
  const els = drawn();
  assert.equal(els.some((el) => el.classes.has('question-body')), true, 'the options and the Oracle share a .question-body');
  assert.equal(bodyColumns(styleSheet(['style.css', 'question.css'], { viewport: 1366, container: 1100 }), els), 2, 'two columns in a 1100px box');
  assert.equal(bodyColumns(styleSheet(['style.css', 'question.css'], { viewport: 1024, container: 600 }), els), 1, 'one column in a 600px box');
});

test('#591 screen reader: the recommended option says it is recommended and reads its line', () => {
  const p = load();
  p.mount(spec());
  const o = p.option('folder');
  const byIds = (attr) => (o.getAttribute(attr) || '').split(/\s+/).filter(Boolean).map((id) => p.doc.getElementById(id)?.textContent || '').join(' ');
  const heard = `${o.getAttribute('aria-label') || ''} ${byIds('aria-labelledby')} ${byIds('aria-describedby')}`.replace(/\s+/g, ' ');
  assert.match(heard, /In a test folder/, 'its name is its label');
  assert.match(heard, new RegExp(p.sandbox.I18n.t('question.recommended')), 'its name or description says it is recommended');
  assert.match(heard, /All tests live in one folder at the root\./, 'its description reads its one line');
  const plain = p.option('next');
  const plainHeard = (plain.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((id) => p.doc.getElementById(id)?.textContent || '').join(' ');
  assert.doesNotMatch(plainHeard, new RegExp(p.sandbox.I18n.t('question.recommended')), 'another option is not read as recommended');
});

test('#591 an answer that arrives while the question is off the page leaves the ask line alive when it comes back', async () => {
  const p = load();
  let answer;
  const asked = [];
  p.mount(spec({ ask: (text) => { asked.push(text); return new Promise((r) => { answer = r; }); } }));
  const host = p.within('a');
  const el = p.one('question', host);
  p.type(p.one('question-ask-input', host), 'First?');
  p.click(p.one('question-ask-send', host));
  host.removeChild(el); // the screen hides it (another tab), it is not destroyed
  answer('First answer.');
  await tick(); await tick();
  host.appendChild(el); // the screen shows it again
  p.type(p.one('question-ask-input', host), 'Second?');
  p.click(p.one('question-ask-send', host));
  await tick();
  assert.deepEqual(asked, ['First?', 'Second?'], 'the second question is sent');
});
