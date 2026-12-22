// @ts-check
// #639: a failed CI job's text as the run reads it, whatever way it came (engine/check-logs.js readFailedJob): the
// failed tests first (name, message, file and line), then the log's end, under a size limit. Everything here is data:
// a report or a log is parsed, never executed, and nothing in it is followed.
// - failuresFirst(lines) → text: the lines that name a failure (an error, a failed test, a file:line), then the end
//   of the log; a short log whole.
// - playwrightFailures(report) / junitFailures(xml) / gitlabReportFailures(report, job): a test report → the failed
//   tests [{ file, line, title, message }] (Playwright's JSON reporter, a JUnit XML, GitLab's pipeline test report).
// - reportFailures(dir): the test reports of a downloaded artifact (JSON and XML files, each under REPORT_BYTES) →
//   their failed tests; formatFailures(list) → text.
// - stripAnsi(text), LOG_CHARS (what the agent receives at most).

const fs = require('fs');
const path = require('path');

const LOG_CHARS = 12000;
const FAILURE_LINES = 40;
const TAIL_LINES = 40;
const MAX_FAILURES = 20;
const MESSAGE_LINES = 8;
const REPORT_BYTES = 8 * 1024 * 1024;
const REPORT_FILES = 400;

const stripAnsi = (/** @type {string} */ s) => String(s || '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
const cap = (/** @type {string} */ s) => (s.length > LOG_CHARS ? `${s.slice(0, LOG_CHARS)}\n… (cut at ${LOG_CHARS} characters)` : s);

// a line that names a failure: an Actions error, a failed test (Playwright, node:test, TAP, Jest, pytest, go), an
// error with its message, an expected/received pair or a source file's line (not a dependency's stack frame)
const FAILURE_LINE = [
  /##\[error\]/,
  /^\s*(?:✘|✖|×|✗)\s/,
  /^\s*\d+\)\s+\S/,
  /^\s*not ok\b/,
  /^\s*(?:FAIL|FAILED|--- FAIL:)\s/,
  /\b[A-Z]\w*(?:Error|Exception)\b:?/,
  /\b(?:expected|received)\b/i,
  /\.(?:[cm]?[jt]sx?|py|go|java|cs|rb|feature):\d+/,
];
const DEPENDENCY = /node_modules|node:internal|\(internal\//;
const isFailure = (/** @type {string} */ l) => !DEPENDENCY.test(l) && FAILURE_LINE.some((re) => re.test(l));

/** @param {string[]} input @returns {string | null} */
function failuresFirst(input) {
  const lines = input.map((l) => stripAnsi(l).replace(/\s+$/, ''));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  if (!lines.length) return null;
  if (lines.length <= FAILURE_LINES + TAIL_LINES) return cap(lines.join('\n'));
  const tailFrom = lines.length - TAIL_LINES;
  const seen = new Set();
  const failures = lines.slice(0, tailFrom).filter((l) => {
    const key = l.trim();
    if (!key || seen.has(key) || !isFailure(l)) return false;
    seen.add(key);
    return true;
  }).slice(0, FAILURE_LINES);
  const head = failures.length ? `Failure lines of the log (${failures.length}):\n${failures.join('\n')}\n\n` : '';
  return cap(`${head}The log's last ${TAIL_LINES} of ${lines.length} lines:\n${lines.slice(tailFrom).join('\n')}`);
}

/** @param {string} s */
const firstLines = (s) => stripAnsi(s).split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim()).slice(0, MESSAGE_LINES).join('\n');

/** @typedef {{ file: string, line: number | null, title: string, message: string }} Failure */

// Playwright's JSON reporter: the specs whose `ok` is false, with the first error of their last result
/** @param {any} report @returns {Failure[]} */
function playwrightFailures(report) {
  /** @type {Failure[]} */
  const out = [];
  /** @param {any} suite @param {string[]} titles */
  const walk = (suite, titles) => {
    const here = suite.title && !/\.(?:feature|spec|test)\.[cm]?[jt]s$|\.feature$/.test(suite.title) ? [...titles, suite.title] : titles;
    for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
      if (spec.ok !== false) continue;
      const results = (Array.isArray(spec.tests) ? spec.tests : []).flatMap((/** @type {any} */ t) => (Array.isArray(t.results) ? t.results : []));
      const last = results.filter((/** @type {any} */ r) => r.status !== 'passed' && r.status !== 'skipped').pop() || {};
      const err = (Array.isArray(last.errors) && last.errors[0]) || last.error || {};
      out.push({ file: String(spec.file || suite.file || ''), line: Number(spec.line) || null, title: [...here, spec.title].join(' › '), message: firstLines(err.message || err.value || last.status || '') });
    }
    for (const child of Array.isArray(suite.suites) ? suite.suites : []) walk(child, here);
  };
  for (const s of Array.isArray(report?.suites) ? report.suites : []) walk(s, []);
  return out;
}

const ENTITIES = /** @type {Record<string, string>} */ ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" });
const decode = (/** @type {string} */ s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(lt|gt|amp|quot|apos);/g, (_, e) => ENTITIES[e])
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)));
/** @param {string} attrs @param {string} name */
const attr = (attrs, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? decode(m[2] ?? m[3] ?? '') : '';
};

// a JUnit XML: the test cases with a <failure> or an <error>
/** @param {string} xml @returns {Failure[]} */
function junitFailures(xml) {
  /** @type {Failure[]} */
  const out = [];
  const re = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  for (let m = re.exec(String(xml || '')); m; m = re.exec(String(xml || ''))) {
    const inner = m[2] || '';
    const fail = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(inner);
    if (!fail) continue;
    const title = [attr(m[1], 'classname'), attr(m[1], 'name')].filter(Boolean).join(' › ');
    out.push({ file: attr(m[1], 'file'), line: Number(attr(m[1], 'line')) || null, title, message: firstLines([attr(fail[2], 'message'), decode(fail[3] || '')].filter(Boolean).join('\n')) });
  }
  return out;
}

// GitLab's pipeline test report: the failed cases of the job's own suites (a suite is named after its job; all of
// them when none is)
/** @param {any} report @param {string} [job] @returns {Failure[]} */
function gitlabReportFailures(report, job) {
  const suites = Array.isArray(report?.test_suites) ? report.test_suites : [];
  const own = suites.filter((/** @type {any} */ s) => job && s?.name === job);
  return (own.length ? own : suites).flatMap((/** @type {any} */ s) => (Array.isArray(s?.test_cases) ? s.test_cases : []))
    .filter((/** @type {any} */ c) => ['failed', 'error'].includes(String(c?.status)))
    .map((/** @type {any} */ c) => ({ file: String(c.file || ''), line: null, title: [c.classname, c.name].filter(Boolean).join(' › '), message: firstLines(c.system_output || c.stack_trace || '') }));
}

/** @param {Failure[]} list @returns {string | null} */
function formatFailures(list) {
  if (!list.length) return null;
  const shown = list.slice(0, MAX_FAILURES).map((f) => {
    const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ''} › ` : '';
    return `✖ ${where}${f.title}${f.message ? `\n${f.message.split('\n').map((l) => `    ${l}`).join('\n')}` : ''}`;
  });
  const more = list.length > MAX_FAILURES ? `\n… and ${list.length - MAX_FAILURES} more failed tests` : '';
  return cap(`${list.length} failed test${list.length === 1 ? '' : 's'}:\n${shown.join('\n')}${more}`);
}

// the report files of a downloaded artifact (no link followed, REPORT_FILES files at most, each under REPORT_BYTES)
/** @param {string} dir @returns {Failure[]} */
function reportFailures(dir) {
  /** @type {string[]} */
  const files = [];
  /** @param {string} d @param {number} depth */
  const walk = (d, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files.length >= REPORT_FILES) return;
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 6) walk(p, depth + 1);
      else if (e.isFile() && /\.(?:json|xml)$/i.test(e.name)) files.push(p);
    }
  };
  walk(dir, 0);
  /** @type {Failure[]} */
  const out = [];
  for (const f of files) {
    let text = '';
    try {
      if (fs.statSync(f).size > REPORT_BYTES) continue;
      text = fs.readFileSync(f, 'utf8');
    } catch { continue; }
    if (/\.xml$/i.test(f)) {
      if (/<testcase\b/.test(text)) out.push(...junitFailures(text));
      continue;
    }
    let json = null;
    try { json = JSON.parse(text); } catch { /* not a report */ }
    if (json && Array.isArray(json.suites)) out.push(...playwrightFailures(json));
  }
  return out;
}

module.exports = {
  failuresFirst,
  formatFailures,
  gitlabReportFailures,
  junitFailures,
  LOG_CHARS,
  playwrightFailures,
  reportFailures,
  stripAnsi,
};
