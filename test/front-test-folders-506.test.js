// #506 new front tests go in their module's test folder: `npm run check` (scripts/check.js, rule
// front-test-folders) fails for a new front test file outside a module's test folder
// (fronts/<front>/test/<suite>/, <suite> the part after the slash of a module of fronts/modules.json),
// naming the folder it belongs to. The front tests outside a module's folder today are frozen in a
// ratchet list (it may only shrink), so the repository's own tests pass. No module map: nothing to check.
// The test writer's instructions (the unit-test-writer-js skill, docs/agents/testing) say where a front
// test goes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..');
const RULE = 'front-test-folders';

// the rule as `npm run check` runs it: [message]
async function runRule(root) {
  const { RULES } = require('../scripts/check');
  const rule = RULES.find(([name]) => name === RULE);
  assert.ok(rule, `npm run check has a "${RULE}" rule`);
  return rule[1](root);
}

const MAP = {
  about: 'test map',
  screen_layer: 4,
  modules: {
    'build/backlog': { layer: 4, files: ['fronts/build/views/backlog/**'], tests: 'fronts/build/test/backlog', globals: [], channels: [] },
    'build/roadmap': { layer: 4, files: ['fronts/build/views/roadmap/**'], tests: 'fronts/build/test/roadmap', globals: [], channels: [] },
  },
};

// a checkout with the build front, its module map (unless `map: false`) and `files`
function tree(t, files, { map = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'front-test-folders-506-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  write('package.json', JSON.stringify({ name: 'x', private: true, workspaces: ['fronts/*'] }));
  write('fronts/build/package.json', JSON.stringify({ name: '@craftorio/front-build', private: true }));
  write('fronts/build/views/backlog/backlog.js', '// view\n');
  write('fronts/build/views/roadmap/roadmap.js', '// view\n');
  if (map) write('fronts/modules.json', JSON.stringify(MAP, null, 2));
  for (const file of files) write(file, '// test\n');
  return dir;
}

test('a new front test at the root of the front tests fails, naming the file and the module folder it belongs in', async (t) => {
  const file = 'fronts/build/test/brand-new-506.test.js';
  const found = (await runRule(tree(t, [file]))).filter((m) => m.includes(file));
  assert.equal(found.length, 1);
  // names a module test folder of that front (fronts/build/test/<suite>/), not only the file
  assert.match(found[0], /fronts\/build\/test\/(<suite>|backlog|roadmap)\//);
});

test('a new front test in a folder that is no module fails too', async (t) => {
  const file = 'fronts/build/test/misc-506/brand-new.test.js';
  const found = (await runRule(tree(t, [file]))).filter((m) => m.includes(file));
  assert.equal(found.length, 1);
});

test('a new front test in its module test folder passes', async (t) => {
  const dir = tree(t, [
    'fronts/build/test/backlog/brand-new-506.test.js',
    'fronts/build/test/roadmap/another-506.test.js',
  ]);
  assert.deepEqual(await runRule(dir), []);
});

test('a checkout without the front module map has nothing to check', async (t) => {
  const dir = tree(t, ['fronts/build/test/brand-new-506.test.js'], { map: false });
  assert.deepEqual(await runRule(dir), []);
});

test('the front tests outside a module folder today are frozen in the ratchet list: the repository passes', async () => {
  // e.g. fronts/build/test/backlog/backlog-epics.test.js sits at the root of the build tests today
  assert.equal(fs.existsSync(path.join(REPO, 'fronts/build/test/backlog/backlog-epics.test.js')), true);
  assert.deepEqual(await runRule(REPO), []);
});

test('the test writer is told where a front test goes', () => {
  const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
  const docsDir = path.join(REPO, 'docs/agents/testing');
  const docs = [read('docs/agents/testing.md'),
    ...fs.readdirSync(docsDir).filter((f) => f.endsWith('.md')).map((f) => read(`docs/agents/testing/${f}`))].join('\n');
  const where = /fronts\/<front>\/test\/<suite>\//;
  // #580: the skills point at the project's placement doc; the front folder is this repository's rule, in its docs
  assert.match(read('skills/unit-test-writer-js/SKILL.md'), /placement doc/);
  assert.match(docs, where);
});
