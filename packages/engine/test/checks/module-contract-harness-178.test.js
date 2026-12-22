// #178 (step 6 of #172, acceptance tests written before the code): a contract test per engine module.
// Owner's decision (2026-11-29): the contract of a module is the JSDoc types of its entry file (the typed
// index.js of step 4, whose getters say `@returns {typeof import('./file').fn}`); no schema language, no .ts.
//
// Seams:
// - packages/engine/test/helpers/module-contract.js `checkContract({ entryFile, fixtures, allowance })`:
//   calls every export of the entry with its fixture's args, awaits a promise, and checks the result
//   against the export's declared return type (resolved through `typeof import`); resolves to
//   { problems: string[], missing: string[] } (missing: the exports with no fixture, sorted);
// - packages/engine/test/helpers/exports-without-contract.js: the shrinking allowance, an array of
//   { module, export, reason } (as test/service/contract/channels-without-fixture.js for the channels);
// - scripts/contract.js `moduleEntries(root?)`: { <module>: <entry path relative to the repository> }.
//
// Contract assumed for the developer:
// - fixtures: { <export>: { args: [...] } }; allowance: the export names of this module allowed without a
//   fixture. A problem names its export. An export with no fixture outside the allowance is a problem; an
//   allowed export that has a fixture is a problem too (it must leave the list); a fixture for a name the
//   entry does not export is a problem; an export that throws on its fixture is a problem, not a crash.
// - Every module with an entry has packages/engine/test/<module>/contract.test.js using the harness, unless
//   the allowance lists every one of its exports; the first five (workspace, platform, providers, project,
//   run) have theirs in this issue.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');
const ENGINE_TEST = path.join(__dirname, '..');
const harness = () => require('../helpers/module-contract');
const allowanceList = () => require('../helpers/exports-without-contract');
const contractScript = () => require(path.join(REPO_ROOT, 'scripts', 'contract.js'));
const moduleContracts = () => require(path.join(REPO_ROOT, 'scripts', 'module-contracts.js'));

const FIRST_FIVE = ['platform', 'project', 'providers', 'run', 'workspace'];

const tmp = (t, prefix) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};

// the implementation file, with its JSDoc types; `bodies` replaces a function's returned expression
function implementation({ readRun = '{ id, steps: 2, done: false }', loadRun = '{ id, status: \'done\' }', listRuns = "['a', 'b']", failRun = "{ id }" } = {}) {
  return [
    '// @ts-check',
    '/**',
    ' * @param {string} id',
    ' * @returns {{ id: string, steps: number, done: boolean }}',
    ' */',
    `function readRun(id) { return ${readRun}; }`,
    '/**',
    ' * @param {string} id',
    ' * @returns {Promise<{ id: string, status: string }>}',
    ' */',
    `async function loadRun(id) { return ${loadRun}; }`,
    '/** @returns {string[]} */',
    `function listRuns() { return ${listRuns}; }`,
    '/**',
    ' * @param {string} id',
    ' * @returns {{ id: string }}',
    ' */',
    `function failRun(id) { if (id === 'boom') throw new Error('boom'); return ${failRun}; }`,
    'module.exports = { readRun, loadRun, listRuns, failRun };',
    '',
  ].join('\n');
}

// an entry in the repository's style (#176): a getter per export, typed `typeof import`
const ENTRY = [
  '// @ts-check',
  'module.exports = {',
  '  /** @returns {typeof import(\'./read\').readRun} */',
  '  get readRun() { return require(\'./read\').readRun; },',
  '  /** @returns {typeof import(\'./read\').loadRun} */',
  '  get loadRun() { return require(\'./read\').loadRun; },',
  '  /** @returns {typeof import(\'./read\').listRuns} */',
  '  get listRuns() { return require(\'./read\').listRuns; },',
  '  /** @returns {typeof import(\'./read\').failRun} */',
  '  get failRun() { return require(\'./read\').failRun; },',
  '};',
  '',
].join('\n');

function moduleDir(t, bodies) {
  const dir = tmp(t, 'module-contract-178-');
  fs.writeFileSync(path.join(dir, 'read.js'), implementation(bodies));
  fs.writeFileSync(path.join(dir, 'index.js'), ENTRY);
  return path.join(dir, 'index.js');
}

const ALL = { readRun: { args: ['r1'] }, loadRun: { args: ['r1'] }, listRuns: { args: [] }, failRun: { args: ['r1'] } };
const check = (entryFile, fixtures = ALL, allowance = []) => harness().checkContract({ entryFile, fixtures, allowance });
const shown = (r) => JSON.stringify(r);
const mentions = (problems, name) => problems.some((p) => String(p).includes(name));

// ---- the harness -----------------------------------------------------------------------------------

test('#178 an entry whose exports return their declared types passes its contract', async (t) => {
  const r = await check(moduleDir(t));
  assert.deepEqual(Array.from(r.problems), [], shown(r));
  assert.deepEqual(Array.from(r.missing), [], shown(r));
});

test('#178 a result that breaks the declared return type is a problem naming the export', async (t) => {
  const r = await check(moduleDir(t, { readRun: '{ id: 7, steps: 2 }' }));
  assert.equal(mentions(r.problems, 'readRun'), true, shown(r));
  assert.equal(mentions(r.problems, 'listRuns'), false, `only the broken export: ${shown(r)}`);
});

test('#178 an async export is checked on its resolved value against Promise<T>', async (t) => {
  const good = await check(moduleDir(t));
  assert.equal(mentions(good.problems, 'loadRun'), false, shown(good));
  const bad = await check(moduleDir(t, { loadRun: '{ id }' }));
  assert.equal(mentions(bad.problems, 'loadRun'), true, `status is missing: ${shown(bad)}`);
});

test('#178 an array result is checked element by element', async (t) => {
  const r = await check(moduleDir(t, { listRuns: '[1, 2]' }));
  assert.equal(mentions(r.problems, 'listRuns'), true, shown(r));
});

test('#178 an export that throws on its fixture is a problem, not a crash', async (t) => {
  const r = await check(moduleDir(t), { ...ALL, failRun: { args: ['boom'] } });
  assert.equal(mentions(r.problems, 'failRun'), true, shown(r));
});

test('#178 an export with no contract test fails the guard unless the allowance lists it', async (t) => {
  const entry = moduleDir(t);
  const { listRuns, ...without } = ALL;
  void listRuns;
  const refused = await check(entry, without, []);
  assert.equal(mentions(refused.problems, 'listRuns'), true, shown(refused));
  assert.deepEqual(Array.from(refused.missing), ['listRuns'], shown(refused));
  const allowed = await check(entry, without, ['listRuns']);
  assert.deepEqual(Array.from(allowed.problems), [], shown(allowed));
  assert.deepEqual(Array.from(allowed.missing), ['listRuns'], shown(allowed));
});

test('#178 the allowance only shrinks: an allowed export that has a contract test must leave the list', async (t) => {
  const r = await check(moduleDir(t), ALL, ['listRuns']);
  assert.equal(mentions(r.problems, 'listRuns'), true, shown(r));
});

test('#178 a fixture for a name the entry does not export is a problem', async (t) => {
  const r = await check(moduleDir(t), { ...ALL, removedRun: { args: [] } });
  assert.equal(mentions(r.problems, 'removedRun'), true, shown(r));
});

test('#178 the limit of a contract: an export typed any passes whatever it returns', async (t) => {
  const dir = tmp(t, 'module-contract-any-178-');
  fs.writeFileSync(path.join(dir, 'read.js'), [
    '// @ts-check',
    '/** @param {string} id @returns {any} */',
    'function readProject(id) { return 42; }',
    'module.exports = { readProject };',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'index.js'), [
    '// @ts-check',
    'module.exports = {',
    "  /** @returns {typeof import('./read').readProject} */",
    "  get readProject() { return require('./read').readProject; },",
    '};',
    '',
  ].join('\n'));
  const r = await check(path.join(dir, 'index.js'), { readProject: { args: ['p1'] } });
  assert.deepEqual(Array.from(r.problems), [], `any checks no shape: ${shown(r)}`);
});

// ---- the allowance and the modules of this repository ---------------------------------------------

test('#178 the allowance is well formed: sorted, no duplicates, a reason each, real exports of real entries', () => {
  // #654: the rule lives in scripts/module-contracts.js, which the check command runs too
  const { allowanceProblems } = moduleContracts();
  const list = allowanceList();
  assert.equal(Array.isArray(list), true);
  const entries = contractScript().moduleEntries();
  const exportsOfEntry = (entry) => Object.keys(require(path.join(REPO_ROOT, entry)));
  assert.deepEqual(allowanceProblems(list, entries, exportsOfEntry), []);
  const bad = [{ module: 'zz', export: 'b', reason: 'short' }, { module: 'zz', export: 'a', reason: 'long enough reason' }];
  assert.equal(allowanceProblems(bad, { zz: 'x.js' }, () => ['a']).length, 3, 'unsorted, no reason, not exported');
});

test('#178 every module with an entry has a contract test, unless the allowance lists all its exports', () => {
  const { modulesWithoutContract } = moduleContracts();
  const entries = contractScript().moduleEntries();
  const exportsOfEntry = (entry) => Object.keys(require(path.join(REPO_ROOT, entry)));
  const missing = modulesWithoutContract(REPO_ROOT, entries, allowanceList(), exportsOfEntry);
  assert.deepEqual(missing, [], 'modules whose exports have no contract test and no allowance');
  assert.deepEqual(modulesWithoutContract(REPO_ROOT, { 'no-such-module-654': 'x.js' }, [], () => ['f']), ['no-such-module-654']);
});

test('#178 the first five modules have an entry and a contract test that uses the harness', () => {
  const entries = contractScript().moduleEntries();
  for (const mod of FIRST_FIVE) {
    assert.equal(typeof entries[mod], 'string', `${mod} has an entry`);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, entries[mod])), true, `${mod}'s entry ${entries[mod]} exists`);
    const file = path.join(ENGINE_TEST, mod, 'contract.test.js');
    assert.equal(fs.existsSync(file), true, `test/${mod}/contract.test.js`);
    assert.match(fs.readFileSync(file, 'utf8'), /helpers\/module-contract/, `test/${mod}/contract.test.js uses the harness`);
  }
});

test('#178 the docs say how to write a module\'s contract test', () => {
  // docs/agents/testing.md is the generated index of docs/agents/testing/*.md
  const dir = path.join(REPO_ROOT, 'docs', 'agents', 'testing');
  const testing = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  assert.match(testing, /contract\.test\.js/);
  assert.match(testing, /module-contract/);
  assert.match(testing, /exports-without-contract/);
});
