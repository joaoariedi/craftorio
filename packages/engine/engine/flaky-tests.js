// @ts-check
// The project's known flaky tests (#697): one JSON list per project, at the path the caller gives
// (the engine: <workspace>/backlog/flaky-tests/<project id>.json, base-health-store.js flakyListPath);
// a missing file is an empty list. A test is known by its file and its name (suite-failures.js sameTest).
// Entry: { file, test, count, platforms: [unique], last_at, times: [ISO, the last TIMES_KEPT], green_streak, step? }.
// Who records: a run's suite step (suite-flaky.js, with its step id), the PR's CI rerun (pr-watcher.js) and the
// base check (packages/engine/domains/project/base-health.js, #613).
// What counts as flaky: a test that failed and then passed on the same commit, in a run (suite-flaky.js
// rerunFailedAlone: it failed in the whole round and passed rerun alone) or in the CI (pr-watcher.js:
// the red jobs whose only failures were known flaky tests went green on their one rerun). Never a test
// of a file the change touches, never one that fails twice alone (both stay real failures).
// How it leaves the list: FLAKY_GREEN_TO_LEAVE green in a row (recordGreen); a flaky failure between greens
// starts the streak again (recordRoundGreen: a whole round of the step that recorded it, passed, is a green for
// each listed test it did not meet as flaky). Fixed: the owner deletes its entry from the JSON file (removeFlaky
// is the helper, no screen calls it yet). flakyRanking: the most frequent first (no screen shows it yet).
// ciFlakyRerun: a red CI whose only failures are known flaky tests reruns those jobs once;
// recordCiRerun: the rerun went green, each failure counted once more (source 'ci'); also a red head whose same
// jobs went green later on the same head (pr-watcher.js), which is how a test first enters from the CI.
// timesThisWeek: "4th time this week" (the ordinal: packages/shared/i18n.js formatOrdinal).

'use strict';

const fs = require('fs');
const { writeJson } = require('./json-file');
const { sameTest } = require('./suite-failures');

const FLAKY_GREEN_TO_LEAVE = 20;
const TIMES_KEPT = 50;
const WEEK_MS = 7 * 86400e3;

/** @typedef {{ file: string, test: string }} TestId */
/** @typedef {TestId & { count: number, platforms: string[], last_at: string, times: string[], green_streak: number, step?: string | null }} FlakyEntry */

/** @param {string} listPath @returns {FlakyEntry[]} */
function readList(listPath) {
  try {
    const data = JSON.parse(fs.readFileSync(listPath, 'utf8'));
    return Array.isArray(data?.tests) ? data.tests : [];
  } catch { return []; }
}

/** @param {string} listPath @param {FlakyEntry[]} tests */
const writeList = (listPath, tests) => writeJson(listPath, { tests });

// both named: a failure without a file or a name is never matched
/** @param {TestId} a @param {TestId} b */
const same = (a, b) => Boolean(a?.file && a?.test && b?.file && b?.test) && sameTest(a, b);

/** @param {string} listPath @param {TestId} t @returns {FlakyEntry | null} */
function knownFlaky(listPath, t) {
  return readList(listPath).find((e) => same(e, t)) || null;
}

// step: the suite step that met it ('suite', 'e2e'…); the CI and the base check leave it as it was
/** @param {string} listPath @param {TestId & { platform?: string, at?: string, source?: string, step?: string | null }} rec @returns {FlakyEntry} */
function recordFlaky(listPath, { file, test, platform, at, step }) {
  const tests = readList(listPath);
  const when = at || new Date().toISOString();
  let entry = tests.find((e) => same(e, { file, test }));
  if (!entry) {
    entry = { file, test, count: 0, platforms: [], last_at: when, times: [], green_streak: 0 };
    tests.push(entry);
  }
  if (step) entry.step = step;
  entry.count += 1;
  if (platform && !entry.platforms.includes(platform)) entry.platforms.push(platform);
  entry.last_at = when;
  entry.times = [...(entry.times || []), when].slice(-TIMES_KEPT);
  entry.green_streak = 0;
  writeList(listPath, tests);
  return entry;
}

// a green of a known flaky test; the FLAKY_GREEN_TO_LEAVE-th in a row takes it out (null)
/** @param {string} listPath @param {TestId} t @returns {FlakyEntry | null} */
function recordGreen(listPath, t) {
  const tests = readList(listPath);
  const entry = tests.find((e) => same(e, t));
  if (!entry) return null;
  entry.green_streak = (entry.green_streak || 0) + 1;
  const leaves = entry.green_streak >= FLAKY_GREEN_TO_LEAVE;
  writeList(listPath, leaves ? tests.filter((e) => e !== entry) : tests);
  return leaves ? null : entry;
}

// a fixed test leaves the list
/** @param {string} listPath @param {TestId} t */
function removeFlaky(listPath, t) {
  const tests = readList(listPath);
  const kept = tests.filter((e) => !same(e, t));
  if (kept.length === tests.length) return false;
  writeList(listPath, kept);
  return true;
}

// a whole suite round of the step stepId that passed: a green for each listed test that step recorded and the
// round did not meet as flaky. Never a round of another step (the unit suite does not run the scenarios), nor an
// E2E round that ran only part of the scenarios (scenarios.ran < total); an entry with no step (met only by the CI
// or the base check) gets no green until a run's step meets it
/** @param {string} listPath @param {{ status?: string, scope?: string, flaky?: { file: string }[], scenarios?: { ran?: number, total?: number } | null }} output @param {{ stepId?: string | null }} [opts] */
function recordRoundGreen(listPath, output, { stepId = null } = {}) {
  if (!listPath || !stepId || output?.status !== 'pass' || output.scope !== 'full') return;
  const sc = output.scenarios;
  // a selected E2E round (suite-step.js selectedScenarios): a green only when it ran them all
  if (sc && !(sc.ran != null && sc.total != null && Number(sc.ran) >= Number(sc.total))) return;
  const met = new Set((output.flaky || []).map((f) => f.file));
  for (const e of readList(listPath)) if (e.step === stepId && !met.has(e.file)) recordGreen(listPath, e);
}

/** @param {string} listPath @returns {FlakyEntry[]} */
function flakyRanking(listPath) {
  return readList(listPath).sort((a, b) => (b.count - a.count) || String(b.last_at).localeCompare(String(a.last_at)));
}

// jobs: the red CI jobs [{ id, name, failures: [{ file, test }] }]
/** @param {string} listPath @param {{ id: any, name?: string, failures?: TestId[] }[]} jobs */
function ciFlakyRerun(listPath, jobs) {
  const none = { rerun: [], reason: '' };
  if (!jobs?.length || jobs.some((j) => !j.failures?.length)) return none;
  const tests = readList(listPath);
  const failures = jobs.flatMap((j) => j.failures || []);
  if (!failures.every((f) => tests.some((e) => same(e, f)))) return none;
  const names = [...new Set(failures.map((f) => f.file))];
  return { rerun: jobs.map((j) => j.id), reason: `only known flaky tests failed (${names.join(', ')}): rerunning ${jobs.length === 1 ? 'the job' : `the ${jobs.length} jobs`} once` };
}

/** @param {string} listPath @param {{ jobs: { failures?: TestId[] }[], passed: boolean, platform?: string, at?: string }} rec */
function recordCiRerun(listPath, { jobs, passed, platform, at }) {
  if (!passed) return [];
  return (jobs || []).flatMap((j) => j.failures || []).map((f) => recordFlaky(listPath, { file: f.file, test: f.test, platform, at, source: 'ci' }));
}

// how many of the entry's times fall in the 7 days up to now
/** @param {FlakyEntry | null} entry @param {Date} now */
function timesThisWeek(entry, now) {
  const end = now.getTime();
  return (entry?.times || []).filter((t) => { const ms = Date.parse(t); return ms <= end && end - ms < WEEK_MS; }).length;
}

module.exports = {
  ciFlakyRerun,
  FLAKY_GREEN_TO_LEAVE,
  flakyRanking,
  knownFlaky,
  recordCiRerun,
  recordFlaky,
  recordGreen,
  recordRoundGreen,
  removeFlaky,
  timesThisWeek,
};
