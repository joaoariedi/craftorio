// #858 a writer's answer to a request made on a selection changes only the selected lines (Documents,
// packages/engine/fronts/plan/domains/docs.js applyRequest, fed by fronts/plan/views/docs/docs-requests.js; the rule
// is packages/shared/doc-model.js selectionAnswer):
// - the mock writer answers a one-line selection with the WHOLE document rewritten (its title changed too): only the
//   selected line changes in the source and in the translation, every other line byte-for-byte as it was, and the
//   lines it changed elsewhere are said (`outside`), never applied;
// - a passage (the answer the request asks for) and a whole-document request (lines 1..N) work as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const docs = require('../../fronts/plan/domains/docs');
const DocModel = require('../../../shared/doc-model');

const PLACEHOLDER = ['To be written with the writer.', 'A escrever com o Escritor.'];
const NEW_LINE = ['The export is slow for large projects.', 'A exportação é lenta em projetos grandes.'];

function repo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-858-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim();
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  const created = docs.createDoc(dir, { item: 'export', doc: 'intent', title: 'Export', date: '2026-12-14' });
  const folder = path.join(dir, 'docs', 'work', created.item);
  const read = () => [fs.readFileSync(path.join(folder, 'intent.md'), 'utf8'), fs.readFileSync(path.join(folder, 'intent.pt-BR.md'), 'utf8')];
  const original = read();
  const at = original.map((md, i) => md.split('\n').indexOf(PLACEHOLDER[i]) + 1);
  return { dir, git, item: created.item, read, original, at };
}

// the mock writer: asked for the selected line, it answers the whole document, the selected line changed and the
// title rewritten as well (outside the selection)
function wholeDocumentAnswer(md, i) {
  return md.replace(PLACEHOLDER[i], NEW_LINE[i]).replace(/^# (.*)$/m, '# $1, rewritten');
}
const ask = (r, texts, lines = r.at.map((n) => ({ start: n, end: n }))) => docs.applyRequest(r.dir, {
  item: r.item, doc: 'intent', messageId: 'req-1', request: 'Say what the problem is',
  source: { lines: lines[0], text: texts[0] },
  translation: { lines: lines[1], text: texts[1] },
});

test('#858 a selection request answered with the whole document changes only the selected lines (source and translation)', (t) => {
  const r = repo(t);
  assert.ok(r.at.every((n) => n > 0), 'the skeleton has the placeholder line in both files');
  const out = ask(r, r.original.map(wholeDocumentAnswer));
  const after = r.read();
  const onlySelection = r.original.map((md, i) => DocModel.replaceLines(md, { start: r.at[i], end: r.at[i] }, NEW_LINE[i]));
  assert.equal(after[0], onlySelection[0], 'the source changed outside the selection');
  assert.equal(after[1], onlySelection[1], 'the translation changed outside the selection');
  assert.equal(out.outside, 1, 'the title the writer rewrote outside the selection is not said');
  assert.match(out.commit, /^[0-9a-f]{40}$/, 'one commit for the request');
  assert.deepEqual(r.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort(), [`docs/work/${r.item}/intent.md`, `docs/work/${r.item}/intent.pt-BR.md`]);
});

test('#858 a whole document whose only change is the selection is applied as that change, nothing flagged', (t) => {
  const r = repo(t);
  const out = ask(r, r.original.map((md, i) => md.replace(PLACEHOLDER[i], `${NEW_LINE[i]}\n\n${NEW_LINE[i]}`)));
  const after = r.read();
  assert.deepEqual(after, r.original.map((md, i) => md.replace(PLACEHOLDER[i], `${NEW_LINE[i]}\n\n${NEW_LINE[i]}`)));
  assert.equal(out.outside, undefined);
});

test('#858 a passage answer replaces the selected lines as before', (t) => {
  const r = repo(t);
  const out = ask(r, NEW_LINE.map((l) => `${l}\n\nA second paragraph.`));
  assert.deepEqual(r.read(), r.original.map((md, i) => DocModel.replaceLines(md, { start: r.at[i], end: r.at[i] }, `${NEW_LINE[i]}\n\nA second paragraph.`)));
  assert.equal(out.outside, undefined);
});

test('#858 a whole-document request (every line selected) takes the whole answer as today', (t) => {
  const r = repo(t);
  const texts = r.original.map(wholeDocumentAnswer);
  const out = ask(r, texts, r.original.map((md) => ({ start: 1, end: md.split('\n').length })));
  assert.deepEqual(r.read(), texts);
  assert.equal(out.outside, undefined);
});

test('#858 selectionAnswer: a whole document that grows the selection and changes lines around it keeps the selection whole', () => {
  const md = ['---', 'item: x', '---', '', '# Title', '', '## Problem', '', 'Old text.', '', '## Outcome', '', 'Done.', ''].join('\n');
  const answer = ['---', 'item: x', '---', '', '# Title, better', '', '## Problem', '', 'New one.', '', 'New two.', '', '## Outcome', '', 'Done!', ''].join('\n');
  const got = DocModel.selectionAnswer(md, { start: 9, end: 9 }, answer);
  assert.deepEqual(got, { text: 'New one.\n\nNew two.', outside: 2 });
  assert.equal(DocModel.replaceLines(md, { start: 9, end: 9 }, got.text), md.replace('Old text.', 'New one.\n\nNew two.'));
});

test('#858 selectionAnswer: a table row the writer changed right before or after the selected row stays out of it', () => {
  const md = ['# Title', '', '## Data', '', '| k | v |', '| --- | --- |', '| a | 1 |', '| b | 2 |', '| c | 3 |', '| d | 4 |', '| e | 5 |', '', 'End.', ''].join('\n');
  const answer = md.replace('| b | 2 |', '| b | 22 |').replace('| c | 3 |', '| c | 33 |').replace('| d | 4 |', '| d | 44 |');
  const got = DocModel.selectionAnswer(md, { start: 9, end: 9 }, answer);
  assert.deepEqual(got, { text: '| c | 33 |', outside: 2 });
  assert.equal(DocModel.replaceLines(md, { start: 9, end: 9 }, got.text), md.replace('| c | 3 |', '| c | 33 |'), 'a neighbour row was duplicated or changed');
});

test('#858 applyRequest refuses an answer whose lines around the selection cannot be told apart: nothing written, no commit', (t) => {
  const r = repo(t);
  const head = r.git('rev-parse', 'HEAD');
  // the lines before and after the selection swapped around it: no line of the answer is the selection's counterpart
  const swapped = r.original.map((md, i) => {
    const rows = md.split('\n');
    return [...rows.slice(r.at[i]), ...rows.slice(0, r.at[i] - 1)].join('\n');
  });
  assert.throws(() => ask(r, swapped), /ask again for the selected lines only/);
  assert.deepEqual(r.read(), r.original);
  assert.equal(r.git('rev-parse', 'HEAD'), head);
});

test('#858 selectionAnswer: an answer too long to align is refused', () => {
  const rows = Array.from({ length: 3000 }, (_, i) => `Line ${i}.`);
  const md = rows.join('\n');
  const answer = ['Changed first.', ...rows.slice(1, -1), 'Changed last.'].join('\n');
  assert.throws(() => DocModel.selectionAnswer(md, { start: 1500, end: 1500 }, answer), /too long to match the selected lines/);
});
