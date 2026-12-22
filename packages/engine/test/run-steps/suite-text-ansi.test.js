// #688 the red check of a Vitest run read a valid red as broken: Vitest's failures (" FAIL  <file> > Suite > test",
// coloured) named no test the suite reader knew, so the round became "(unrecognized failure)" and the red
// check "broken". Fixture: the coloured output of a feature run's red_check-2.log (fixtures/vitest-red-688.log,
// the engine's header removed). Seams: parseFailures (engine/suite-failures.js), clean (engine/output-lines.js),
// runSuite with a stubbed command and redCheck (engine/suite-step.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseFailures } = require('../../engine/suite-failures');
const { clean } = require('../../engine/output-lines');
const { redCheck, runSuite } = require('../../engine/suite-step');

const FILE = 'tests/expenses-count.test.js';
const LOG = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'vitest-red-688.log'), 'utf8');
const NAMES = [
  'Despesas month count > shows "5 despesas" inside the month total card for December 2026 in the seed',
  'Despesas month count > follows the shown month: "2 despesas" for November 2026',
  'Despesas month count > uses the singular for a month with one expense',
  'Despesas month count > says "Nenhuma despesa" for a month without expenses',
  'Despesas month count > updates the count after adding an expense through the form',
  'Despesas month count > updates the count after removing an expense, down to the singular and to none',
];

test('#688 the coloured Vitest output names its 6 failing tests, their file and their assertion', () => {
  assert.ok(LOG.includes('\u001b[41m\u001b[1m FAIL '), 'the fixture keeps its colour codes');
  const failures = parseFailures(LOG, { cwd: '/work/craftorio-demo' });
  assert.deepEqual(failures.map((f) => f.test), NAMES);
  assert.ok(failures.every((f) => f.file === FILE), JSON.stringify(failures.map((f) => f.file)));
  assert.match(failures[0].error, /^AssertionError: expected null to be '5 despesas'/);
});

test('#688 clean removes the cursor and erase sequences a reporter writes, not only colours', () => {
  assert.equal(clean('\u001b[?25l\u001b[2K\u001b[1A\u001b[31m×\u001b[39m x\u001b[G'), '× x');
});

test('#688 the red check of a Vitest round whose new tests fail on assertions reads red, with the test names', async (t) => {
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitest688-run-'));
  t.after(() => fs.rmSync(runDir, { recursive: true, force: true }));
  const run = async ({ logFile }) => {
    if (logFile) { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, LOG); }
    return { code: 1, timedOut: false, error: null };
  };
  const out = await runSuite({ command: `npm test -- ${FILE}`, cwd: runDir, runDir, round: 1, run, timeoutMs: 30e3, files: [FILE], logName: 'red_check' });
  assert.equal(out.status, 'fail');
  assert.deepEqual(out.failures.map((f) => f.test).sort(), [...NAMES].sort());
  const red = redCheck(out, [FILE]);
  assert.deepEqual({ red: red.red, broken: red.broken, green: red.green }, { red: [FILE], broken: [], green: [] });
});
