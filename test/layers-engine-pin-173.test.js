// Characterization of scripts/layers.js and scripts/check.js before the engine module map (#173):
// the areas engine files fall in today, the require graph read from a fixture tree (relative and
// workspace-package requires, lazy ones, comments, index.js, non-.js targets), the problems
// checkLayers reports for the engine's folders and their order, the CLI's output, and how
// runChecks runs its rules. Pins what the code does now, not what the modules rule will add.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const layers = () => require('../scripts/layers.js');
const check = () => require('../scripts/check.js');

// A fixture repository: a root package.json with the workspaces, the engine and shared packages,
// then `files` (path from the root, with /) on top.
function tree(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layers-pin-173-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const all = {
    'package.json': JSON.stringify({ name: 'fixture', workspaces: ['packages/*'] }),
    'packages/engine/package.json': JSON.stringify({ name: '@craftorio/engine' }),
    'packages/shared/package.json': JSON.stringify({ name: '@craftorio/shared' }),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    const abs = path.join(dir, ...file.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
  return dir;
}

const kinds = (problems) => problems.map((p) => `${p.kind} ${p.file}:${p.line}`);

test('#173 pin: areaOf for the engine folders the module map will split', () => {
  const { areaOf } = layers();
  const cases = {
    'packages/engine/engine/workflow.js': 'engine',
    'packages/engine/engine/run/field-rules.js': 'engine',
    'packages/engine/engine/run/load.js': 'engine',
    'packages/engine/domains/run/run-owner.js': 'utility',
    'packages/engine/domains/run/run.js': 'root',
    'packages/engine/domains/supervisor/supervisor.js': 'root',
    'packages/engine/domains/workspace/settings.js': 'utility',
    'packages/engine/domains/workspace/workspace.js': 'root',
    'packages/engine/service/fronts.js': 'service',
    'packages/engine/server/index.js': 'server',
    'packages/engine/control/index.js': 'server',
    'packages/engine/bin/x.js': 'server',
    'packages/engine/fronts/build/channels/x.js': 'front-engine:build',
    'packages/shared/i18n.js': 'shared',
  };
  for (const [file, area] of Object.entries(cases)) assert.equal(areaOf(file), area, file);
  const none = [
    'packages/engine/test/x.test.js',
    'packages/engine/features/x.js',
    'packages/engine/index.js',
    'packages/engine/fronts/build',
    'packages/engine/fronts/no-such-front/x.js',
    'packages/engine/elsewhere/x.js',
    'packages/contract/index.js',
    'scripts/layers.js',
  ];
  for (const file of none) assert.equal(areaOf(file) === null, true, file);
});

// #661: what the module exports, how many frozen exceptions are left and how long the live list is are not a test;
// what the rule refuses is (the cases below), and a stale exception is a finding of the rule itself.
test('#173 pin: the areas keep their directions', () => {
  const mod = layers();
  assert.deepEqual(mod.AREAS.engine.may, ['engine', 'utility', 'shared']);
  assert.deepEqual(mod.AREAS.root.may, ['root', 'engine', 'utility', 'shared']);
  assert.deepEqual(mod.AREAS.utility.may, ['utility', 'shared']);
  assert.deepEqual(mod.AREAS.service.may, ['service', 'root', 'engine', 'utility', 'shared']);
  assert.deepEqual(mod.AREAS.server.may, ['server', 'service', 'root', 'utility', 'shared']);
});

test('#173 pin: requireGraph reads relative and package requires, lazy ones, index.js; skips comments, npm packages, missing and non-.js targets, and tests', (t) => {
  const { requireGraph } = layers();
  const dir = tree(t, {
    'packages/engine/domains/a/a.js': [
      "const b = require('../b/b');",
      "const s = require('@craftorio/shared/zz-s');",
      '// const no = require(\'../b/b\');',
      "const yaml = require('js-yaml');",
      "const gone = require('./missing');",
      "const data = require('./data.json');",
      'function later() {',
      "  return require( '../../engine/zz-e' );",
      '}',
      "const idx = require('../c');",
      'const tpl = require(`../b/b`);',
      'module.exports = { b, s, yaml, gone, data, later, idx, tpl };',
      '',
    ].join('\n'),
    'packages/engine/domains/a/data.json': '{}',
    'packages/engine/domains/b/b.js': "module.exports = require('@craftorio/engine/engine/zz-e');\n",
    'packages/engine/domains/c/index.js': 'module.exports = {};\n',
    'packages/engine/engine/zz-e.js': "module.exports = require(\"../../shared/zz-s.js\");\n",
    'packages/engine/test/zz.test.js': "require('../domains/a/a');\n",
    'packages/engine/features/zz.js': "require('../domains/a/a');\n",
    'packages/shared/zz-s.js': 'module.exports = {};\n',
  });
  assert.deepEqual(requireGraph(dir).map((e) => `${e.from}:${e.line} -> ${e.to}`), [
    'packages/engine/domains/a/a.js:1 -> packages/engine/domains/b/b.js',
    'packages/engine/domains/a/a.js:2 -> packages/shared/zz-s.js',
    'packages/engine/domains/a/a.js:8 -> packages/engine/engine/zz-e.js',
    'packages/engine/domains/a/a.js:10 -> packages/engine/domains/c/index.js',
    'packages/engine/domains/b/b.js:1 -> packages/engine/engine/zz-e.js',
    'packages/engine/engine/zz-e.js:1 -> packages/shared/zz-s.js',
  ]);
});

test('#173 pin: checkLayers between the engine\'s folders: what passes, what fails, in which order', (t) => {
  const { checkLayers } = layers();
  const dir = tree(t, {
    // root -> root across domain folders, root -> engine, engine -> utility, service -> root: allowed today
    'packages/engine/domains/backlog/backlog.js': "const r = require('../roadmap/roadmap');\nconst e = require('../../engine/zz-e');\nmodule.exports = { r, e };\n",
    'packages/engine/domains/roadmap/roadmap.js': 'module.exports = {};\n',
    'packages/engine/domains/run/run-owner.js': "module.exports = require('../workspace/settings');\n",
    'packages/engine/domains/workspace/settings.js': 'module.exports = {};\n',
    'packages/engine/engine/zz-e.js': "const o = require('../domains/run/run-owner');\nfunction later() {\n  return require('../domains/roadmap/roadmap');\n}\nmodule.exports = { o, later };\n",
    'packages/engine/service/zz-svc.js': "module.exports = require('../domains/backlog/backlog');\n",
    // forbidden: utility -> root, server -> engine, service -> server
    'packages/engine/domains/workspace/state-file.js': "module.exports = require('../backlog/backlog');\n",
    'packages/engine/server/zz-srv.js': "\nmodule.exports = require('../engine/zz-e');\n",
    'packages/engine/service/zz-up.js': "module.exports = require('../server/zz-srv');\n",
  });
  const problems = checkLayers({ root: dir, exceptions: [] });
  assert.deepEqual(kinds(problems), [
    'forbidden packages/engine/domains/workspace/state-file.js:1',
    'forbidden packages/engine/engine/zz-e.js:3',
    'forbidden packages/engine/server/zz-srv.js:2',
    'forbidden packages/engine/service/zz-up.js:1',
  ]);
  assert.equal(problems[0].message, 'packages/engine/domains/workspace/state-file.js:1 requires packages/engine/domains/backlog/backlog.js: the utility area may require only utility, shared, not the root area (scripts/layers.js; move the shared code down, or list the exception with its reason)');
  assert.equal(problems[1].message, 'packages/engine/engine/zz-e.js:3 requires packages/engine/domains/roadmap/roadmap.js: the engine area may require only engine, utility, shared, not the root area (scripts/layers.js; move the shared code down, or list the exception with its reason)');
  assert.match(problems[2].message, /the server area may require only server, service, root, utility, shared, not the engine area/);
  assert.match(problems[3].message, /the service area may require only service, root, engine, utility, shared, not the server area/);
});

test('#173 pin: an exception allows its require; stale exceptions and cycles follow the forbidden ones, with line 0 for a stale one', (t) => {
  const { checkLayers } = layers();
  const dir = tree(t, {
    'packages/engine/engine/zz-e.js': "module.exports = require('../domains/a/a');\n",
    'packages/engine/domains/a/a.js': "const b = require('../b/b');\nmodule.exports = { b };\n",
    'packages/engine/domains/b/b.js': "\nfunction a() { return require('../a/a'); }\nmodule.exports = { a };\n",
    'packages/engine/domains/self/self.js': "module.exports = () => require('./self');\n",
    'packages/engine/service/zz-up.js': "module.exports = require('../server/zz-srv');\n",
    'packages/engine/server/zz-srv.js': 'module.exports = {};\n',
  });
  const exceptions = [
    { from: 'packages/engine/engine/zz-e.js', to: 'packages/engine/domains/a/a.js', reason: 'fixture' },
    { from: 'packages/engine/engine/zz-e.js', to: 'packages/engine/domains/gone/gone.js', reason: 'fixture' },
  ];
  const problems = checkLayers({ root: dir, exceptions });
  assert.deepEqual(kinds(problems), [
    'forbidden packages/engine/service/zz-up.js:1',
    'leave-list packages/engine/engine/zz-e.js:0',
    'cycle packages/engine/domains/a/a.js:1',
    'cycle packages/engine/domains/self/self.js:1',
  ]);
  assert.equal(problems[1].message, 'packages/engine/engine/zz-e.js -> packages/engine/domains/gone/gone.js is listed in EXCEPTIONS of scripts/layers.js but no such require is left: remove it from the list');
  assert.equal(problems[2].message, 'require cycle between packages/engine/domains/a/a.js, packages/engine/domains/b/b.js (lazy requires included): move what both use into a lower module');
  assert.equal(problems[3].message, 'require cycle between packages/engine/domains/self/self.js (lazy requires included): move what both use into a lower module');
});

test('#173 pin: with the default exceptions, a tree without their files reports each one as leave-list', (t) => {
  const { checkLayers, EXCEPTIONS } = layers();
  const dir = tree(t, { 'packages/shared/zz-s.js': 'module.exports = {};\n' });
  const problems = checkLayers({ root: dir });
  assert.equal(problems.length, EXCEPTIONS.length);
  assert.deepEqual([...new Set(problems.map((p) => p.kind))], ['leave-list']);
  assert.deepEqual(problems.map((p) => p.file), EXCEPTIONS.map((x) => x.from));
});

test('#173 pin: check.js runs its rules in order, layers second, each finding prefixed with the rule', async (t) => {
  const { RULES, runChecks } = check();
  const names = RULES.map(([name]) => name);
  const expected = ['lint:lists', 'layers', 'file-size', 'code-health', 'decisions', 'docs', 'oracle-capabilities', 'workflows', 'test-fixtures', 'generated', 'e2e-suites', 'e2e-budget', 'typecheck'];
  // the current rules keep their relative order (a new rule may slot in between)
  assert.deepEqual(names.filter((n) => expected.includes(n)), expected);
  assert.equal(names[0], 'lint:lists');
  assert.equal(names[1], 'layers');

  const dir = tree(t, {
    'packages/engine/engine/zz-e.js': "module.exports = require('../domains/a/a');\n",
    'packages/engine/domains/a/a.js': 'module.exports = {};\n',
  });
  const layersRule = RULES.find(([name]) => name === 'layers')[1];
  const messages = await layersRule(dir);
  assert.equal(messages.includes('packages/engine/engine/zz-e.js:1 requires packages/engine/domains/a/a.js: the engine area may require only engine, utility, shared, not the root area (scripts/layers.js; move the shared code down, or list the exception with its reason)'), true);

  const lines = await runChecks(dir, [
    ['one', () => ['a', 'b']],
    ['two', async () => []],
    ['boom', () => { throw new Error('broken rule'); }],
    ['three', async (root) => [root === dir ? 'got the root' : 'wrong root']],
  ]);
  assert.deepEqual(lines, ['one: a', 'one: b', 'boom: the check failed to run: broken rule', 'three: got the root']);
  assert.deepEqual(await runChecks(dir, []), []);
});
