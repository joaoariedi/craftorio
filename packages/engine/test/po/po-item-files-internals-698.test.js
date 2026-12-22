// #698 the Product Owner's guess of an item's files (domains/po/po-item-files.js): the answer kept, the section written
// back into the issue, read again like any other issue's, and no model call for a simulated item.
const test = require('node:test');
const assert = require('node:assert/strict');
const { answeredFiles, askItemFiles, expectedFilesBody } = require('../../domains/po/po-item-files');
const { expectedEntries, parseExpectedFiles } = require('../../engine/expected-files');

test('#698 the answer keeps repository paths once, new ones marked, never an absolute or parent path', () => {
  assert.deepEqual(answeredFiles({ files: [{ path: './src/a.js' }, { path: 'src/a.js' }, { path: 'src\\b.js', new: true }, { path: '/etc/x' }, { path: '../x.js' }, { path: 'a b.js' }, { path: '' }] }), [
    { path: 'src/a.js', isNew: false },
    { path: 'src/b.js', isNew: true },
  ]);
  assert.deepEqual(answeredFiles(null), []);
});

test('#698 the written section keeps the body and is read back as the issue\'s Expected files', () => {
  const body = expectedFilesBody('The card is dull.\r\n', [{ path: 'src/panel.js', isNew: false }, { path: 'src/panel-header.js', isNew: true }]);
  assert.match(body, /^The card is dull\.\n\n## Expected files\n/);
  assert.deepEqual(expectedEntries(body).map((e) => [e.path, e.isNew]), [['src/panel.js', false], ['src/panel-header.js', true]]);
  assert.deepEqual(parseExpectedFiles(expectedFilesBody('', [{ path: 'docs/', isNew: false }])), ['docs/']);
});

test('#698 a simulated item asks nothing', async () => {
  assert.equal(await askItemFiles({ issues: [{ number: 1, body: 'x' }], mock: true }), null);
});
