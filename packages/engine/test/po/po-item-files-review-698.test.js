// #698 review round: the reader of an issue's files shares the city's path rule (packages/shared/city-impact.js pathOf),
// a list item's continuation line never leads, and a local issue's Expected files are added to its body as it is when
// written (domains/po/po-item-files.js saveExpectedFiles).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathOf, expectedSection } = require('@craftorio/shared/city-impact');
const { expectedDocs, expectedEntries, parseExpectedFiles } = require('../../engine/expected-files');
const { saveExpectedFiles } = require('../../domains/po/po-item-files');
const { createLocalIssue, readLocalIssues, localSaveCommand } = require('../../domains/backlog/local-backlog');

const section = (...lines) => ['## Expected files', '', ...lines, '', '## Tasks', ''].join('\n');

test('#698 loose pathOf takes folders, patterns and root names; the strict one is unchanged', () => {
  assert.equal(pathOf('docs/', false, { loose: true }), 'docs/');
  assert.equal(pathOf('src/*.js', false, { loose: true }), 'src/*.js');
  assert.equal(pathOf('README.md,', false, { loose: true }), 'README.md');
  assert.equal(pathOf('e.g.', false, { loose: true }), null);
  assert.equal(pathOf('../', false, { loose: true }), null);
  assert.equal(pathOf('src/a.js:12:5', false, { loose: true }), 'src/a.js');
  assert.equal(pathOf('src/a.js#L12', false, { loose: true }), 'src/a.js');
  assert.equal(pathOf('docs/', false), null);
  assert.equal(pathOf('src/*.js', false), null);
  assert.equal(pathOf('README.md', false), null);
});

test('#698 a file:line:col mention and a markdown link are read like the city reads them', () => {
  assert.deepEqual(parseExpectedFiles(section('- src/a.js:12:5', '- [src/panel.js](https://example.com/o/r/blob/main/src/panel.js)')), ['src/a.js', 'src/panel.js']);
});

test('#698 an indented continuation line of an item never leads nor adds a bare word', () => {
  const text = section('- `src/a.js`: reads the cache', '  and the value `timeout` (see `docs/x.md`)', '- `src/b.js`');
  assert.deepEqual(parseExpectedFiles(text), ['src/a.js', 'docs/x.md', 'src/b.js']);
  assert.deepEqual(expectedEntries(text).filter((e) => e.lead).map((e) => e.path), ['src/a.js', 'src/b.js']);
  assert.deepEqual(expectedDocs(text), []);
});

test('#698 a line without a marker takes only what looks like a path', () => {
  assert.deepEqual(parseExpectedFiles(section('Mostly the `timeout` setting in `src/config.js`.')), ['src/config.js']);
});

test('#698 the city reads the forms\' `### Expected files` as the expected section, up to the next field', () => {
  assert.deepEqual(expectedSection('### Problem\n\nx\n\n### Expected files\n\nsrc/a.js\n\n### Alternatives\n\nsee `src/b.js`\n'), ['src/a.js']);
});

test('#698 a local issue gets its section added to its body as it is at the write', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-item-files-'));
  try {
    const issue = createLocalIssue(dir, 'p1', { title: 'Dull card', body: 'The card is dull.' });
    // the owner edits the issue while the Product Owner looks at the code
    await localSaveCommand({ dir, projectId: 'p1', number: issue.number, mode: 'replace', text: 'The card is dull and slow.' }).run();
    await saveExpectedFiles({ issue: { ...issue, local: true }, files: [{ path: 'src/card.js', isNew: false }], platform: 'github', repo: null, backlogDir: dir, projectId: 'p1' });
    const body = readLocalIssues(dir, 'p1').find((i) => i.number === issue.number).body;
    assert.match(body, /^The card is dull and slow\.\n\n## Expected files\n/);
    assert.deepEqual(parseExpectedFiles(body), ['src/card.js']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// a platform issue: gh replaced at the CLI boundary (`exec`), as platform-wire-351-cases.js does; the body file gh
// reads is captured during the call (it is removed right after)
function platformIssue(t, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'po-item-files-gh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const gh = (b) => ({ number: 12, title: 'Dull card', state: 'OPEN', labels: [], url: 'https://github.com/o/r/issues/12', author: { login: 'ana' }, assignees: [], body: b, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
  fs.writeFileSync(path.join(dir, 'p1.json'), JSON.stringify({ projectId: 'p1', platform: 'github', repo: 'https://github.com/o/r', issues: [{ number: 12, title: 'Dull card', body: 'an old copy', pullRequests: [] }] }));
  const state = { body, calls: [], written: [] };
  const exec = async (cli, args) => {
    state.calls.push([cli, ...args].join(' '));
    if (args.includes('view')) return JSON.stringify(gh(state.body));
    // the body replaced: `gh api --method PATCH -F body=@<file>` (#612)
    const field = args.find((a) => String(a).startsWith('body=@'));
    if (field) { state.body = fs.readFileSync(String(field).slice('body=@'.length), 'utf8'); state.written.push(state.body); }
    return '{}';
  };
  const save = () => saveExpectedFiles({ issue: { number: 12, body: 'an old copy' }, files: [{ path: 'src/card.js', isNew: false }, { path: 'src/card-theme.js', isNew: true }], platform: 'github', repo: 'https://github.com/o/r', backlogDir: dir, projectId: 'p1', exec });
  const cached = () => JSON.parse(fs.readFileSync(path.join(dir, 'p1.json'), 'utf8')).issues[0].body;
  return { state, save, cached };
}

test('#698 a platform issue is read again before the write: its current text is kept and the section added', async (t) => {
  const p = platformIssue(t, 'The card is dull, edited on GitHub.');
  await p.save();
  assert.equal(p.state.written.length, 1);
  const [body] = p.state.written;
  assert.match(body, /^The card is dull, edited on GitHub\.\n\n## Expected files\n/);
  assert.equal(body.includes('an old copy'), false, 'never the copy taken earlier');
  assert.deepEqual(expectedEntries(body).map((e) => [e.path, e.isNew]), [['src/card.js', false], ['src/card-theme.js', true]]);
  assert.equal(p.state.calls[0].includes('view'), true, 'read before the write');
});

test('#698 a platform issue that got its Expected files meanwhile is not written', async (t) => {
  const p = platformIssue(t, 'The card is dull.\n\n## Expected files\n\n- `src/other.js`\n');
  assert.equal(await p.save(), null);
  assert.deepEqual([p.state.written.length, p.state.calls.some((c) => c.includes('PATCH'))], [0, false]);
});

test('#698 after the write the backlog\'s cache holds the issue as the platform has it now', async (t) => {
  const p = platformIssue(t, 'The card is dull.');
  await p.save();
  assert.deepEqual(parseExpectedFiles(p.cached()), ['src/card.js', 'src/card-theme.js']);
  assert.match(p.cached(), /^The card is dull\./);
});
