// #1012 acceptance: a checker reads the engine's code (acorn syntax tree, not text) and points to each
// place where a failure is lost. Every failure path is classified as recorded (a recorder of
// @craftorio/shared/event-record), passed on (rethrown, a rejected promise, the caller's callback),
// expected (expectedFailure with a literal code and a non-empty literal reason), missing or undecided;
// missing and undecided fail the check (R24), a general exception is refused (R24), a file that cannot be
// read or parsed fails the check (R26), and a root without packages/engine/modules.json has no problems.
// Seam: scripts/event-coverage.js checkEventCoverage(root) → [{ file, line, construct, kind, message }]
// (file relative to the root with forward slashes, kind 'missing' | 'undecided' | another kind for a
// refused exception or an unreadable file) and its CLI `node scripts/event-coverage.js --root <dir>`
// (exit 0 without problems, non-zero with any). The module is loaded inside each test (tests first).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.join(__dirname, '..');
const SCRIPT = path.join(REPO, 'scripts', 'event-coverage.js');
const load = () => require('../scripts/event-coverage');

const PREAMBLE = [
  "'use strict';",
  "const { recordFailure, recordAtBoundary, expectedFailure } = require('@craftorio/shared/event-record');",
  "const EV = { name: 'probe.sample.failed', module: 'probe' };",
].join('\n');
const LINE = 4; // the sample's construct is on the line after the preamble

function scratch(t, files, { manifest = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-coverage-1012-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const all = { ...files };
  if (manifest) {
    all['packages/engine/modules.json'] = JSON.stringify({
      modules: {
        accounts: { layer: 3, paths: ['domains/accounts/'] },
        probe: { layer: 3, paths: ['domains/probe/'] },
      },
    }, null, 2);
  }
  for (const [file, body] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  }
  return dir;
}

const probe = (name) => `packages/engine/domains/probe/${name}.js`;
const sample = (body) => `${PREAMBLE}\n${body}\nmodule.exports = { sample };\n`;
const about = (problems, file) => problems.filter((p) => String(p.file).replace(/\\/g, '/') === file);

async function problemsOf(root) {
  const { checkEventCoverage } = load();
  const problems = await checkEventCoverage(root);
  assert.equal(Array.isArray(problems), true, 'checkEventCoverage returns an array');
  return problems;
}

function cli(root) {
  return spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8', timeout: 120000 });
}

// The spec's table: one sample that loses the failure and one that does not, per row.
const ROWS = [
  {
    row: 'empty catch',
    failing: 'function sample(f) { try { f(); } catch (e) {} }',
    passing: 'function sample(f) { try { f(); } catch (e) { throw recordFailure(e, EV); } }',
  },
  {
    row: '.catch(() => {})',
    failing: 'function sample(p) { return p.then((v) => v).catch(() => {}); }',
    passing: 'function sample(p) { return p.then((v) => v).catch((e) => { throw e; }); }',
  },
  {
    row: 'log only',
    failing: 'function sample(f) { try { f(); } catch (e) { console.error(e); } }',
    passing: 'function sample(f) { try { f(); } catch (e) { console.error(e); recordFailure(e, EV); } }',
  },
  {
    row: 'a false or null return',
    failing: 'function sample(f) { try { return f(); } catch (e) { return null; } }',
    passing: 'function sample(f) { try { return f(); } catch (e) { return Promise.reject(e); } }',
  },
  {
    row: 'a false return',
    failing: 'function sample(f) { try { f(); return true; } catch (e) { return false; } }',
    passing: "function sample(f) { try { f(); return true; } catch (e) { recordAtBoundary(e, EV, 'probe'); return false; } }",
  },
  {
    row: 'a return in finally',
    failing: 'async function sample(f) { try { return await f(); } finally { return 1; } }',
    passing: 'async function sample(f, done) { try { return await f(); } finally { done(); } }',
  },
  {
    row: "an ignored 'error' event",
    failing: "function sample(child) { child.on('error', () => {}); }",
    passing: "function sample(child) { child.on('error', (e) => recordFailure(e, EV)); }",
  },
  {
    row: 'an ignored callback error',
    failing: "function sample(fs, p, cb) { fs.readFile(p, (err, data) => { cb(null, data); }); }",
    passing: "function sample(fs, p, cb) { fs.readFile(p, (err, data) => { if (err) return cb(err); cb(null, data); }); }",
  },
  {
    row: 'an ignored exit code',
    failing: "function sample(child, done) { child.on('exit', (code) => { done(); }); }",
    passing: "function sample(child, done) { child.on('exit', (code) => { if (code !== 0) { recordFailure(new Error('exit ' + code), EV); } else { done(); } }); }",
  },
  {
    row: 'an if without else',
    failing: "function sample(f) { try { f(); } catch (e) { if (e.code === 'EPROBE') { recordFailure(e, EV); } } }",
    passing: "function sample(f) { try { f(); } catch (e) { if (e.code === 'EPROBE') { recordFailure(e, EV); } else { throw e; } } }",
  },
];

for (const { row, failing, passing } of ROWS) {
  test(`#1012 ${row}: the losing sample is missing at its line, the handled one is not a problem`, async (t) => {
    const root = scratch(t, { [probe('failing')]: sample(failing), [probe('passing')]: sample(passing) });
    const problems = await problemsOf(root);
    const lost = about(problems, probe('failing'));
    assert.equal(lost.length >= 1, true, `${row}: the failing sample is reported (${JSON.stringify(problems)})`);
    assert.equal(lost.some((p) => p.kind === 'missing' && p.line === LINE), true,
      `${row}: reported as missing at line ${LINE} (${JSON.stringify(lost)})`);
    assert.equal(lost.every((p) => typeof p.construct === 'string' && p.construct.length > 0), true, 'names the construct');
    assert.deepEqual(about(problems, probe('passing')).map((p) => `${p.line}:${p.kind}`), [],
      `${row}: the handled sample is no problem`);
  });
}

test('#1012 an exception with a literal code and a non-empty literal reason is expected, not a problem', async (t) => {
  const body = "function sample(fs, p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { expectedFailure(e, { code: 'ENOENT', reason: 'a missing cache file is rebuilt on the next run' }); return null; } }";
  const root = scratch(t, { [probe('expected')]: sample(body) });
  assert.deepEqual(about(await problemsOf(root), probe('expected')).map((p) => `${p.line}:${p.kind}`), []);
});

test('#1012 general exceptions are refused: a code or reason that is not a literal, or an empty reason', async (t) => {
  const bodies = {
    'code-variable': "function sample(f, CODE) { try { f(); } catch (e) { expectedFailure(e, { code: CODE, reason: 'some reason' }); return null; } }",
    'reason-empty': "function sample(f) { try { f(); } catch (e) { expectedFailure(e, { code: 'ENOENT', reason: '' }); return null; } }",
    'reason-missing': "function sample(f) { try { f(); } catch (e) { expectedFailure(e, { code: 'ENOENT' }); return null; } }",
    'reason-variable': "function sample(f, why) { try { f(); } catch (e) { expectedFailure(e, { code: 'ENOENT', reason: why }); return null; } }",
  };
  const files = Object.fromEntries(Object.entries(bodies).map(([n, b]) => [probe(n), sample(b)]));
  const root = scratch(t, files);
  const problems = await problemsOf(root);
  for (const name of Object.keys(bodies)) {
    const found = about(problems, probe(name));
    assert.equal(found.some((p) => p.line === LINE), true, `${name}: refused at line ${LINE} (${JSON.stringify(problems)})`);
    assert.equal(found.some((p) => p.kind === 'expected'), false, `${name}: never counted as expected`);
  }
  const run = cli(root);
  assert.notEqual(run.status, 0, 'a refused exception fails the command');
});

test('#1012 a path the analyser cannot decide is undecided and fails the command', async (t) => {
  const body = 'function sample(f, handlers, kind) { try { f(); } catch (e) { handlers[kind](e); } }';
  const root = scratch(t, { [probe('undecided')]: sample(body) });
  const found = about(await problemsOf(root), probe('undecided'));
  assert.equal(found.some((p) => p.kind === 'undecided' && p.line === LINE), true, JSON.stringify(found));
  const run = cli(root);
  assert.notEqual(run.status, 0, 'undecided counts as a failure of the check');
  assert.match(`${run.stdout}${run.stderr}`, /domains\/probe\/undecided\.js:4/, 'the output names file:line');
});

test('#1012 a missing path fails the command with file, line and construct; a clean root exits 0', async (t) => {
  const bad = scratch(t, { [probe('failing')]: sample('function sample(f) { try { f(); } catch (e) {} }') });
  const run = cli(bad);
  assert.notEqual(run.status, 0, 'a missing path fails the command');
  assert.match(`${run.stdout}${run.stderr}`, /domains\/probe\/failing\.js:4/);
  const good = scratch(t, { [probe('passing')]: sample('function sample(f) { try { f(); } catch (e) { throw recordFailure(e, EV); } }') });
  const ok = cli(good);
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
});

test('#1012 a file that cannot be parsed is a problem of its own and fails the command (R26)', async (t) => {
  const root = scratch(t, {
    [probe('broken')]: "'use strict';\nfunction sample( {\n",
    [probe('passing')]: sample('function sample(f) { try { f(); } catch (e) { throw recordFailure(e, EV); } }'),
  });
  const found = about(await problemsOf(root), probe('broken'));
  assert.equal(found.length >= 1, true, 'the unreadable file is reported, never skipped');
  assert.equal(found.some((p) => p.kind === 'missing' || p.kind === 'undecided' || p.kind === 'expected'), false,
    'reported as unreadable, not as a classified path');
  assert.notEqual(cli(root).status, 0);
});

test('#1012 a recordFailure that is not bound to @craftorio/shared/event-record does not count as recorded', async (t) => {
  const root = scratch(t, {
    // readings.js's recordFailure(ws, {...}) saves account usage limits: a different function, same name.
    'packages/engine/domains/accounts/readings.js': [
      "'use strict';",
      'async function recordFailure(ws, { type, message }) { return { ws, type, message }; }',
      'module.exports = { recordFailure };',
      '',
    ].join('\n'),
    'packages/engine/domains/accounts/agent-turn.js': [
      "'use strict';",
      "const { recordFailure } = require('./readings');",
      '',
      "async function turn(ws, run) { try { return await run(); } catch (e) { await recordFailure(ws, { type: 'quota', message: e }); return null; } }",
      'module.exports = { turn };',
      '',
    ].join('\n'),
    // triggers.js has a local recordFailure for its retry count.
    [probe('local')]: [
      "'use strict';",
      'function recordFailure(state, failure) { state.failures = (state.failures || 0) + 1; return failure; }',
      '',
      'function sample(state, f) { try { f(); } catch (e) { recordFailure(state, e); } }',
      'module.exports = { sample };',
      '',
    ].join('\n'),
    // The real recorder under another binding name still counts.
    [probe('aliased')]: [
      "'use strict';",
      "const events = require('@craftorio/shared/event-record');",
      "const EV = { name: 'probe.sample.failed', module: 'probe' };",
      'function sample(f) { try { f(); } catch (e) { throw events.recordFailure(e, EV); } }',
      'module.exports = { sample };',
      '',
    ].join('\n'),
  });
  const problems = await problemsOf(root);
  const turn = about(problems, 'packages/engine/domains/accounts/agent-turn.js');
  assert.equal(turn.some((p) => p.kind === 'missing' && p.line === 4), true,
    `readings.js's recordFailure is not a recorder (${JSON.stringify(problems)})`);
  const local = about(problems, probe('local'));
  assert.equal(local.some((p) => p.kind === 'missing' && p.line === 4), true,
    `a local recordFailure is not a recorder (${JSON.stringify(problems)})`);
  assert.deepEqual(about(problems, probe('aliased')).map((p) => `${p.line}:${p.kind}`), [],
    'events.recordFailure bound to the shared recorder counts as recorded');
});

test('#1012 a recorder call counts only when it records the caught error itself', async (t) => {
  const root = scratch(t, {
    // `result.error` names a property, not the caught `error`: the failure is lost.
    [probe('property')]: sample('function sample(f, result) { try { f(); } catch (error) { recordFailure(result.error, EV); } }'),
    [probe('caught')]: sample('function sample(f) { try { f(); } catch (error) { recordFailure(error, EV); } }'),
  });
  const problems = await problemsOf(root);
  assert.deepEqual(about(problems, probe('property')).map((p) => `${p.line}:${p.kind}`), [`${LINE}:missing`],
    `recording result.error does not record the caught error (${JSON.stringify(problems)})`);
  assert.deepEqual(about(problems, probe('caught')).map((p) => `${p.line}:${p.kind}`), [],
    'recording the caught error is recorded');
});

test('#1012 a recordFailure declared in a case block shadows the shared recorder there only', async (t) => {
  const root = scratch(t, {
    [probe('shadow')]: sample([
      'function sample(kind, f, state) {',
      '  switch (kind) {',
      "    case 'local': {",
      '      const recordFailure = (s, e) => { s.last = e; };',
      '      try { f(); } catch (e) { recordFailure(state, e); }',
      '      break;',
      '    }',
      "    case 'shared': {",
      '      try { f(); } catch (e) { throw recordFailure(e, EV); }',
      '      break;',
      '    }',
      '    default:',
      '  }',
      '}',
    ].join('\n')),
    // A function declared in a case block is local to that block too.
    [probe('declared')]: sample([
      'function sample(kind, f, state) {',
      '  switch (kind) {',
      "    case 'local': {",
      '      function recordFailure(s, e) { s.last = e; }',
      '      try { f(); } catch (e) { recordFailure(state, e); }',
      '      break;',
      '    }',
      '    default:',
      '      try { f(); } catch (e) { throw recordFailure(e, EV); }',
      '  }',
      '}',
    ].join('\n')),
    // Inside a catch: the return through the case uses the local recordFailure, not the shared one.
    [probe('exit')]: sample([
      'function sample(kind, f) {',
      '  try { f(); } catch (e) {',
      '    switch (kind) {',
      '      case 1: { const recordFailure = (x) => x; return recordFailure(e, EV); }',
      '      default:',
      '    }',
      '    recordFailure(e, EV);',
      '  }',
      '}',
    ].join('\n')),
  });
  const problems = await problemsOf(root);
  const exit = about(problems, probe('exit'));
  assert.deepEqual(exit.map((p) => p.line), [LINE + 1],
    `the catch whose case returns through a local recordFailure fails the check (${JSON.stringify(problems)})`);
  assert.equal(['missing', 'undecided'].includes(exit[0].kind), true, `a gap, not ${exit[0].kind}`);
  assert.deepEqual(about(problems, probe('shadow')).map((p) => `${p.line}:${p.kind}`), [`${LINE + 4}:missing`],
    `only the catch under the local recordFailure is missing (${JSON.stringify(problems)})`);
  assert.deepEqual(about(problems, probe('declared')).map((p) => `${p.line}:${p.kind}`), [`${LINE + 4}:missing`],
    `a function recordFailure in a case block is not the recorder (${JSON.stringify(problems)})`);
});

test('#1012 a root without packages/engine/modules.json has no problems and the command exits 0', async (t) => {
  const root = scratch(t, { [probe('failing')]: sample('function sample(f) { try { f(); } catch (e) {} }') }, { manifest: false });
  assert.deepEqual((await problemsOf(root)).map((p) => p.message), []);
  const run = cli(root);
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test('#1012 npm run check:events runs the analyser on the repository', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  assert.equal(typeof pkg.scripts['check:events'], 'string', 'a check:events script exists');
  assert.match(pkg.scripts['check:events'], /node scripts\/event-coverage\.js/);
});

test('#1012 the header comment documents the five classes and how to run the command', () => {
  const header = fs.readFileSync(SCRIPT, 'utf8').split('\n').slice(0, 60).join('\n');
  for (const word of ['recorded', 'passed on', 'expected', 'missing', 'undecided', 'check:events']) {
    assert.equal(header.includes(word), true, `the header comment documents "${word}"`);
  }
});
