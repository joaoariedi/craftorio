// #1012/#1015 review cases of scripts/event-coverage.js: a Node callback API is resolved through its
// `require` (RegExp#exec and fs.promises are not), a callback with no parameter on such an API is missing,
// the statements before a callback's failure test stay on the failure path, a loop body and an inner catch
// never decide, a named handler resolves names in its declaration's scope, a helper's rejected promise counts
// only where the caller returns it, and `--module` alone prints that module's report.
// Seam: classifyFile(root, file) → { paths: [{ line, construct, kind }] } and the CLI.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { classifyFile } = require('../scripts/event-coverage');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'event-coverage.js');
const FILE = 'packages/engine/domains/probe/sample.js';
const SHARED = "const { recordFailure } = require('@craftorio/shared/event-record');";

function scratch(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-coverage-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  }
  return dir;
}

function kinds(t, lines) {
  const root = scratch(t, { [FILE]: `'use strict';\n${lines.join('\n')}\n` });
  const { paths, problem } = classifyFile(root, FILE);
  assert.equal(problem, null);
  return paths.map((p) => `${p.line} ${p.construct} ${p.kind}`);
}

test('a Node callback API counts only through its require, never by the method name', (t) => {
  assert.deepEqual(kinds(t, [
    "const fs = require('fs');",
    'function a(re, text, from) { return re.exec(text, from); }',
    'function b(file, opts) { return fs.promises.readFile(file, opts); }',
  ]), []);
  assert.deepEqual(kinds(t, [
    "const fs = require('node:fs');",
    "const { exec } = require('child_process');",
    'function a(p, cb) { fs.readFile(p, cb); }',
    "function b(out) { exec('git status', out); }",
  ]), ['4 callback error passed_on']);
});

test('a callback with no parameter on a Node callback API ignores the error: missing', (t) => {
  assert.deepEqual(kinds(t, [
    "const fs = require('fs');",
    "const { exec } = require('node:child_process');",
    'function a(p) { fs.rm(p, { force: true }, () => {}); }',
    "function b() { exec('git status', () => {}); }",
  ]), ['4 callback error missing', '5 callback error missing']);
});

test('the statements before the failure test of a callback stay on its failure path', (t) => {
  assert.deepEqual(kinds(t, [
    'function a(fs, p, cb) {',
    "  fs.readFile(p, (err, data) => { if (err?.code === 'EACCES') return cb(null); if (err) return cb(err); cb(null, data); });",
    '}',
    'function b(fs, p, cb) {',
    '  fs.readFile(p, (err, data) => { const t = Date.now(); if (err) return cb(err); cb(null, data, t); });',
    '}',
  ]), ['3 callback error missing', '6 callback error passed_on']);
});

test('a loop body, a switch case and an inner catch never decide a path', (t) => {
  assert.deepEqual(kinds(t, [
    SHARED,
    "const EV = { name: 'probe.x', module: 'probe' };",
    'function a(targets) { try { run(); } catch (e) { for (const x of targets) recordFailure(e, EV); return false; } }',
    'function b(k) { try { run(); } catch (e) { switch (k) { case 1: recordFailure(e, EV); } return false; } }',
    'function c() { try { run(); } catch (e) { try { other(); } catch (f) { recordFailure(e, EV); } return false; } }',
    'function d() { try { run(); } catch (e) { try { recordFailure(e, EV); } finally { done(); } return false; } }',
  ]), [
    '4 catch missing',
    '5 catch missing',
    '6 catch missing',
    '6 catch missing',
    '7 catch recorded',
  ]);
});

test('a recorder decides only for the failure it is given', (t) => {
  assert.deepEqual(kinds(t, [
    SHARED,
    "const EV = { name: 'probe.x', module: 'probe' };",
    'function a() { try { run(); } catch (e) { recordFailure(new Error("x", { cause: e }), EV); } }',
    "function b(fs, p) { fs.readFile(p, (err) => { if (err) recordFailure(new Error('read'), EV); }); }",
    'function c() { try { run(); } catch { recordFailure(new Error("x"), EV); } }',
  ]), ['4 catch recorded', '5 callback error missing', '6 catch missing']);
});

test('an exit inside a switch case or a loop counts on its own', (t) => {
  assert.deepEqual(kinds(t, [
    "function a() { try { run(); } catch (e) { switch (e.code) { case 'ENOENT': return null; } throw e; } }",
    'function b(xs) { try { run(); } catch (e) { for (const x of xs) { if (x) return null; } throw e; } }',
    "function c() { try { run(); } catch (e) { switch (e.code) { case 'X': throw e; } throw e; } }",
    'function d(cb) { try { run(); } catch (e) { for (const x of [1]) return cb(e); throw e; } }',
  ]), ['2 catch undecided', '3 catch undecided', '4 catch passed_on', '5 catch passed_on']);
});

test("a callback's failure branch resolves the names it declares itself", (t) => {
  assert.deepEqual(kinds(t, [
    SHARED,
    "const fs = require('node:fs');",
    "const EV = { name: 'probe.x', module: 'probe' };",
    "function a(p) { fs.readFile(p, (err) => { if (err) { const { recordFailure } = require('./readings'); recordFailure(err, EV); } }); }",
    'function b(p) { fs.readFile(p, (err) => { if (err) { const t = 1; recordFailure(err, EV); } }); }',
  ]), ['5 callback error missing', '6 callback error recorded']);
});

test('an argument the analyser cannot follow, where a Node API requires its callback, is undecided', (t) => {
  assert.deepEqual(kinds(t, [
    "const fs = require('node:fs');",
    "const { onRead } = require('./handlers');",
    'function a(p, handlers, kind) { fs.readFile(p, handlers[kind]); }',
    'function b(p) { fs.readFile(p, onRead); }',
    "function c(p) { fs.readFile(p, 'utf8'); }",
  ]), ['4 callback error undecided', '5 callback error undecided']);
});

test('a named handler resolves its recorder in the scope where it is declared', (t) => {
  assert.deepEqual(kinds(t, [
    "const { recordFailure } = require('./readings');",
    "const EV = { name: 'probe.x', module: 'probe' };",
    'function handle(e) { recordFailure(e, EV); }',
    'function run(p) {',
    "  const { recordFailure } = require('@craftorio/shared/event-record');",
    '  return p.catch(handle);',
    '}',
  ]), ['7 .catch() missing']);
});

test("a helper's rejected promise passes the failure on only where the caller returns or awaits it", (t) => {
  assert.deepEqual(kinds(t, [
    'const fail = (e) => Promise.reject(e);',
    'async function boom(e) { throw e; }',
    'function a() { try { run(); } catch (e) { fail(e); return false; } }',
    'function b() { try { run(); } catch (e) { return fail(e); } }',
    'async function c() { try { run(); } catch (e) { await boom(e); } }',
    'function d() { try { run(); } catch (e) { boom(e); } }',
    'function f() { try { run(); } catch (e) { throwIt(e); } }',
    'function throwIt(e) { throw e; }',
  ]), [
    '4 catch missing',
    '5 catch passed_on',
    '6 catch passed_on',
    '7 catch missing',
    '8 catch passed_on',
  ]);
});

test('--module alone prints the report of that module and exits 0 in report mode', (t) => {
  const root = scratch(t, {
    'packages/engine/modules.json': JSON.stringify({ modules: { probe: { layer: 3, paths: ['domains/probe/'] } } }),
    [FILE]: "'use strict';\nfunction a() { try { run(); } catch (e) {} }\n",
  });
  const out = spawnSync(process.execPath, [SCRIPT, '--module', 'probe', '--root', root], { encoding: 'utf8', timeout: 120000 });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /probe \(report\): recorded 0, passed on 0, expected 0, undecided 0, missing 1, total 1/);
  assert.match(out.stdout, /sample\.js:2 catch missing/);
});

test('only references to the caught value count, including computed keys and shorthand', (t) => {
  assert.deepEqual(kinds(t, [
    SHARED,
    'function a() { try { run(); } catch (error) { recordFailure(result.error, EV); } }',
    'function b() { try { run(); } catch (error) { recordFailure({error: other}, EV); } }',
    'function c() { try { run(); } catch (error) { recordFailure({error}, EV); } }',
    'function d() { try { run(); } catch (error) { recordFailure(result[error], EV); } }',
  ]), ['3 catch missing', '4 catch missing', '5 catch recorded', '6 catch recorded']);
});

test('a switch exit uses the recorder visible at the return', (t) => {
  for (const body of ['{ const recordFailure = noop; return recordFailure(e, EV); }', 'const recordFailure = noop; return recordFailure(e, EV);']) {
    assert.deepEqual(kinds(t, [
      SHARED,
      'function a() { try { run(); } catch (e) { switch (x) { case 1: ' + body + ' } recordFailure(e, EV); } }',
    ]), ['3 catch undecided']);
  }
});
