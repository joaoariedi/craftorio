// #1015 acceptance: a report gives, per module and boundary, how many failure paths are recorded, passed
// on, expected, undecided or missing, with a total and file:line per path (R27); it covers every module of
// packages/engine/modules.json, the events module included, a module with no paths showing zeros (R26).
// Each module has one contract, packages/engine/event-contracts/<module>.json with "mode": "report" or
// "audited": an audited module blocks any new gap, a module in report mode only reports (R24, plan D2).
// A catalog entry naming a module that does not exist is a finding of the check (R19). The rule
// `event-coverage` runs in scripts/check.js between module-contracts and typecheck, and in the CI audit job.
// Seams: scripts/event-coverage.js coverageReport(root, { module }) → { modules: [{ module, mode, counts,
// boundaries: [{ boundary, counts }], paths: [{ file, line, kind }] }] } with counts { recorded, passed_on,
// expected, undecided, missing, total }; its CLI (`--report`, `--json`, `--module <name>`, `--root <dir>`);
// the `event-coverage` entry of scripts/check.js RULES on a scratch root. Loaded inside each test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.join(__dirname, '..');
const SCRIPT = path.join(REPO, 'scripts', 'event-coverage.js');
const load = () => require('../scripts/event-coverage');
const CLASSES = ['recorded', 'passed_on', 'expected', 'undecided', 'missing'];

const PREAMBLE = [
  "'use strict';",
  "const { recordFailure, expectedFailure } = require('@craftorio/shared/event-record');",
  "const EV = { name: 'probe.sample.failed', module: 'probe' };",
].join('\n');

// probe/a.js: one recorded path (line 4), one missing path (line 5).
const A = `${PREAMBLE}
function one(f) { try { f(); } catch (e) { throw recordFailure(e, EV); } }
function two(f) { try { f(); } catch (e) {} }
module.exports = { one, two };
`;
// probe/b.js: one passed-on (line 4), one expected (line 5), one undecided (line 6).
const B = `${PREAMBLE}
function three(f) { try { f(); } catch (e) { throw e; } }
function four(f) { try { f(); } catch (e) { expectedFailure(e, { code: 'ENOENT', reason: 'a missing cache file is rebuilt' }); return null; } }
function five(f, handlers, kind) { try { f(); } catch (e) { handlers[kind](e); } }
module.exports = { three, four, five };
`;

function scratch(t, { mode = 'report', catalog = { 'probe.sample.failed': { module: 'probe' } }, manifest = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-coverage-1015-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const files = {
    'packages/engine/domains/probe/a.js': A,
    'packages/engine/domains/probe/b.js': B,
    'packages/engine/domains/quiet/index.js': "'use strict';\nmodule.exports = { ok: () => 1 };\n",
  };
  if (manifest) {
    files['packages/engine/modules.json'] = JSON.stringify({
      modules: {
        events: { layer: 3, paths: ['domains/events/'] },
        probe: { layer: 3, paths: ['domains/probe/'] },
        quiet: { layer: 3, paths: ['domains/quiet/'] },
      },
    }, null, 2);
    for (const m of ['events', 'probe', 'quiet']) {
      files[`packages/engine/event-contracts/${m}.json`] = JSON.stringify({ module: m, mode: m === 'probe' ? mode : 'report' }, null, 2);
    }
    files['packages/engine/domains/events/event-catalog.js'] =
      `'use strict';\nconst EVENT_CATALOG = ${JSON.stringify(catalog, null, 2)};\nmodule.exports = { EVENT_CATALOG };\n`;
  }
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  }
  return dir;
}

function rule() {
  const { RULES } = require('../scripts/check');
  const found = RULES.find(([name]) => name === 'event-coverage');
  assert.equal(Boolean(found), true, 'scripts/check.js has an event-coverage rule');
  return found[1];
}

const cli = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 120000 });
const pick = (counts) => Object.fromEntries([...CLASSES, 'total'].map((k) => [k, counts[k]]));
const norm = (file) => String(file).replace(/\\/g, '/');

test('#1015 the report gives per-module counts and a total that add up, and file:line per path (R27)', async (t) => {
  const root = scratch(t);
  const report = await load().coverageReport(root);
  const probe = report.modules.find((m) => m.module === 'probe');
  assert.equal(Boolean(probe), true, 'the probe module is in the report');
  assert.deepEqual(pick(probe.counts), { recorded: 1, passed_on: 1, expected: 1, undecided: 1, missing: 1, total: 5 });
  const where = probe.paths.map((p) => `${norm(p.file)}:${p.line}:${p.kind}`).sort();
  assert.deepEqual(where, [
    'packages/engine/domains/probe/a.js:4:recorded',
    'packages/engine/domains/probe/a.js:5:missing',
    'packages/engine/domains/probe/b.js:4:passed_on',
    'packages/engine/domains/probe/b.js:5:expected',
    'packages/engine/domains/probe/b.js:6:undecided',
  ]);
  assert.equal(Array.isArray(probe.boundaries) && probe.boundaries.length >= 1, true, 'the module lists its boundaries');
  for (const k of [...CLASSES, 'total']) {
    const sum = probe.boundaries.reduce((n, b) => n + b.counts[k], 0);
    assert.equal(sum, probe.counts[k], `the boundaries' ${k} add up to the module's`);
  }
  for (const b of probe.boundaries) {
    assert.equal(b.counts.total, CLASSES.reduce((n, k) => n + b.counts[k], 0), `boundary ${b.boundary}: total is the sum`);
  }
});

test('#1015 a module with no failure paths shows zeros, it is not skipped (R26)', async (t) => {
  const report = await load().coverageReport(scratch(t));
  assert.deepEqual(report.modules.map((m) => m.module).sort(), ['events', 'probe', 'quiet']);
  const quiet = report.modules.find((m) => m.module === 'quiet');
  assert.deepEqual(pick(quiet.counts), { recorded: 0, passed_on: 0, expected: 0, undecided: 0, missing: 0, total: 0 });
});

test('#1015 the CLI prints the report as text and as JSON; --module limits it; an unknown module exits non-zero', (t) => {
  const root = scratch(t);
  const text = cli(['--report', '--root', root]);
  assert.equal(text.status, 0, `${text.stdout}${text.stderr}`);
  assert.match(text.stdout, /probe/);
  assert.match(text.stdout, /domains\/probe\/a\.js:5/, 'the text report names file:line of a path');

  const json = cli(['--report', '--json', '--root', root]);
  assert.equal(json.status, 0, `${json.stdout}${json.stderr}`);
  const all = JSON.parse(json.stdout);
  assert.deepEqual(all.modules.map((m) => m.module).sort(), ['events', 'probe', 'quiet']);

  const one = cli(['--report', '--json', '--module', 'probe', '--root', root]);
  assert.equal(one.status, 0, `${one.stdout}${one.stderr}`);
  assert.deepEqual(JSON.parse(one.stdout).modules.map((m) => m.module), ['probe']);

  const unknown = cli(['--report', '--module', 'no-such-module', '--root', root]);
  assert.notEqual(unknown.status, 0, 'an unknown module name fails');
  assert.match(`${unknown.stdout}${unknown.stderr}`, /no-such-module/, 'the message names the unknown module');
});

test('#1015 report mode only reports; the same gap blocks once the module is audited (R24, plan D2)', async (t) => {
  const reportRoot = scratch(t, { mode: 'report' });
  assert.deepEqual(await rule()(reportRoot), [], 'a module in report mode does not fail the check');
  const listed = (await load().coverageReport(reportRoot)).modules.find((m) => m.module === 'probe');
  assert.equal(listed.paths.some((p) => norm(p.file).endsWith('domains/probe/a.js') && p.line === 5 && p.kind === 'missing'), true,
    'the report still lists the gap');

  const auditedRoot = scratch(t, { mode: 'audited' });
  const findings = await rule()(auditedRoot);
  assert.equal(findings.some((f) => /domains\/probe\/a\.js:5/.test(f)), true, `the missing path blocks (${JSON.stringify(findings)})`);
  assert.equal(findings.some((f) => /domains\/probe\/b\.js:6/.test(f)), true, 'the undecided path blocks too');
  assert.equal(findings.some((f) => /domains\/probe\/(a\.js:4|b\.js:4|b\.js:5)/.test(f)), false, 'covered paths are no finding');
});

test('#1015 a catalog entry naming a module that does not exist is a finding of the check (R19)', async (t) => {
  const root = scratch(t, { catalog: { 'probe.sample.failed': { module: 'probe' }, 'ghost.thing.failed': { module: 'ghost' } } });
  const findings = await rule()(root);
  assert.equal(findings.some((f) => f.includes('ghost')), true, `the invalid module is named (${JSON.stringify(findings)})`);
  assert.equal(findings.some((f) => f.includes('probe.sample.failed')), false, 'a valid entry is no finding');
});

test('#1015 a root with no modules gives an empty report and no finding, without error', async (t) => {
  const root = scratch(t, { manifest: false });
  assert.deepEqual((await load().coverageReport(root)).modules, []);
  assert.deepEqual(await rule()(root), []);
});

test('#1015 the rule sits between module-contracts and typecheck in scripts/check.js', () => {
  const { RULES } = require('../scripts/check');
  const names = RULES.map(([name]) => name);
  const at = names.indexOf('event-coverage');
  assert.equal(at, names.indexOf('module-contracts') + 1, `event-coverage right after module-contracts (${names.join(', ')})`);
  assert.equal(names.indexOf('typecheck') > at, true, 'typecheck stays after it');
});

test('#1015 the repository: every module of modules.json, events included, has a contract in report mode and is in the report', { timeout: 180000 }, async () => {
  const modules = Object.keys(JSON.parse(fs.readFileSync(path.join(REPO, 'packages/engine/modules.json'), 'utf8')).modules).sort();
  assert.equal(modules.includes('events'), true);
  assert.equal(modules.length, 44, '43 modules plus the events module');
  const dir = path.join(REPO, 'packages/engine/event-contracts');
  const contracts = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
  assert.deepEqual(contracts, modules, 'one contract per module, none for a module that does not exist');
  for (const m of modules) {
    const c = JSON.parse(fs.readFileSync(path.join(dir, `${m}.json`), 'utf8'));
    assert.equal(c.mode, 'report', `${m}: starts in report mode`);
  }
  const report = await load().coverageReport(REPO);
  assert.deepEqual(report.modules.map((m) => m.module).sort(), modules);
  for (const m of report.modules) {
    assert.equal(m.counts.total, CLASSES.reduce((n, k) => n + m.counts[k], 0), `${m.module}: total is the sum`);
  }
  assert.deepEqual(await rule()(REPO), [], 'every module in report mode and a valid catalog: no finding on the repository');
});

test('#1015 the CI audit job runs the coverage rule', () => {
  const ci = fs.readFileSync(path.join(REPO, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
  const start = ci.search(/\n {2}audit:\n/);
  assert.notEqual(start, -1, 'ci.yml has an audit job');
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  const job = next === -1 ? rest : rest.slice(0, next + 1);
  assert.match(job, /event-coverage/, 'the audit job runs scripts/event-coverage.js');
});

test('#1015 docs/agents/testing/code-health.md explains the report, its flags and the two modes', () => {
  const doc = fs.readFileSync(path.join(REPO, 'docs/agents/testing/code-health.md'), 'utf8');
  for (const word of ['event-coverage', '--report', '--module', 'audited', 'report mode']) {
    assert.equal(doc.includes(word), true, `the doc mentions "${word}"`);
  }
});
