// #647 the Roadmap reads every path of an issue's Expected files, not only the first of each line.
// Regression test, written before the fix: parseExpectedFiles (packages/engine/engine/expected-files.js) took the first
// backticked path of each list item and dropped the others, so #613 (its folder engine/run/ second on a line) and #621
// (engine/run/transitions.js second on a line) ran side by side and their branches conflicted in transitions.js.
// Seams: parseExpectedFiles (pure) and roadmap-schedule.js filesWait / scheduleOrder (pure), as
// roadmap-schedule-files-640.test.js drives them.
const test = require('node:test');
const assert = require('node:assert/strict');

const { parseExpectedFiles } = require('../../engine/expected-files');
const { filesWait, scheduleOrder } = require('../../domains/roadmap/roadmap-schedule');

const expected = (...lines) => ['Some context.', '', '## Expected files', '', ...lines, '', '## Tasks', '', '- [ ] touch `src/not-expected.js`', ''].join('\n');

// the shape of #613's and #621's lists: the shared place is the second path of a line
const issue613 = {
  number: 613,
  body: expected(
    '- `packages/engine/engine/run/machine-steps.js`, `packages/engine/engine/run/`: the steps and their helpers',
    '- `packages/engine/test/run-steps/`: tests',
  ),
};
const issue621 = {
  number: 621,
  body: expected(
    '- `packages/engine/engine/run/engine-run.js` and `packages/engine/engine/run/transitions.js`: how a run ends',
    '- `packages/engine/test/run-kernel/`: tests',
  ),
};

test('#647 parseExpectedFiles reads every path of a line: files, folders and patterns, in any position', () => {
  assert.deepEqual(parseExpectedFiles(issue621.body), [
    'packages/engine/engine/run/engine-run.js',
    'packages/engine/engine/run/transitions.js',
    'packages/engine/test/run-kernel/',
  ]);
  assert.deepEqual(parseExpectedFiles(expected('- the screen (`fronts/desktop/src/roadmap.js`, `fronts/desktop/src/cards/*.js`) and `docs/agents/renderer.md`')), [
    'fronts/desktop/src/roadmap.js',
    'fronts/desktop/src/cards/*.js',
    'docs/agents/renderer.md',
  ]);
});

test('#647 parseExpectedFiles: one path a line reads as before', () => {
  assert.deepEqual(parseExpectedFiles(expected('- `src/a.js`: the code', '- `README.md`: a line', '- `docs/readme/` (new): a section')), [
    'src/a.js',
    'README.md',
    'docs/readme/',
  ]);
});

test('#647 parseExpectedFiles leaves out what is not a path: a bare name beside its folder, a command, a function, a setting', () => {
  assert.deepEqual(parseExpectedFiles(expected(
    '- `packages/engine/engine/` (e.g. `expected-files.js`, new): read the section',
    '- `workflows/feature.yaml`: run `npm test -w packages/engine`, call `parseExpectedFiles()`, read `allowSharedFiles`',
  )), ['packages/engine/engine/', 'workflows/feature.yaml']);
});

test('#647 #613 and #621: a folder second on a line and a file inside it second on another make one wait for the other', () => {
  const wait = filesWait(issue621, [issue613]);
  assert.equal(wait && wait.waitsFor, 613, 'transitions.js is under the engine/run/ folder #613 lists');
  const { waves } = scheduleOrder([issue613, issue621]);
  assert.deepEqual(waves, [[613], [621]]);
});

test('#647 a line with a path and a command: the path counts, the command does not', () => {
  assert.deepEqual(parseExpectedFiles(expected('- `scripts/smoke.js` (check it with `npx electron scripts/smoke.js out.png`), `scripts/lib/`')), [
    'scripts/smoke.js',
    'scripts/lib/',
  ]);
});

test('#647 the docs check asks for no more docs than before: a doc further on a line is context, not a doc to write', () => {
  const { checkExpectedDocs, expectedDocs } = require('../../engine/expected-files');
  const text = expected('- `src/app.js`: the code, as `docs/agents/engine.md` says', '- `README.md`: a line, see `docs/readme/`');
  assert.deepEqual(parseExpectedFiles(text), ['src/app.js', 'docs/agents/engine.md', 'README.md', 'docs/readme/']);
  assert.deepEqual(expectedDocs(text), ['README.md']);
  const r = checkExpectedDocs({ text, changed: ['src/app.js'] });
  assert.deepEqual([r.status, r.expected], ['missing', ['README.md']]);
});

test('#647 a folder written without its slash meets a file inside it', () => {
  const a = { number: 1, body: expected('- `src/a.js`, `packages/engine/engine/run`: the run') };
  const b = { number: 2, body: expected('- `packages/engine/engine/run/transitions.js`: how a run ends') };
  assert.equal(filesWait(b, [a])?.waitsFor, 1);
  const c = { number: 3, body: expected('- `packages/engine/engine/run-state.js`: not inside it') };
  assert.equal(filesWait(c, [a]), null);
});

test('#647 a pattern and a file it matches are the same place for the Roadmap', () => {
  const a = { number: 1, body: expected('- `src/a.js`, `packages/engine/engine/run/*.js`: the run') };
  const b = { number: 2, body: expected('- `packages/engine/engine/run/transitions.js`: how a run ends') };
  const wait = filesWait(b, [a]);
  assert.equal(wait && wait.waitsFor, 1);
});

// ---- #618 the translation keys a catalog's line declares
const { changedCatalogKeys, declaredKeys, isCatalog } = require('../../engine/expected-files');
const EN = 'packages/shared/i18n/en.json';
const PT = 'packages/shared/i18n/pt-BR.json';
const keysOf = (...lines) => declaredKeys(expected(...lines));

test('#618 declaredKeys: every path of the line gets its keys; a final period, a remark after a semicolon and a line that goes on are fine', () => {
  const lines = [
    `- \`${EN}\`, \`${PT}\`: keys \`a.b\`, \`a.c\``,
    `- \`${EN}\` and \`${PT}\` (new): keys \`a.b\`, \`a.c\`.`,
    `- \`${EN}\`, \`${PT}\`: keys \`a.b\`, \`a.c\`; the row's menu`,
    `- \`${EN}\`, \`${PT}\`: keys \`a.b\`,\n  \`a.c\``,
  ];
  for (const line of lines) assert.deepEqual([...keysOf(line)], [[EN, ['a.b', 'a.c']], [PT, ['a.b', 'a.c']]], line);
});

test('#618 declaredKeys: keys on two lines of one catalog add up; a line of it without keys leaves the evidence incomplete', () => {
  const [one, two] = ['a.b', 'c.d'].map((k) => `- \`${EN}\`: keys \`${k}\``);
  assert.deepEqual(keysOf(one, two).get(EN), ['a.b', 'c.d']);
  for (const lines of [[one, `- \`${EN}\`: the texts`], [`- \`${EN}\`: the texts`, one]]) assert.equal(keysOf(...lines).get(EN), null);
});

test('#618 declaredKeys: an empty list, a wildcard, a malformed key or other text among the keys is incomplete', () => {
  const tails = [
    '', ': the texts', ': keys', ': keys.', ': keys a.b', ': keys `a.*`', ': keys `a.b`, `c.?`', ': keys `a..b`', ': keys `.a`', ': keys `a.`', ': keys `Save it`',
    ': keys `a.b`,', ': keys `a.b` and `a.c`', ': keys `a.b` (new), `a.c`', ': keys `a.b`, and others', ': keys `a.b`. Also `a.c`', ': keys `a.b`; and `a.c`', ': keys `a.b`; `a.c`',
    ': the texts: keys `a.b`', ': key `a.b`', ': keys `a.b`; generated by the build',
  ];
  for (const tail of tails) assert.equal(keysOf(`- \`${EN}\`${tail}`).get(EN), null, tail);
});

test('#618 a declared key is never read as a file of the issue', () => {
  assert.deepEqual(parseExpectedFiles(expected(`- \`${EN}\`, \`${PT}\`: keys \`settings.row_remove\`, \`settings.row_rename\``)), [EN, PT]);
});

test('#618 isCatalog: a .json file in a translations folder; never a lockfile, a changelog, a generated file, a pattern or a folder', () => {
  const yes = [EN, 'src/locales/en/common.json', 'locale/pt.json', 'app/translations/fr.json', 'lang/de.json'];
  const no = [
    'package.json', 'src/en.json', 'i18n.json', 'docs/i18n/en.md', 'i18n/index.js', 'i18n/package-lock.json', 'i18n/npm-shrinkwrap.json', 'i18n/packages.lock.json', 'i18n/CHANGELOG.json',
    'i18n/changelog.en.json', 'i18n/generated/en.json', 'i18n/en.generated.json', 'i18n/*.json', 'i18n/{en,pt}.json', 'i18n/',
  ];
  assert.deepEqual([yes.filter((p) => !isCatalog(p)), no.filter(isCatalog)], [[], []]);
});

test('#618 changedCatalogKeys: the keys added, changed and removed, flat or nested; a text that is no JSON object throws', () => {
  const before = { 'a.same': 'x', 'a.changed': 'x', 'a.removed': 'x', nested: { same: 1, changed: 1 } };
  const after = { nested: { changed: 2, same: 1, added: { one: 'n' } }, 'a.changed': 'y', 'a.same': 'x' };
  assert.deepEqual(changedCatalogKeys(JSON.stringify(before), JSON.stringify(after)), ['a.changed', 'a.removed', 'nested.added.one', 'nested.changed']);
  for (const bad of ['{ "a": ', '[]', 'null', '']) assert.throws(() => changedCatalogKeys('{}', bad), undefined, bad);
});

test('#618 a pattern meets the catalogs of its own folder, never JSON in another one; one without a folder keeps any depth', () => {
  const waits = (pattern, file) => filesWait({ number: 2, body: expected(`- \`${file}\`: keys \`a.b\``) }, [{ number: 1, body: expected(`- \`${pattern}\`: keys \`c.d\``) }]) !== null;
  assert.deepEqual([
    waits('packages/shared/i18n/*.json', EN),
    waits('packages/shared/i18n/*.json', 'fronts/build/i18n/en.json'),
    waits('packages/shared/i18n/*.json', 'packages/shared/package.json'),
    waits('packages/shared/i18n/', EN),
    waits('*.json', EN),
  ], [true, false, false, true, true]);
});
