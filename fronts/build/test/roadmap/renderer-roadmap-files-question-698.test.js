// #698 an item whose issues name no file shows the Product Owner's one question on its row: "No files named" until it
// answers, then the files it named, or that it could not tell. Seam and helpers as renderer-roadmap-files-640.test.js
// (backlog-roadmap.js evaluated whole in a vm sandbox, test/roadmap-status-helpers.js).
// Contract: item.fileMap.question = { text, answer? }: `roadmap-item-files-question` on the item's row, none without a
// question.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../roadmap-status-helpers');

const QUESTION = 'Which files will this change?';
const planned = (fileMap) => H.item('b', 'planned', 412, 'Make the card greener', { runId: null, runs: [], error: null, ...(fileMap ? { fileMap } : {}) });
function row(fileMap) {
  const { R } = H.loadRoadmap({ runTitle: (r) => r?.runId || 'workflow' });
  const html = String(R.html(H.roadmapOf([{ id: 'st1', name: '', note: '', items: [planned(fileMap)] }], {}), () => {}, { showAll: true, since: 'total' }));
  return H.itemEl(html, 'b').outer;
}
const questions = (html) => H.findAll(html, (e) => e.attrs['data-testid'] === 'roadmap-item-files-question');
// every text of the element, a path inside <code> too
const textOf = (e) => H.decode(e.inner.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const codes = (e) => H.findAll(e.inner, (c) => c.name === 'code').map((c) => H.decode(c.inner));

test('#698 an item that names no file and has no answer yet says "No files named", the question in its hint', () => {
  const [q, ...more] = questions(row({ files: [], changes: [], review: [], question: { text: QUESTION } }));
  assert.equal(more.length, 0);
  assert.equal(textOf(q), 'No files named');
  assert.equal(String(q.attrs.title || '').includes(QUESTION), true);
});

test('#698 the Product Owner\'s answer shows "Files named by the Product Owner" and each path in code', () => {
  const [q] = questions(row({ files: ['src/b.js', 'src/new.js'], changes: [], review: [], question: { text: QUESTION, answer: ['src/b.js', 'src/new.js'] } }));
  assert.equal(textOf(q).startsWith('Files named by the Product Owner'), true, textOf(q));
  assert.deepEqual(codes(q), ['src/b.js', 'src/new.js']);
});

test('#698 an empty answer says the Product Owner could not tell', () => {
  const [q] = questions(row({ files: [], changes: [], review: [], question: { text: QUESTION, answer: [] } }));
  assert.equal(textOf(q), 'No files named: the Product Owner could not tell');
  assert.deepEqual(codes(q), []);
});

test('#698 an item that names its files shows no question', () => {
  assert.equal(questions(row({ files: ['src/a.js'], changes: [], review: [] })).length, 0);
});
