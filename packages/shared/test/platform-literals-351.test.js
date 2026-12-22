// #351: the GitHub / GitLab differences live in the platform adapters (packages/shared/platforms/). This
// walks every source file (scripts/source-tree.js) for the platform ids in platform position ('github', 'gitlab', 'gh', 'gl' as a quoted
// literal) outside the adapters: a branch on the platform calls the adapter instead. EXCEPTIONS are
// the uses that are not a platform branch, with the most occurrences each file may keep; the list may
// only shrink (lower a ceiling or drop an entry, never raise or add one).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// the check command's rule platform-literals (#654) runs the same code
const { EXCEPTIONS, LITERAL, platformLiterals } = require('../../../scripts/platform-literals');

const ROOT = path.join(__dirname, '..', '..', '..');
const ADAPTERS = path.join(__dirname, '..', 'platforms');

test('the platform adapters exist: packages/shared/platforms/github.js and gitlab.js', () => {
  assert.equal(fs.existsSync(path.join(ADAPTERS, 'github.js')), true);
  assert.equal(fs.existsSync(path.join(ADAPTERS, 'gitlab.js')), true);
});

test('no \'github\' / \'gitlab\' / \'gh\' / \'gl\' literal in the sources outside the platform adapters (listed exceptions only)', () => {
  const offenders = [];
  for (const [file, lines] of Object.entries(platformLiterals(ROOT))) {
    const allowed = EXCEPTIONS[file] || 0;
    if (lines.length > allowed) offenders.push(...lines.map((l) => l.text));
  }
  assert.deepEqual(offenders, []);
});

test('the literal check sees a platform branch (the check is not blind)', () => {
  const line = "if (platform === 'gitlab') return { cli: 'glab' };";
  assert.deepEqual(line.match(LITERAL), ["'gitlab'"]);
  assert.deepEqual("t.platform === 'gh'".match(LITERAL), ["'gh'"]);
  assert.equal("const cli = 'glab'; const host = 'github.com';".match(LITERAL), null);
});

test('every listed exception is still a source file', () => {
  const missing = Object.keys(EXCEPTIONS).filter((f) => !fs.existsSync(path.join(ROOT, ...f.split('/'))));
  assert.deepEqual(missing, []);
});
