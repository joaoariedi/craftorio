// #1035 internals of the edit comparator (packages/engine/engine/edit-scopes.js) and of the last check before a start
// (packages/engine/service/roadmap-files.js): a format added to the table, the reason that wins, a file check that fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const { commit, git, scratch } = require('../worktree-helpers');
const { FORMATS, compareEdits, diffEdits, editOf, firstReason } = require('../../engine/edit-scopes');

const EN = 'i18n/en.json';
const declared = (file, scope) => editOf(file, scope, 'declared');
const answer = (a, b) => { const { verdict, reason } = compareEdits(a, b); return [verdict, reason]; };

test('#1035 a format added to the table is recognized and compared by its own rules', (t) => {
  const isNotes = (file) => file.endsWith('.notes');
  FORMATS.set('test-notes', {
    matches: isNotes,
    exact: isNotes,
    valid: (scope) => Array.isArray(scope) && scope.length > 0,
    covers: (own, real) => real.every((s) => own.includes(s)),
    overlap: (a, b) => a.some((s) => b.includes(s)),
  });
  t.after(() => FORMATS.delete('test-notes'));
  const side = (...scope) => [declared('a.notes', scope)];
  const ran = diffEdits({ changedFiles: ['a.notes'], changedKeys: { 'a.notes': ['Three'] } });
  assert.deepEqual(
    [side('One')[0].format, answer(side('One'), side('Two')), answer(side('One'), side('One')), answer([...side('One'), ...ran], side('Two'))],
    ['test-notes', ['independent', 'keys_disjoint'], ['conflict', 'keys_overlap'], ['unknown', 'keys_undeclared']],
  );
});

test('#1035 a catalog listed without keys: undeclared once its run changed one, missing while it changed none', () => {
  const other = [declared(EN, ['a.b'])];
  const side = (keys) => [declared(EN, null), ...diffEdits({ changedFiles: [EN], changedKeys: { [EN]: keys } })];
  assert.deepEqual([answer(side(['x.y']), other), answer(side([]), other)], [['unknown', 'keys_undeclared'], ['unknown', 'keys_missing']]);
});

test('#1035 a pattern of catalogs is never proven independent, even with keys on both sides', () => {
  assert.deepEqual(answer([declared('i18n/*.json', ['a.b'])], [declared('i18n/*.json', ['c.d'])]), ['unknown', 'keys_missing']);
});

test('#1035 the record that decided a side is in the answer: the diff when the run changed an undeclared key', () => {
  const [own, real] = [declared(EN, ['a.b']), ...diffEdits({ changedFiles: [EN], changedKeys: { [EN]: ['x.y'] } })];
  const next = declared(EN, ['c.d']);
  assert.deepEqual(compareEdits([own, real], [next]).edits, [real, next]);
});

test('#1035 firstReason: one answer for several pairs, the same in any order; nothing known is unknown', () => {
  const reasons = ['keys_disjoint', 'keys_overlap', 'keys_missing', 'keys_undeclared', 'unsupported_format'];
  const winners = reasons.map((_, n) => firstReason(reasons.slice(0, n + 1)).reason);
  const reversed = reasons.map((_, n) => firstReason(reasons.slice(0, n + 1).reverse()).reason);
  assert.deepEqual([winners, reversed, firstReason([])], [reasons, reasons, { verdict: 'unknown', reason: 'unsupported_format' }]);
});

test('#1035 a file check that fails on a readable base: the stored files and the text just read are both compared', async (t) => {
  const repo = scratch(t, 'canonical');
  git(repo, 'init', '-q');
  commit(repo, 'readme.txt', 'one');
  const domain = require('../../domains/roadmap/roadmap-files');
  const check = t.mock.method(domain, 'checkItemFiles', async () => { throw new Error('git failed'); });
  const file = require.resolve('../../service/roadmap-files');
  const cached = require.cache[file];
  delete require.cache[file]; // it takes the function when it loads
  t.after(() => { if (cached) require.cache[file] = cached; else delete require.cache[file]; });
  const files = require(file)({ ws: { backlog: repo } }, { readProject: () => ({ folder: repo }), runEvents: () => [], redispatch: () => {} });
  const body = (p) => `## Expected files\n- \`${p}\`\n`;
  const running = { id: 'i1', status: 'running', runId: 'run-1', issues: [{ number: 1, body: body('src/a.js') }] };
  const holdOf = (text, stored) => files.startHold('proj', { id: 'i2', issues: [{ number: 2, body: body(text) }], fileMap: { files: [stored], changes: [], review: [] } }, [running]);
  const why = 'waits for #1: same file a.js';
  assert.deepEqual(
    [await holdOf('src/a.js', 'src/b.js'), await holdOf('src/b.js', 'src/a.js'), await holdOf('src/b.js', 'src/b.js'), check.mock.callCount()],
    [why, why, '', 3],
  );
});
