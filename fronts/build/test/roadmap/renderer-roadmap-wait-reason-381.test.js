// #381 the Roadmap card of a planned item that waits (an issue it depends on, or a running item touching the same
// expected file) says why, and the owner can let a file wait go. Acceptance test, written before the code
// (added after the review). fronts/build/views/backlog/backlog-roadmap.js is evaluated whole in a vm sandbox
// (test/roadmap-status-helpers.js loadRoadmap), as renderer-roadmap-waiting-merge-797.test.js.
//
// Contract (the seam these tests assume):
// - The service's item carries `waitReason` (roadmap-schedule.js startable): 'waits for #413: same file settings.js'
//   or 'waits for #413'.
// - The card shows it in `data-testid="roadmap-item-wait-reason"`, not styled as an error; no such line without one.
// - An item waiting for a shared file offers the owner's override, a button `data-rm-item="allow-shared-files"`
//   (it sets `allowSharedFiles`); an item waiting for an issue it depends on does not.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../roadmap-status-helpers');

const view = { showAll: true, since: 'total' };
const runTitle = (r) => (r && (r.title || r.runId)) || 'workflow';
const FILE_WAIT = 'waits for #413: same file settings.js';

const planned = (extra = {}) => H.item('b', 'planned', 412, 'Hide the button', { runId: null, runs: [], error: null, ...extra });
function render(items) {
  const { R } = H.loadRoadmap({ runTitle });
  return R.html(H.roadmapOf([{ id: 'st1', name: '', note: '', items }]), () => {}, view);
}
const byTestId = (html, id) => H.findEl(html, (e) => e.attrs['data-testid'] === id);
const classes = (el) => String(el.attrs.class || '').split(/\s+/);
const itemButton = (box, action) => H.findEl(box.outer, (e) => e.attrs['data-rm-item'] === action);

test('#381 roadmap card: a planned item that waits for a shared file says why', () => {
  const box = H.itemEl(render([planned({ waitReason: FILE_WAIT })]), 'b');
  const line = byTestId(box.outer, 'roadmap-item-wait-reason');
  assert.equal(line === null, false, 'the card has the wait reason line');
  assert.equal(H.visibleText(line.inner).includes(FILE_WAIT), true, H.visibleText(line.inner));
  assert.equal(classes(line).includes('error'), false);
});

test('#381 roadmap card: a planned item with no wait reason has no wait reason line', () => {
  assert.equal(byTestId(H.itemEl(render([planned()]), 'b').outer, 'roadmap-item-wait-reason'), null);
});

test('#381 roadmap card: an item waiting for a shared file offers the owner\'s override; one waiting for a dependency does not', () => {
  const fileBox = H.itemEl(render([planned({ waitReason: FILE_WAIT })]), 'b');
  const depBox = H.itemEl(render([planned({ waitReason: 'waits for #413' })]), 'b');
  assert.deepEqual([itemButton(fileBox, 'allow-shared-files') === null, itemButton(depBox, 'allow-shared-files') === null], [false, true]);
});

// ---- #618 a file wait in plain words (`waitFiles`, roadmap-schedule.js): the running issue, the folder, the names, and why
// a translation catalog holds
const I18n = require('@craftorio/shared/i18n.js');
const EN = 'packages/shared/i18n/en.json';
const PT = 'packages/shared/i18n/pt-BR.json';
const fileWait = (files, extra = {}) => planned({ waitReason: 'waits for #413: same file x', waitFiles: { waitsFor: 413, files }, ...extra });
/** The wait line of the item's card in `lang`: { text, title, html, button }. */
function waitLine(t, waiting, lang = 'en') {
  t.after(() => I18n.setLanguage('en'));
  I18n.setLanguage(lang);
  const { outer } = H.itemEl(render([waiting]), 'b');
  const line = byTestId(outer, 'roadmap-item-wait-reason');
  return { text: H.visibleText(line.inner), title: H.decode(line.attrs.title), html: line.outer, muted: classes(line).includes('muted'), button: itemButton({ outer }, 'allow-shared-files') !== null };
}

test('#618 roadmap card: a wait on a catalog names the issue, the folder, the files and why, in each language', (t) => {
  const said = (why, lang) => waitLine(t, fileWait([{ path: EN, why }, { path: PT, why }]), lang).text;
  const en = 'Waits for #413 to free packages/shared/i18n/ (en.json, pt-BR.json)';
  const pt = 'Espera a #413 liberar packages/shared/i18n/ (en.json, pt-BR.json)';
  assert.deepEqual(['keys_missing', 'keys_overlap', 'keys_undeclared'].map((why) => [said(why, 'en'), said(why, 'pt-BR')]), [
    [`${en} Translation keys not listed in both issues`, `${pt} Chaves de tradução não listadas nas duas`],
    [`${en} Both change the same translation keys`, `${pt} As duas mudam as mesmas traduções`],
    [`${en} #413 changed translation keys it does not list, or its file cannot be read`, `${pt} A #413 mudou chaves de tradução que não lista, ou o arquivo dela não pode ser lido`],
  ]);
});

test('#618 roadmap card: ordinary files by folder, a pattern as written, a folder and a root file; muted, the full paths on hover', (t) => {
  const line = waitLine(t, fileWait(['src/a.js', 'README.md', 'src/b.js', 'src/home/', 'packages/shared/i18n/*.json', '*.json'].map((path) => ({ path }))));
  assert.deepEqual([line.text, line.title, line.muted], [
    'Waits for #413 to free src/ (a.js, b.js), README.md, src/home/, packages/shared/i18n/ (*.json), *.json',
    'Waits for #413 to free src/a.js, README.md, src/b.js, src/home/, packages/shared/i18n/*.json, *.json',
    true,
  ]);
  assert.equal(waitLine(t, fileWait([{ path: 'src/a.js' }])).text, 'Waits for #413 to free src/ (a.js)');
});

test('#618 roadmap card: a path is shown as text, never as markup', (t) => {
  const line = waitLine(t, fileWait([{ path: 'src/<img src=x>"/a.js' }]));
  assert.deepEqual([line.html.includes('<img'), line.title.includes('src/<img src=x>"/a.js')], [false, true]);
});

test('#618 roadmap card: Run anyway on every file wait, not on a dependency, a cycle, files to review or a wait already allowed', (t) => {
  const offered = (waiting) => waitLine(t, waiting).button;
  assert.deepEqual([
    ...[undefined, 'keys_missing', 'keys_overlap', 'keys_undeclared'].map((why) => offered(fileWait([{ path: EN, why }]))),
    ...['waits for #413', 'cycle #1, #2', 'files to review: lost.js', 'waits for #413: its files to review lost.js'].map((waitReason) => offered(planned({ waitReason }))),
    offered(fileWait([{ path: EN }], { allowSharedFiles: true })),
  ], [true, true, true, true, false, false, false, false, false]);
});
