// #698 an issue's `## Expected files` is read however it is written (plain lines, numbered lists, several paths a line,
// no backticks), and the repository's issue forms ask for the files ("Files you think will change").
// Acceptance tests, written before the code.
// Seams: parseExpectedFiles (packages/engine/engine/expected-files.js, pure) and the issue forms under
// .github/ISSUE_TEMPLATE (read with js-yaml, rendered the way GitHub writes a form's answer into the issue:
// `### <label>` then the text).
// The module is required inside each test, as the other tests of this folder do for a changing module.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const parse = (text) => require('../../engine/expected-files').parseExpectedFiles(text);
const root = path.join(__dirname, '..', '..', '..', '..');

const section = (...lines) => ['Some context.', '', '## Expected files', '', ...lines, '', '## Tasks', '', '- [ ] touch `src/not-expected.js`', ''].join('\n');

test('#698 plain list lines without backticks are read like the canonical form', () => {
  assert.deepEqual(parse(section(
    '- packages/engine/engine/expected-files.js',
    '- packages/engine/domains/roadmap/roadmap.js: the schedule',
  )), ['packages/engine/engine/expected-files.js', 'packages/engine/domains/roadmap/roadmap.js']);
});

test('#698 bare lines that are paths, with no list marker, are read', () => {
  assert.deepEqual(parse(section(
    'packages/engine/engine/expected-files.js',
    'packages/engine/domains/backlog/backlog.js',
  )), ['packages/engine/engine/expected-files.js', 'packages/engine/domains/backlog/backlog.js']);
});

test('#698 a numbered list without backticks is read', () => {
  assert.deepEqual(parse(section(
    '1. src/a.js',
    '2) lib/b.js (new)',
  )), ['src/a.js', 'lib/b.js']);
});

test('#698 several paths on one line without backticks are all read', () => {
  assert.deepEqual(parse(section('- src/a.js, src/b.js and lib/c.js')), ['src/a.js', 'src/b.js', 'lib/c.js']);
});

test('#698 prose lines in the section are not paths', () => {
  assert.deepEqual(parse(section(
    'The files below are a guess.',
    '- the roadmap screen and its tests',
    '- src/a.js',
  )), ['src/a.js']);
});

test('#698 a path written as file.js:123 is read without its line number', () => {
  assert.deepEqual(parse(section('- packages/engine/engine/affected-tests.js:878', '- `src/b.js:12`')), [
    'packages/engine/engine/affected-tests.js',
    'src/b.js',
  ]);
});

test('#698 the canonical form reads as before', () => {
  assert.deepEqual(parse(section('- `src/a.js`: the code', '- `docs/readme/` (new): a section')), ['src/a.js', 'docs/readme/']);
});

// the forms' optional field, as GitHub writes its answer into the issue
for (const form of ['bug_report.yml', 'feature_request.yml']) {
  test(`#698 ${form} has an optional field asking for the files you think will change`, () => {
    const doc = yaml.load(fs.readFileSync(path.join(root, '.github', 'ISSUE_TEMPLATE', form), 'utf8'));
    const fields = (doc.body || []).filter((f) => f && f.attributes);
    const field = fields.find((f) => /files you think will change/i.test(`${f.attributes.label} ${f.attributes.description || ''}`));
    assert.ok(field, 'a field whose label or description says "Files you think will change"');
    assert.equal(field.type, 'textarea');
    assert.notEqual(field.validations?.required, true, 'the field is optional');
  });

  test(`#698 the answer of ${form}'s files field is read as the issue's Expected files`, () => {
    const doc = yaml.load(fs.readFileSync(path.join(root, '.github', 'ISSUE_TEMPLATE', form), 'utf8'));
    const field = (doc.body || []).find((f) => f && f.attributes && /files you think will change/i.test(`${f.attributes.label} ${f.attributes.description || ''}`));
    assert.ok(field, 'the files field exists');
    const body = ['### Problem', '', 'It breaks.', '', `### ${field.attributes.label}`, '', 'packages/engine/engine/expected-files.js', 'src/b.js', '', '### Alternatives', '', '_No response_', ''].join('\n');
    assert.deepEqual(parse(body), ['packages/engine/engine/expected-files.js', 'src/b.js']);
  });
}
