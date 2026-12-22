// @ts-check
// Reading a failed CI check's log, shared by the Pull requests screen (domains/run/pull-detail.js, #229/#230) and the
// deterministic PR watcher's probe (engine/probes.js, #402). checkRunOf: a GitHub Actions check link → { run, job };
// logExcerpt: `gh run view --log-failed`'s text → its last LOG_LINES lines without the job, step and time prefixes;
// traceExcerpt: a GitLab job's trace → its last LOG_LINES readable lines (no ANSI escapes, no section markers);
// readJobLog / readCheckLog: one failed check's excerpt through a text runner (cli, args) → { exit_code, output },
// null when it cannot be read. readFailedJob (#639): the same by more than one way (the CLI's log, the job's log
// through the API, its annotations, its test report artifact; GitLab: the trace, the pipeline's test report) →
// { log, source, tried: [{ source, why }] }, the failed tests first (ci-reports.js). RUNNER_FAILURES / runnerFailure(log): the one list of log lines that show a runner or
// infrastructure failure, not the code (#397 probes.js runner_failed, #402 pr-watcher.js classifyFailure), read in
// the job's output only (#442: not in the `run:` script GitHub echoes between `##[group]Run` and `##[endgroup]`). Moved down from pull-detail.js (which re-exports them) so the engine area reads them
// without requiring the domains area.

const fs = require('fs');
const os = require('os');
const path = require('path');
const github = require('@craftorio/shared/platforms/github');
const gitlab = require('@craftorio/shared/platforms/gitlab');
const { resolvePlatform } = require('@craftorio/shared/platforms');
const {
  failuresFirst,
  formatFailures,
  gitlabReportFailures,
  LOG_CHARS,
  reportFailures,
} = require('./ci-reports');

const LOG_LINES = 40;

// #229: a check's link → its workflow run and job ({ run, job }), or null: the GitHub adapter's (#397: one copy)
const { checkRunOf } = github;

// #229: a `gh run view --log-failed` line whole: job, step and time before its text
const PREFIXED = /^[^\t]*\t[^\t]*\t\d{4}-\d\d-\d\dT/;

// #229: `gh run view --log-failed`'s lines without the job, step and time prefixes. The runner keeps only the
// output's end (machine-actions.js prCommand): a first line without its prefixes, under a prefixed one, was cut there
// and is left out
function ghLogLines(output) {
  const raw = String(output || '').replace(/\r/g, '').split('\n');
  if (raw.length > 1 && !PREFIXED.test(raw[0]) && PREFIXED.test(raw[1])) raw.shift();
  return raw
    .map((l) => l.split('\t').slice(l.split('\t').length >= 3 ? 2 : 0).join('\t'))
    .map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, ''));
}
// a log's lines → its last LOG_LINES lines (the Pull requests screen's excerpt), null when empty
function tailOf(lines) {
  const kept = [...lines];
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  while (kept.length && !kept[0].trim()) kept.shift();
  return kept.length ? kept.slice(-LOG_LINES).join('\n') : null;
}
// #229: that log → its last LOG_LINES lines
function logExcerpt(output) {
  const lines = ghLogLines(output);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.length ? lines.slice(-LOG_LINES).join('\n') : null;
}
// #639: a job's whole log from the REST API: a time before each line (no job or step columns), a BOM first; the
// runner kept its end, so a cut first line is left out
function apiLogLines(output) {
  const raw = String(output || '').replace(/\r/g, '').split('\n');
  if (raw.length > 1 && !/^\uFEFF?\d{4}-\d\d-\d\dT/.test(raw[0])) raw.shift();
  return raw.map((l) => l.replace(/^\uFEFF?(?:\d{4}-\d\d-\d\dT[\d:.]+Z ?)?/, ''));
}

// #230: a GitLab job's trace, readable: no ANSI escapes, no section markers (the runner's
// `section_start:<time>:<name>\r`), the text after a carriage return (what a terminal shows)
function traceLines(output) {
  return String(output || '')
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .split('\n')
    .map((l) => l.replace(/section_(?:start|end):\d+:[^\r\n]*\r/g, ''))
    .map((l) => l.split('\r').filter((part) => part.trim()).pop() || '');
}
// #230: that trace → its last LOG_LINES lines
function traceExcerpt(output) {
  const lines = traceLines(output);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  return lines.length ? lines.slice(-LOG_LINES).join('\n') : null;
}

// #230: a failed GitLab job's trace excerpt through the runner; null when unread
async function readJobLog(t, check, run) {
  const job = gitlab.jobIdOf(check.url);
  if (!job || !run) return null;
  const c = gitlab.jobTraceCommand(t, job);
  const r = await Promise.resolve().then(() => run(c.cli, c.args)).catch(() => null);
  return r && Number(r.exit_code) === 0 ? traceExcerpt(r.output) : null;
}

// ---- #639: a failed job's error by more than one way, the engine's (the agent needs no permission of its own) ----
// The CLI's log first, then the platform's API for the job, its annotations and its test report: each read of the
// PR's own run and job (the check's link from the PR's checks), under a size limit, as data (ci-reports.js).
// The likely cause of an empty CLI log (#639, not confirmed): `gh run view --log-failed` answers nothing, with exit 0,
// when it cannot match the job's steps to the files of the run's log archive, which are named after the job and its
// steps (a `/` in a matrix shard's `e2e (10/15)` is not kept in a file name); the REST API serves the job's log by id.
const API_CHARS = 512 * 1024; // what is read of a job's whole log or of a JSON answer (the end of a longer one)
const ARTIFACT_BYTES = 200 * 1024 * 1024;
const ARTIFACT_TIMEOUT = 180000;
const SOURCES = /** @type {Record<string, string>} */ ({
  link: "the check's link", cli: "the CLI's log", api: "the job's log through the API", annotations: "the job's annotations",
  artifact: "the job's test report artifact", trace: "the job's trace", job: 'the job', test_report: "the pipeline's test report",
});

const lastLine = (s) => String(s || '').trim().split(/\r?\n/).pop()?.slice(0, 200) || 'no message';
// a runner call → { ok, output, why } (why: an empty answer or the failure, never thrown)
async function call(run, c, opts) {
  const r = await Promise.resolve().then(() => run(c.cli, c.args, opts)).catch(() => null);
  if (!r) return { ok: false, output: '', why: `${c.cli} could not run` };
  const output = String(r.output || '');
  if (Number(r.exit_code) !== 0) return { ok: false, output, why: `${c.cli} ${c.args[0]} failed (exit ${r.exit_code}): ${lastLine(output)}` };
  return { ok: true, output, why: output.trim() ? 'no text to read' : 'came back empty' };
}
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// what was read, with the ways that failed before it named first (the agent knows where it comes from)
function found(log, source, tried) {
  const before = tried.length ? `(read from ${SOURCES[source]}; ${tried.map((x) => `${SOURCES[x.source]}: ${x.why}`).join('; ')})\n` : '';
  return { log: `${before}${log}`, source, tried };
}

// GitHub's annotations of the job's check run → text; Actions' own "Process completed with exit code N" says nothing
const GENERIC_NOTE = /^Process completed with exit code \d+\.?$/;
function annotationsText(list) {
  const notes = (Array.isArray(list) ? list : []).filter((a) => a && a.annotation_level !== 'notice' && !GENERIC_NOTE.test(String(a.message || '').trim()));
  notes.sort((a, b) => (a.annotation_level === 'failure' ? 0 : 1) - (b.annotation_level === 'failure' ? 0 : 1));
  return notes.length ? cap(notes.slice(0, 30).map((a) => `${a.annotation_level === 'failure' ? '✖' : '!'} ${a.path || ''}${a.start_line ? `:${a.start_line}` : ''}${a.title ? ` ${a.title}` : ''}\n    ${String(a.message || '').split('\n').slice(0, 8).join('\n    ')}`).join('\n')) : null;
}
const cap = (s) => (s.length > LOG_CHARS ? `${s.slice(0, LOG_CHARS)}\n… (cut at ${LOG_CHARS} characters)` : s);

// an artifact of the job: its name holds the job's words and the same numbers in the same order (job `e2e (10/15)`
// → `e2e-results-10-of-15`, not `e2e-results-1-of-15`)
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function artifactOfJob(artifact, job) {
  const a = words(artifact);
  const j = words(job);
  const nums = (w) => w.filter((x) => /^\d+$/.test(x)).join(',');
  return !!j.length && j.every((x) => a.includes(x)) && nums(a) === nums(j);
}

// a finished run's artifact does not change: its failed tests, by repository, run and name
const ARTIFACT_CACHE = new Map();
async function readArtifact(t, ids, job, run) {
  const r = await call(run, github.runArtifactsCommand(t, ids), { keep: API_CHARS });
  const list = r.ok ? parse(r.output)?.artifacts : null;
  if (!Array.isArray(list)) return { why: r.ok ? 'the list of artifacts did not parse' : r.why };
  const mine = list.filter((a) => a && !a.expired && artifactOfJob(a.name, job));
  if (!mine.length) return { why: list.length ? `none of the run's ${list.length} artifacts is this job's` : 'the run has no artifact' };
  const a = mine[0];
  if (Number(a.size_in_bytes) > ARTIFACT_BYTES) return { why: `${a.name} is over the ${ARTIFACT_BYTES / 1024 / 1024} MB limit` };
  const key = `${t.host}/${t.repo}:${ids.run}:${a.name}`;
  if (ARTIFACT_CACHE.has(key)) return ARTIFACT_CACHE.get(key);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'craftorio-ci-'));
  try {
    const d = await call(run, github.artifactDownloadCommand(t, ids, a.name, dir), { timeout: ARTIFACT_TIMEOUT });
    if (!d.ok) return { why: d.why };
    const text = formatFailures(reportFailures(dir));
    const res = text ? { log: `${text}\n(from the artifact ${a.name})` } : { why: `${a.name} holds no test report with a failed test` };
    ARTIFACT_CACHE.set(key, res);
    if (ARTIFACT_CACHE.size > 50) ARTIFACT_CACHE.delete(ARTIFACT_CACHE.keys().next().value);
    return res;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function readGithubJob(t, check, run, { artifacts, shape }) {
  const ids = checkRunOf(check.url);
  if (!ids) return { log: null, source: null, tried: [{ source: 'link', why: 'not a GitHub Actions job (a commit status or another CI)' }] };
  const tried = [];
  let r = await call(run, github.jobLogCommand(t, ids));
  let log = r.ok ? shape(ghLogLines(r.output)) : null;
  if (log) return found(log, 'cli', tried);
  tried.push({ source: 'cli', why: r.why });
  r = await call(run, github.jobLogApiCommand(t, ids), { keep: API_CHARS });
  log = r.ok ? shape(apiLogLines(r.output)) : null;
  if (log) return found(log, 'api', tried);
  tried.push({ source: 'api', why: r.why });
  r = await call(run, github.jobAnnotationsCommand(t, ids), { keep: API_CHARS });
  log = r.ok ? annotationsText(parse(r.output)) : null;
  if (log) return found(log, 'annotations', tried);
  tried.push({ source: 'annotations', why: r.ok ? 'none but the exit code' : r.why });
  if (artifacts) {
    const a = await readArtifact(t, ids, check.name, run);
    if (a.log) return found(a.log, 'artifact', tried);
    tried.push({ source: 'artifact', why: a.why });
  }
  return { log: null, source: null, tried };
}

async function readGitlabJob(t, check, run, shape) {
  const job = gitlab.jobIdOf(check.url);
  if (!job) return { log: null, source: null, tried: [{ source: 'link', why: 'not a GitLab job' }] };
  const tried = [];
  const r = await call(run, gitlab.jobTraceCommand(t, job), { keep: API_CHARS });
  const log = r.ok ? shape(traceLines(r.output)) : null;
  if (log) return found(log, 'trace', tried);
  tried.push({ source: 'trace', why: r.why });
  const j = await call(run, gitlab.jobCommand(t, job), { keep: API_CHARS });
  const info = j.ok ? parse(j.output) : null;
  const pipeline = Number(info?.pipeline?.id) || 0;
  if (!pipeline) {
    tried.push({ source: 'job', why: j.ok ? 'its pipeline is unknown' : j.why });
    return { log: null, source: null, tried };
  }
  const rep = await call(run, gitlab.pipelineTestReportCommand(t, pipeline), { keep: API_CHARS });
  const text = rep.ok ? formatFailures(gitlabReportFailures(parse(rep.output), String(info.name || check.name || ''))) : null;
  if (text) return found(text, 'test_report', tried);
  tried.push({ source: 'test_report', why: rep.ok ? 'no failed test in it' : rep.why });
  if (info.failure_reason) tried.push({ source: 'job', why: `GitLab's failure reason: ${String(info.failure_reason).slice(0, 100)}` });
  return { log: null, source: null, tried };
}

// #639: a failed check ({ url, name }) → { log (text or null), source, tried: [{ source, why }] }: what was read and
// each way that failed. artifacts: also download the job's test report artifact (the PR watcher, not a screen).
// The runner: (cli, args, { keep, timeout }?) → { exit_code, output }.
// tail: a log's last LOG_LINES lines (the Pull requests screen's excerpt, #229) instead of its failures first.
async function readFailedJob(t, check, run, { artifacts = false, tail = false } = {}) {
  if (!run) return { log: null, source: null, tried: [] };
  const shape = tail ? tailOf : failuresFirst;
  if (t?.platform && resolvePlatform(t.platform).id === gitlab.id) return readGitlabJob(t, check, run, shape);
  return readGithubJob(t, check, run, { artifacts, shape });
}

// #229: a failed check's log excerpt through the runner (cli, args) → { exit_code, output }; null when unread
// (#230: a GitLab job's trace on an MR; #639: the other ways when the CLI's log is empty)
async function readCheckLog(t, check, run) {
  return (await readFailedJob(t, check, run, { tail: true })).log;
}

// #397/#402: what a failed job's log says when the runner or the infrastructure, not the code, failed it: a re-run may
// pass, no code change helps. The one copy (probes.js runnerFailure, pr-watcher.js classifyFailure). Extend it when a
// new case is seen, each one a line a code change cannot cause: a bare "Error response from daemon" is not one (a
// wrong image name or a missing registry login is the workflow's error).
const RUNNER_FAILURES = [
  /failed to set up container networking/i,
  /driver failed programming external connectivity/i,
  /failed to create endpoint/i,
  /network \S+ not found/i,
  /cannot connect to the docker daemon/i,
  /runner has received a shutdown signal/i,
  /lost communication with the server/i,
  /error response from daemon:.*(?:503|service unavailable|i\/o timeout|tls handshake timeout)/i,
  /\b(?:502 bad gateway|503 service unavailable|504 gateway time-?out)\b/i,
  /job failed \(system failure\)/i,
  /no space left on device/i,
];
// #442: a GitHub log line's text without `gh run view --log-failed`'s job, step and time prefixes (or a raw log's time)
const lineText = (l) => l.replace(/^[^\t]*\t[^\t]*\t(?=\d{4}-\d\d-\d\dT)/, '').replace(/^\uFEFF?(?:\d{4}-\d\d-\d\dT[\d:.]+Z ?)?/, '');
// #442: GitHub echoes a step's `run:` script from `##[group]Run …` to the next `##[endgroup]`: what the job was told
// to do (a retry loop's `echo "…no space left on device…"`), not what it printed
const SCRIPT_START = /^##\[group\]Run\b/;
const GROUP_END = /^##\[endgroup\]/;
// a log → its first output line matching RUNNER_FAILURES (trimmed), or null; the echoed scripts are skipped (#442)
function runnerFailure(log) {
  let script = false;
  for (const l of String(log || '').split(/\r?\n/)) {
    const text = lineText(l);
    if (script) script = !GROUP_END.test(text);
    else if (SCRIPT_START.test(text)) script = true;
    else if (RUNNER_FAILURES.some((re) => re.test(l))) return l.trim().slice(0, 300);
  }
  return null;
}

module.exports = {
  checkRunOf,
  LOG_LINES,
  logExcerpt,
  readCheckLog,
  readFailedJob,
  readJobLog,
  RUNNER_FAILURES,
  runnerFailure,
  traceExcerpt,
};
