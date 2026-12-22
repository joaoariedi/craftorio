// #698 an issue without an `## Expected files` section is scheduled from the paths it names anywhere in its text
// ("Where"/"Files" sections, code spans, plain lines that are paths, `file.js:123` mentions), only the paths that exist
// on the base (or that are marked new); an issue that names no path asks "Which files will this change?" instead of
// waiting with nothing to compare.
// Acceptance tests, written before the code.
// Seams: checkItemFiles (packages/engine/domains/roadmap/roadmap-files.js) over a real throwaway git repository
// (worktree-helpers.js), as roadmap-files-640.test.js drives it, and filesHold (roadmap-schedule.js) with the item's
// checked file map, as the service's startHold does.
// The interface this test assumes beyond #640's { files, changes, review }: a `question` on the result when the item
// names no path at all (its text, or its `text` field, says "Which files will this change?"); none when it names one.
// The modules are required inside each test: before the code exists each test fails on its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { git, scratch } = require('../worktree-helpers');

const check = (...args) => require('../../domains/roadmap/roadmap-files').checkItemFiles(...args);
const hold = (...args) => require('../../domains/roadmap/roadmap-schedule').filesHold(...args);

function repoWith(t, ...files) {
  const repo = scratch(t, 'anywhere');
  git(repo, 'init', '-q', '-b', 'main');
  for (const f of ['README.md', ...files]) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), `${f}\n`);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  return repo;
}

const FILES = ['packages/engine/engine/affected-tests.js', 'packages/engine/engine/filtered-command.js', 'src/panel.js', 'src/other.js'];
const item = (number, body) => ({ id: `i${number}`, number, title: `Issue ${number}`, status: 'planned', body });
const sorted = (list) => [...list].sort();
const questionText = (q) => String(q && typeof q === 'object' ? q.text ?? q.question ?? '' : q ?? '');

// #684's shape: an outside user's report naming its files under "Where", no Expected files section
const report684 = [
  '## What happens',
  '',
  'The affected tests are filtered twice and a test file is left out.',
  '',
  '## Where',
  '',
  '- `packages/engine/engine/affected-tests.js` around lines 878–883',
  '- packages/engine/engine/filtered-command.js',
  '',
  '## Steps to reproduce',
  '',
  '1. Run a feature run with unit tests on.',
  '',
].join('\n');

test('#698 #684: the paths named under "Where" become the item\'s files when there is no Expected files section', async (t) => {
  const repo = repoWith(t, ...FILES);
  const got = await check(item(684, report684), { repo, base: 'main' });
  assert.deepEqual(sorted(got.files), ['packages/engine/engine/affected-tests.js', 'packages/engine/engine/filtered-command.js']);
  assert.deepEqual(got.review, []);
  assert.equal(got.question, undefined, 'an item that names its files asks nothing');
});

test('#698 #684: two such items naming the same file are scheduled one after the other', async (t) => {
  const repo = repoWith(t, ...FILES);
  const a = item(684, report684);
  const b = item(700, 'The command filter drops a flag.\n\nSee packages/engine/engine/filtered-command.js:40 for the cause.\n');
  const c = item(701, 'The panel is too wide.\n\n## Files\n\nsrc/panel.js\n');
  a.fileMap = await check(a, { repo, base: 'main' });
  b.fileMap = await check(b, { repo, base: 'main' });
  c.fileMap = await check(c, { repo, base: 'main' });
  assert.match(hold(b, [a]), /#684/, 'b waits for #684: both change filtered-command.js');
  assert.match(hold(b, [a]), /filtered-command\.js/);
  assert.equal(hold(c, [a]), '', 'c shares no file with #684 and starts beside it');
});

test('#698 a file.js:123 mention and a code span in prose are read, without the line number', async (t) => {
  const repo = repoWith(t, ...FILES);
  const body = 'The crash is at packages/engine/engine/affected-tests.js:880, called from `src/panel.js`.\n';
  const got = await check(item(702, body), { repo, base: 'main' });
  assert.deepEqual(sorted(got.files), ['packages/engine/engine/affected-tests.js', 'src/panel.js']);
});

test('#698 plain lines that are paths, without backticks, are read from the text', async (t) => {
  const repo = repoWith(t, ...FILES);
  const body = ['Move the panel helpers.', '', 'src/panel.js', 'src/other.js', ''].join('\n');
  const got = await check(item(685, body), { repo, base: 'main' });
  assert.deepEqual(sorted(got.files), ['src/other.js', 'src/panel.js']);
});

test('#698 a path named in the text that does not exist on the base is not taken, nor sent to review', async (t) => {
  const repo = repoWith(t, ...FILES);
  const body = 'Fix `src/panel.js`; the old `src/ghost.js` and lib/missing.js are gone.\n';
  const got = await check(item(703, body), { repo, base: 'main' });
  assert.deepEqual(got.files, ['src/panel.js']);
  assert.deepEqual(got.review, [], 'a path the text only mentions is not an expected file to review');
});

test('#698 a path marked new in the text counts although it does not exist yet', async (t) => {
  const repo = repoWith(t, ...FILES);
  const body = 'Split the panel: `src/panel.js` and `src/panel-header.js` (new).\n';
  const got = await check(item(704, body), { repo, base: 'main' });
  assert.deepEqual(sorted(got.files), ['src/panel-header.js', 'src/panel.js']);
});

test('#698 an item that names no path anywhere asks "Which files will this change?" instead of waiting silently', async (t) => {
  const repo = repoWith(t, ...FILES);
  const body = 'The roadmap card should be greener.\n\n## Why\n\nIt looks dull.\n';
  const got = await check(item(705, body), { repo, base: 'main' });
  assert.deepEqual(got.files, []);
  assert.match(questionText(got.question), /Which files will this change\?/);
});

test('#698 an Expected files section still wins over the paths named elsewhere in the text', async (t) => {
  const repo = repoWith(t, ...FILES);
  const body = 'See `src/other.js` for context.\n\n## Expected files\n\n- `src/panel.js`\n';
  const got = await check(item(706, body), { repo, base: 'main' });
  assert.deepEqual(got.files, ['src/panel.js']);
  assert.equal(got.question, undefined);
});
