// #609 namedPaths / missingNamed (packages/engine/engine/issue-contract.js): which files and folders a task names as
// its design or contract, where each is looked for, and what is never looked for (a path marked as new, a
// placeholder, the `## Expected files` section, a line that names no design or contract).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { missingNamed, namedPaths } = require('../../engine/issue-contract');

test('#609 namedPaths: a design placed in the documents repository is looked for there, one in the repository there', () => {
  const text = [
    'The design is in `assets/issues/question/` of the documents repository.',
    'The contract is `packages/contract/contract.json`.',
    'Create the component following the design in `assets/issues/card/design.html` of the docs repo.',
  ].join('\n');
  assert.deepEqual(namedPaths(text), [
    { path: 'assets/issues/question/', where: 'docs' },
    { path: 'packages/contract/contract.json', where: 'repo' },
    { path: 'assets/issues/card/design.html', where: 'docs' },
  ]);
});

test('#609 namedPaths: an issue that names no design or contract names nothing', () => {
  assert.deepEqual(namedPaths('Fix the crash in `packages/engine/engine/workflow.js` when a run stops.\nRun `npm test`.'), []);
});

test('#609 namedPaths: a path marked as new, a placeholder, a URL and the Expected files section are not looked for', () => {
  const text = [
    'The design goes in `assets/issues/new-one/design.html` (new) of the documents repository.',
    'Add the new file `assets/issues/other/` to the documents repository for the design.',
    'An issue names its design ("the design is in `assets/issues/<name>/` of the documents repository").',
    'The design: `https://example.com/design.png`.',
    '',
    '## Expected files',
    '',
    '- `packages/engine/domains/` (the documents repository)',
    '- `skills/design-system/SKILL.md` (the design)',
  ].join('\n');
  assert.deepEqual(namedPaths(text), []);
});

test('#609 namedPaths: where a "move … to", "rename … to" or "split … into" puts the design is not looked for; what it moves is', () => {
  const text = [
    'Move the design to `src/new/x.js`.',
    'Rename the contract `api/contract.json` to `api/contract-v2.json`.',
    'Split the design into `assets/issues/a/` and the docs repo keeps the rest.',
  ].join('\n');
  assert.deepEqual(namedPaths(text).map((n) => n.path), ['api/contract.json']);
});

test('#609 missingNamed: what is not on disk, with the folder it was looked for in; no documents repository, not looked for', (t) => {
  const docs = fs.mkdtempSync(path.join(os.tmpdir(), 'issue-contract-609-'));
  t.after(() => fs.rmSync(docs, { recursive: true, force: true }));
  fs.mkdirSync(path.join(docs, 'assets', 'issues', 'here'), { recursive: true });
  const text = 'The design is in `assets/issues/here/` and `assets/issues/gone/` of the documents repository.';
  assert.deepEqual(missingNamed({ text, docsRepo: docs, repo: '' }), [{ path: 'assets/issues/gone/', where: 'docs', kind: 'document', looked_in: docs }]);
  assert.deepEqual(missingNamed({ text, docsRepo: '', repo: docs }), []);
});
