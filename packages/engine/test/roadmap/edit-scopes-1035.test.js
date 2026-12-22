// #1035 two edits of the same file are compared by what each one declares (or really changed) inside it: independent,
// conflict or unknown, with a stable reason. Acceptance test, written before the code.
// Seams (pure): packages/engine/engine/edit-scopes.js and declaredEdits of packages/engine/engine/expected-files.js.
// The interface this test assumes:
// - an edit record: { path, format, operation, scope, source }: format 'json-keys' or null, operation 'change', scope the
//   list of keys or null, source 'declared' | 'diff';
// - declaredEdits(text) -> the records of the files an issue's `## Expected files` lists, one per path, in order;
// - diffEdits({ changedFiles, changedKeys }) -> the records of what a run really changed (the fields runOf gives);
// - compareEdits(a, b) -> { verdict, reason, edits }: a and b are the two sides' records on one shared path, each a list:
//   its declared record, its diff record, or both (a running item); edits: the two records compared, a's first.
// The modules are read inside each test: before the code exists each test fails on its own.
const test = require('node:test');
const assert = require('node:assert/strict');

const declaredEdits = (text) => require('../../engine/expected-files').declaredEdits(text);
const diffEdits = (run) => require('../../engine/edit-scopes').diffEdits(run);
const compareEdits = (a, b) => require('../../engine/edit-scopes').compareEdits(a, b);

// the catalogs of two repositories with nothing in common
const LAYOUTS = ['packages/shared/i18n/en.json', 'app/locales/en/common.json'];
const [EN] = LAYOUTS;

const record = (path, scope, extra = {}) => ({ path, format: 'json-keys', operation: 'change', scope, source: 'declared', ...extra });
const plain = (path, extra = {}) => record(path, null, { format: null, ...extra });
const real = (path, scope) => record(path, scope, { source: 'diff' });
// the verdict and the reason of two sides, in both orders
const bothWays = (a, b) => [compareEdits(a, b), compareEdits(b, a)].map(({ verdict, reason }) => [verdict, reason]);
const twice = (...answer) => [answer, answer];

// ---- the edit record
for (const catalog of LAYOUTS) {
  test(`#1035 declaredEdits: the records of an issue's expected files, a scope only where one is declared (${catalog})`, () => {
    const text = `## Expected files\n- \`${catalog}\`: keys \`a.b\`, \`a.c\`\n- \`src/x.js\`: change it\n`;
    assert.deepEqual(declaredEdits(text), [record(catalog, ['a.b', 'a.c']), plain('src/x.js')]);
  });
}

test('#1035 declaredEdits: a catalog with no keys, or with keys written badly, has no scope', () => {
  for (const rest of [': texts', ': keys a.b', ': keys `a..b`', ': keys `a.*`']) {
    assert.deepEqual(declaredEdits(`## Expected files\n- \`${EN}\`${rest}\n`), [record(EN, null)], rest);
  }
});

test('#1035 diffEdits: the records of what a run changed; a catalog that could not be read has no scope', () => {
  assert.deepEqual(
    [
      diffEdits({ changedFiles: [EN, 'src/x.js'], changedKeys: { [EN]: ['a.b'] } }),
      diffEdits({ changedFiles: [EN], changedKeys: { [EN]: null } }),
      diffEdits({ changedFiles: [EN], changedKeys: null }),
    ],
    [[real(EN, ['a.b']), plain('src/x.js', { source: 'diff' })], [real(EN, null)], [real(EN, null)]],
  );
});

// ---- the comparator
for (const catalog of LAYOUTS) {
  test(`#1035 compareEdits: distinct keys of one catalog are independent, keys of one parent too (${catalog})`, () => {
    for (const [a, b] of [[['a.b'], ['c.d', 'e']], [['a.b'], ['a.c']], [['a.b'], ['a.bc']]]) {
      assert.deepEqual(bothWays([record(catalog, a)], [record(catalog, b)]), twice('independent', 'keys_disjoint'), `${a} / ${b}`);
    }
  });

  test(`#1035 compareEdits: an equal key, or a key and its parent, are a conflict (${catalog})`, () => {
    for (const [a, b] of [[['a.b'], ['a.b']], [['a.b'], ['a.b.c']], [['x', 'a'], ['y', 'a.b.c']]]) {
      assert.deepEqual(bothWays([record(catalog, a)], [record(catalog, b)]), twice('conflict', 'keys_overlap'), `${a} / ${b}`);
    }
  });
}

test('#1035 compareEdits: the answer carries the two records compared, in the order given', () => {
  const [a, b] = [record(EN, ['a.b']), record(EN, ['a.c'])];
  assert.deepEqual([compareEdits([a], [b]).edits, compareEdits([b], [a]).edits], [[a, b], [b, a]]);
});

test('#1035 compareEdits: a missing or malformed scope, or a catalog reached through its folder, is unknown', () => {
  for (const scope of [null, [], 'c.d', ['c..d'], ['c.*'], ['c.d', '']]) {
    assert.deepEqual(bothWays([record(EN, ['a.b'])], [record(EN, scope)]), twice('unknown', 'keys_missing'), JSON.stringify(scope));
  }
  assert.deepEqual(bothWays([record(EN, ['a.b'])], [plain('packages/shared/i18n/')]), twice('unknown', 'keys_missing'));
});

test('#1035 compareEdits: a file with no format, or with one nobody registered, is unknown', () => {
  const other = (scope) => record('docs/guide.txt', scope, { format: 'not-registered' });
  assert.deepEqual(
    [bothWays([plain('src/x.js')], [plain('src/x.js')]), bothWays([other(['a'])], [other(['b'])])],
    [twice('unknown', 'unsupported_format'), twice('unknown', 'unsupported_format')],
  );
});

test('#1035 compareEdits: a running side is compared by its declared keys only while they cover what its run changed', () => {
  const next = [record(EN, ['c.d'])];
  const declared = record(EN, ['a.b']);
  assert.deepEqual(bothWays([declared, real(EN, ['a.b', 'a.b.c'])], next), twice('independent', 'keys_disjoint'));
  const unproven = {
    'another key changed': [declared, real(EN, ['a.b', 'x.y'])],
    'the keys cannot be read': [declared, real(EN, null)],
    'the catalog was never listed': [real(EN, ['x.y'])],
  };
  for (const [why, side] of Object.entries(unproven)) assert.deepEqual(bothWays(side, next), twice('unknown', 'keys_undeclared'), why);
});

test('#1035 compareEdits: with a different problem on each side, the reason is the same in both orders', () => {
  const undeclared = [record(EN, ['a.b']), real(EN, ['x.y'])];
  assert.deepEqual(
    [bothWays(undeclared, [record(EN, null)]), bothWays(undeclared, [record(EN, ['a.b'])])],
    [twice('unknown', 'keys_undeclared'), twice('unknown', 'keys_undeclared')],
  );
});
