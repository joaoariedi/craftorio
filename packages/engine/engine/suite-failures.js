// @ts-check
// The failing tests of a suite's output (`parseFailures`, split out of suite-step.js for #109): the
// agent reporter's JSON (#219), else the runners' text formats (node:test spec and TAP, Jest, Vitest (#688), pytest,
// go test, cargo test, dotnet test, Maven, Playwright) as { test, file, error } (the error's first
// ERROR_LINES lines), at most MAX_FAILURES, deduplicated. `sameTest` matches two failures by name and
// file basename (an empty file matches any), and by test binary when both have one. cargo test
// (libtest, #109) names tests, not files: each failure carries its test binary (`bin`).

const { parseAgentReport } = require('./agent-test-report');
const {
  clean,
  fileOf,
  testFileOf,
} = require('./output-lines');
const { cdPrefix } = require('./suite-command-parts');

const MAX_FAILURES = 30;
const ERROR_LINES = 3;

const firstLines = (lines) => lines.map((l) => l.trim()).filter(Boolean).slice(0, ERROR_LINES).join('\n').slice(0, 400);

// The test binary a cargo "Running"/"Doc-tests" line starts, without its build hash, or null:
// "Running unittests src/lib.rs (target/debug/deps/cart-1a2b3c)" → "cart src/lib.rs",
// "Doc-tests cart" → "doc cart". Same name in two binaries (a workspace): two failures (#109).
function cargoBinary(line) {
  const doc = /^Doc-tests\s+(\S+)/.exec(line);
  if (doc) return `doc ${doc[1]}`;
  const m = /^Running\s+(?:unittests\s+)?(\S+)\s+\((.+)\)$/.exec(line);
  if (!m) return null;
  const bin = (m[2].split(/[\\/]/).pop() || '').replace(/\.exe$/i, '').replace(/-[0-9a-f]{6,}$/i, '');
  return `${bin} ${m[1].split('\\').join('/')}`;
}

// cargo test's failing tests (libtest, #109): "test x ... FAILED", then "---- x stdout ----" and the
// panic up to the next "---- " or "failures:" line → [{ test, error, bin }] (bin: the test binary
// whose "Running" line came last, '' when the log has none)
function cargoFailures(lines, describe = firstLines) {
  const out = [];
  let bin = '';
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const started = cargoBinary(l);
    if (started) { bin = started; continue; }
    const m = /^test (.+?) \.\.\. FAILED$/.exec(l);
    if (!m) continue;
    let at = i + 1;
    while (at < lines.length && !cargoBinary(lines[at].trim()) &&
      lines[at].trim() !== `---- ${m[1]} stdout ----`) at++;
    const block = [];
    if (lines[at]?.trim() === `---- ${m[1]} stdout ----`) {
      for (let j = at + 1; j < lines.length && !/^(---- |failures:\s*$|test result:)/.test(lines[j].trim()); j++) block.push(lines[j]);
    }
    out.push({ test: m[1], error: describe(block), bin });
  }
  return out;
}

// Pytest's summary gives the node id; its traceback header may omit the file and shorten the node id.
function pytestDiagnostic(lines, file, test) {
  const shortName = test.replace(/^.*::/, '');
  const headings = /^\s*_{3,}\s+(.+?)\s+_{3,}\s*$/;
  const section = /^\s*={3,} .+ ={3,}\s*$/;
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    const heading = headings.exec(lines[i])?.[1];
    if (![test, shortName, test.replaceAll('::', '.')].includes(heading)) continue;
    let end = i + 1;
    while (end < lines.length && !headings.test(lines[end]) && !section.test(lines[end])) end++;
    const block = lines.slice(i + 1, end);
    candidates.push(block);
  }
  const location = `${file.replaceAll('\\', '/')}:`;
  const located = candidates.filter((block) => block.some((line) => line.trim().replaceAll('\\', '/').startsWith(location)));
  if (located.length === 1) return located[0];
  return candidates.length === 1 ? candidates[0] : [];
}

// Vitest's failing tests (#688): " FAIL  <file> > Suite > test" then the error ("AssertionError: expected …")
// up to the next "FAIL" or "⎯" line → [{ test, file, error }]. Jest's "FAIL <file>" takes the file too, but
// Vitest writes no "● " line.
function vitestFailures(lines, cwd, describe = firstLines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*FAIL\s+(\S+\.\w+) > (.+)$/.exec(lines[i]);
    if (!m) continue;
    const err = [];
    for (let j = i + 1; j < lines.length && !/^\s*(FAIL\s|⎯)/.test(lines[j]); j++) err.push(lines[j]);
    out.push({ test: m[2].trim(), file: fileOf(m[1], cwd), error: describe(err) });
  }
  return out;
}

// Jest prints the failing file before its individual diagnostics.
function jestFailures(lines, describe, diagnostics) {
  const failures = [];
  let file = '';
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s*FAIL\s+(\S+\.\w+)\s*/.exec(lines[i]);
    if (f) { file = f[1]; continue; }
    const test = /^\s*● (.+)$/.exec(lines[i]);
    if (!test || !file || /Console$/.test(test[1])) continue;
    let end = i + 6;
    if (diagnostics) {
      end = i + 1;
      while (end < lines.length && !/^\s*(?:● |(?:PASS|FAIL)\s|Test Suites:)/.test(lines[end])) end++;
    }
    failures.push({ test: test[1], file, error: describe(lines.slice(i + 1, end)) });
  }
  return failures;
}

function goFailures(lines, add, describe, diagnostics) {
  // go test: "--- FAIL: TestName (0.00s)" then "    file_test.go:12: message"
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)--- FAIL: (\S+)/.exec(lines[i]);
    if (!m) continue;
    const block = [];
    for (let j = i + 1; diagnostics && j < lines.length; j++) {
      const line = lines[j];
      if (line.search(/\S/) <= m[1].length && /^\s*(?:--- (?:FAIL|PASS|SKIP):|=== |FAIL(?:\s|$)|PASS(?:\s|$)|ok\s|\?\s)/.test(line)) break;
      block.push(lines[j]);
    }
    const location = /^\s+(\S+\.go):\d+: (.*)$/;
    const loc = location.exec(lines[i + 1] || '') || (diagnostics && block.map((line) => location.exec(line)).find(Boolean));
    add(m[2], loc ? loc[1] : '', diagnostics ? describe(block) : loc?.[2]);
  }
}

function dotnetFailures(lines, add, describe, diagnostics) {
  // dotnet test: "  Failed Name [12 ms]" then "  Error Message:" and the message
  const dotnetFailure = /^\s*Failed (.+?) \[[^\]]+\]\s*$/;
  for (let i = 0; i < lines.length; i++) {
    const m = dotnetFailure.exec(lines[i]);
    if (!m) continue;
    if (diagnostics) {
      let end = i + 1;
      while (end < lines.length && !dotnetFailure.test(lines[end]) && !/^\s*(?:Passed |Skipped |Failed!|Passed!|Total tests:|Test Run |Results File:|Test run for )/.test(lines[end])) end++;
      add(m[1], '', describe(lines.slice(i + 1, end)));
      continue;
    }
    const at = lines.slice(i + 1, i + 4).findIndex((l) => /Error Message:/.test(l));
    add(m[1], '', at >= 0 ? firstLines(lines.slice(i + 2 + at, i + 2 + at + ERROR_LINES)) : '');
  }
}

// The failing tests of a suite's output: [{ test, file, error }], at most MAX_FAILURES, deduplicated.
// The agent reporter's JSON (#219) is read as is, with the failure's `line` and `kind` (file: a test
// file that could not run); the runners' text formats are scraped otherwise.
/** @param {string} text @param {{ cwd?: string | null, diagnostics?: boolean }} [opts] */
function parseFailures(text, { cwd, diagnostics = false } = {}) {
  const report = parseAgentReport(clean(text));
  if (report) {
    return report.failures.slice(0, MAX_FAILURES).map((f) => ({
      test: String(f.test || ''),
      file: f.file ? fileOf(f.file, cwd) : '',
      error: [f.error, f.expected !== undefined ? `expected: ${f.expected}, actual: ${f.actual}` : ''].filter(Boolean).join('\n'),
      line: f.line ?? null,
      kind: f.kind || 'test',
    }));
  }
  const lines = clean(text).split(/\r?\n/);
  const describe = diagnostics ? (block) => block.join('\n').trim() : firstLines;
  const out = [];
  const add = (test, file, error, extra = {}) => {
    test = String(test || '').trim();
    if (!test || out.some((f) => f.test === test && f.file === file && (f.bin || '') === (extra.bin || ''))) return;
    out.push({ test, file: file || '', error: error || '', ...extra });
  };
  // node:test, spec reporter: "✖ failing tests:", then "test at <file>:<l>:<c>" / "✖ <name> (<ms>)" / the error
  const spec = lines.findIndex((l) => /^\s*✖ failing tests:/.test(l));
  if (spec >= 0) {
    let file = '';
    for (let i = spec + 1; i < lines.length; i++) {
      const at = /^\s*test at (.+)$/.exec(lines[i]);
      if (at) { file = fileOf(at[1], cwd); continue; }
      const name = /^(\s*)✖ (.+?)(?: \([\d.]+m?s\))?$/.exec(lines[i]);
      if (!name) continue;
      const err = [];
      for (let j = i + 1; j < lines.length && !/^\s*(test at |✖ )/.test(lines[j]); j++) err.push(lines[j]);
      // a suite whose subtests failed repeats them: only the tests with their own error
      if (!/^\s*\d+ subtests? failed/.test(err.find((l) => l.trim()) || '')) add(name[2], file, describe(err));
    }
  }
  // node:test, TAP: "not ok N - name" + a YAML block with location / error / failureType
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(lines[i]);
    if (!m) continue;
    let file = '';
    let error = '';
    let subtests = false;
    let end = i + 1;
    if (/^\s*---\s*$/.test(lines[i + 1] || '')) {
      end = i + 2;
      for (; end < lines.length && !/^\s*\.\.\.\s*$/.test(lines[end]); end++) {
        const j = end;
        const kv = /^\s*(location|error|failureType):\s*(.*)$/.exec(lines[j]);
        if (!kv) continue;
        if (kv[1] === 'location') file = fileOf(kv[2], cwd);
        if (kv[1] === 'failureType') subtests = /subtestsFailed/.test(kv[2]);
        if (kv[1] === 'error') {
          const v = kv[2].replace(/^['"]|['"]$/g, '');
          const block = /^[|>]-?$/.test(v) ? [] : [v];
          for (let k = j + 1; block.length < ERROR_LINES && k < lines.length && /^\s{4,}\S/.test(lines[k]) && !/^\s*\w+:\s/.test(lines[k]); k++) block.push(lines[k]);
          error = firstLines(block);
        }
      }
    }
    if (!subtests) add(m[2], file, diagnostics && end > i + 1 ? describe(lines.slice(i + 1, end + 1)) : error);
  }
  jestFailures(lines, describe, diagnostics).forEach((f) => add(f.test, f.file, f.error));
  vitestFailures(lines, cwd, describe).forEach((f) => add(f.test, f.file, f.error));
  // pytest: "FAILED tests/test_x.py::test_name - AssertionError: ..."
  for (const l of lines) {
    const m = /^FAILED (\S+?)::(.+?)(?: - (.*))?$/.exec(l.trim());
    if (m) add(m[2], m[1], (diagnostics && describe(pytestDiagnostic(lines, m[1], m[2]))) || m[3] || '');
  }
  goFailures(lines, add, describe, diagnostics);
  // cargo test (libtest, #109): no file, the base check runs them by name
  cargoFailures(lines, describe).forEach((f) => add(f.test, '', f.error, f.bin ? { bin: f.bin } : {}));
  dotnetFailures(lines, add, describe, diagnostics);
  // Maven surefire: "[ERROR]   ClassTest.method:12 message"
  for (const l of lines) {
    const m = /^\[ERROR\]\s+([\w.$]+)\.(\w+):(\d+)\s+(.*)$/.exec(l);
    if (m) add(m[2], m[1], m[4]);
  }
  // Playwright (playwright-bdd, #223): "  1) <spec>:7:7 › Feature › Scenario @tag", the error, then the
  // attachments; the trace kept for the failure is the "trace.zip" line. The generated spec
  // (.features-gen/features/x.feature.spec.js) is reported as its feature file (features/x.feature).
  // A config with projects prefixes the file with the project: "1) [chromium] › <spec>:7:7 › ...".
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*\d+\) (?:\[[^\]]+\] › )?(\S+?):\d+:\d+ › (.+)$/.exec(lines[i]);
    if (!m) continue;
    const block = [];
    for (let j = i + 1; j < lines.length && !/^\s*\d+\) (?:\[[^\]]+\] › )?\S+?:\d+:\d+ › /.test(lines[j]) && !/^\s*\d+ (failed|passed|flaky|skipped|interrupted)\b/.test(lines[j]); j++) block.push(lines[j]);
    const end = block.findIndex((l) => /^\s*attachment #\d+:/.test(l));
    const trace = block.map((l) => l.trim()).find((l) => /trace\.zip$/.test(l) && !/^npx /.test(l));
    const file = fileOf(m[1].split('\\').join('/'), cwd).replace(/^\.features-gen\//, '').replace(/\.spec\.[cm]?[jt]s$/, '');
    add(m[2], file, describe(end >= 0 ? block.slice(0, end) : block), trace ? { trace: trace.split('\\').join('/') } : {});
  }
  return out.slice(0, MAX_FAILURES);
}

// #684: name failures from the project root even when the runner changes directory
// or Playwright reports a spec path without its extension.
function failuresIn(text, cwd, command, diagnostics = false) {
  const dir = cdPrefix(command)?.dir || null;
  return parseFailures(text, { cwd, diagnostics }).map((f) => (f.file ? { ...f, file: testFileOf(f.file, cwd, dir) } : f));
}

const sameTest = (a, b, { exactFile = false } = {}) => {
  const file = (f) => String(f || '').replaceAll('\\', '/').replace(/^\.\//, '');
  const base = (f) => file(f).split('/').pop();
  const matchesFile = exactFile ? file(a.file) === file(b.file) : !a.file || !b.file || base(a.file) === base(b.file);
  return String(a.test).trim() === String(b.test).trim() && matchesFile && (!a.bin || !b.bin || a.bin === b.bin);
};

module.exports = {
  ERROR_LINES,
  failuresIn,
  parseFailures,
  sameTest,
};
