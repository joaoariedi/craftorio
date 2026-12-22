// @ts-check
// Flaky under load (#146), for runSuite (packages/engine/engine/suite-step.js) after a red round that
// did not time out (a timed-out one is #396's rerunAlone): each file that failed reruns alone once on
// the branch (at most FLAKY_RERUN_MAX files: more is a broken change, not load). A failure the engine
// or the runner made up (suite-text.js isSyntheticFailure: a dead runner group, the mock flow) names
// no test of its file and is never rerun. An E2E scenario reruns by its own tag, anchored like #93
// (`@issue-<n>(?![0-9])`, else its first @tag): a round with `--grep` swaps it for the tags (and drops
// #218's `--changed` / `--screens`, which would add the changed screens' suites back); a round
// without one adds `--grep` to the command filtered to the `.feature` file. A scenario without a tag
// reruns its whole file (or, in a `--grep` round, not at all); a command that cannot take files is not
// rerun. A file that passes alone, with tests run (testsRan), leaves out.failures for out.flaky
// ({ file, failures: the round's, alone: runFileAlone's result }), named in the step's message and
// suiteMessage (the gate, the Supervisor); nothing is quarantined. One that fails or hangs alone too,
// or exits 0 with no test run, stays a failure, as before.
// #697 (flaky-tests.js): a file the change touches (changed: changedFiles()) is never flaky, even when it
// passes alone: it stays a failure, not recorded. With `flaky.listPath`, each test of a file that passed
// alone is recorded in the project's list (platform, now), and its out.flaky entry adds `known` (it was
// in the list before), `count` (the list's) and `week` (its times in the 7 days up to now): the message
// says "passed alone, 4th time this week". mockFlaky: the simulation's `flaky` round (MOCK_FLAKY_FILE).

'use strict';

const { formatOrdinal } = require('@craftorio/shared/i18n');
const { isSyntheticFailure, plural } = require('./suite-text');
const {
  knownFlaky,
  recordFlaky,
  timesThisWeek,
} = require('./flaky-tests');

// the step's message is English (engine lines are never translated)
/** @param {number} n */
const ordinal = (n) => formatOrdinal(n, 'en');

const FLAKY_RERUN_MAX = 10;
const MOCK_FLAKY_FILE = 'test/simulated-flaky.test.js';
// #697: the simulated flaky history: met 3 times earlier this week, this is its 4th
const MOCK_FLAKY_WEEK = 4;
const GREP = /--grep(=|\s+)("[^"]*"|'[^']*'|\S+)/;
// #218: scripts/e2e.js's selection (`--changed <base>`, `--screens <a,b>`) adds whole screen suites to the
// grep: the rerun alone drops it, so only the failed scenarios' tags run
const SELECTION = /\s--(?:changed|screens)(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/g;

// The scenario's tag to grep, anchored; null without one
function scenarioTag(name) {
  const issue = String(name || '').match(/@issue-\d+/);
  if (issue) return `${issue[0]}(?![0-9])`;
  const tag = String(name || '').match(/@[\w-]+/);
  return tag ? `${tag[0]}(?![\\w-])` : null;
}

// The failures' tags as one --grep value, or null when one has none
function grepOf(failures) {
  const tags = failures.map((f) => scenarioTag(f.test));
  return !tags.length || tags.includes(null) ? null : `"${[...new Set(tags)].join('|')}"`;
}

// The command that reruns one failed file alone, or null when it cannot: a `--grep` round greps the
// failures' tags (null when one has none); any other command: filtered() (suite-step's filteredCommand),
// with `--grep` the tags for a `.feature` file whose scenarios all have one.
function aloneCommand(command, failures, filtered, file = '') {
  const grep = grepOf(failures);
  if (GREP.test(command)) return grep ? command.replace(SELECTION, '').replace(GREP, () => `--grep ${grep}`) : null;
  const cmd = filtered();
  return cmd && grep && /\.feature$/i.test(file) ? `${cmd} --grep ${grep}` : cmd;
}

// out: runSuite's output (failures, flaky); commandFor(file, failures) → the command or null;
// runAlone(file, cmd, n) → runFileAlone's { status, ms, log, … } plus tests_ran (n: the rerun's number, for its log).
// changed: the files the change touches (never flaky, #697); flaky: { listPath, platform, now, step: the suite step's id } (#697).
/** @param {any} out @param {{ signal?: AbortSignal | null, log?: (level: string, text: string) => void, commandFor: Function, runAlone: Function, changed?: string[], flaky?: { listPath?: string | null, platform?: string, now?: () => Date, step?: string | null } }} opts */
async function rerunFailedAlone(out, { signal, log = () => {}, commandFor, runAlone, changed = [], flaky = {} }) {
  const inChange = new Set((changed || []).map((f) => String(f).split('\\').join('/')));
  const byFile = new Map();
  for (const f of out.failures) {
    if (!f.file || isSyntheticFailure(f)) continue;
    if (!byFile.has(f.file)) byFile.set(f.file, []);
    byFile.get(f.file).push(f);
  }
  // a file the runner also reported with a made-up failure keeps it: never rerun
  for (const f of out.failures) if (isSyntheticFailure(f)) byFile.delete(f.file);
  const files = [...byFile.keys()];
  if (files.length > FLAKY_RERUN_MAX) log('info', `suite: ${plural(files.length, 'file')} failed: only the first ${FLAKY_RERUN_MAX} rerun alone`);
  let n = 0;
  for (const file of files.slice(0, FLAKY_RERUN_MAX)) {
    if (signal?.aborted) break;
    const failures = byFile.get(file);
    const cmd = commandFor(file, failures);
    if (!cmd) continue;
    n += 1;
    log('info', `suite: ${file} failed in the whole round: rerunning it alone once`);
    const alone = await runAlone(file, cmd, n);
    if (alone.status !== 'pass') continue;
    if (alone.tests_ran === false) { log('warn', `suite: ${file} exits 0 alone but no test ran: still a failure`); continue; }
    // #697: never hides a real failure: a file the change touches stays a failure, not recorded
    if (inChange.has(file)) { log('warn', `suite: ${file} passes alone but the change touches it: still a failure`); continue; }
    log('info', `suite: ${file} passes alone: flaky under load, not counted`);
    out.failures = out.failures.filter((f) => !failures.includes(f));
    out.flaky.push({ file, failures, alone, ...recordAll(file, failures, flaky) });
  }
}

// #697: each test of a file that passed alone, recorded in the project's list: { known, count, week }
/** @param {string} file @param {any[]} failures @param {{ listPath?: string | null, platform?: string, now?: () => Date, step?: string | null }} flaky */
function recordAll(file, failures, { listPath, platform = process.platform, now = () => new Date(), step = null }) {
  if (!listPath) return {};
  const at = now();
  let known = false;
  let top = null;
  for (const f of failures) {
    if (!f.test) continue;
    known = known || Boolean(knownFlaky(listPath, { file, test: f.test }));
    const entry = recordFlaky(listPath, { file, test: f.test, platform, at: at.toISOString(), source: 'run', step });
    if (!top || entry.count > top.count) top = entry;
  }
  return top ? { known, count: top.count, week: timesThisWeek(top, at) } : {};
}

// #697: the simulation's `flaky` round: the failures of MOCK_FLAKY_FILE passed alone, a known flaky test
/** @param {any} out */
function mockFlaky(out) {
  const failures = out.failures.filter((f) => f.file === MOCK_FLAKY_FILE);
  if (!failures.length) return;
  out.failures = out.failures.filter((f) => !failures.includes(f));
  out.flaky.push({ file: MOCK_FLAKY_FILE, failures, alone: { status: 'pass', ms: 0 }, known: true, count: MOCK_FLAKY_WEEK, week: MOCK_FLAKY_WEEK });
}

// ", 4th time this week" (#697), '' without the list's count
/** @param {any} f */
const oftenNote = (f) => (f.week ? `, ${ordinal(f.week)} time this week` : f.count ? `, ${ordinal(f.count)} time` : '');

// The step message's note: '' without flaky files
/** @param {any[]} flaky */
const flakyNote = (flaky) => (flaky?.length ? ` (${plural(flaky.length, 'file')} flaky under load not counted: ${flaky.map((f) => `${f.file} passed alone${oftenNote(f)}`).join('; ')})` : '');

// suiteMessage's block: [] without flaky files
/** @param {any[]} flaky */
function flakyLines(flaky) {
  if (!flaky?.length) return [];
  return ['Flaky under load (failed in the whole round, passed alone; not counted, recorded in the project\'s flaky tests):',
    ...flaky.map((f) => `- ${f.file}: ${f.failures?.[0]?.test || 'failed'} in the round, passed alone in ${(Number(f.alone?.ms || 0) / 1e3).toFixed(1)} s${oftenNote(f)}${f.alone?.log ? ` (log ${f.alone.log})` : ''}`)];
}

module.exports = {
  aloneCommand,
  flakyLines,
  flakyNote,
  MOCK_FLAKY_FILE,
  mockFlaky,
  rerunFailedAlone,
};
