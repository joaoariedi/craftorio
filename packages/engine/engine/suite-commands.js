// @ts-check
// #575: a suite round over every test command of the project (test-commands.js detectTestCommands), each run in
// its own folder by runSuite itself (suite-step.js), one after the other, as one result.
// - detectedEntries(command, cwd) → the entries to run one by one, or null: the step's command is empty or is the
//   detected commands' joined line (joinTestCommands, what a run's test_command default holds), and there is more
//   than one, or the one there is lives in a subfolder. Another line in the joined shape (a subset the person kept,
//   an older default) gives only its own parts (splitTestCommands), each run in its folder: a typed command always
//   wins. Any other command is one the person typed: null, it runs once,
//   as before (a project with one command at its root too).
// - runEach(entries, args, runSuite) → runSuite's output for all of them: status fail when one fails (one red makes
//   the round red), else blocked when one could not run, else pass (not_run when none ran a test); `commands`
//   [{ folder, command, status, log, note }] (note: countsNote) and the message say which ran and how each ended; failures, flaky and
//   pre-existing ones gathered (a subfolder's paths prefixed with it); passed / failed / durations summed. Each
//   entry's log is suite-<round>-<n>.log, its base check runs in the same folder of the base checkout (its logs
//   suite-<round>-<n>-base.log, its cached base results under the folder's name) and its failures are classed
//   against the run's changed files of that folder. A files
//   round gives each entry the files of its folder (Python files to pytest, the others to the rest); an entry
//   left with none does not run.
// - missingPythonDeps(command, text, code, cwd) → a blocked round's fields (failure_kind 'environment', reason
//   naming the modules), or null: a Python round whose only errors are modules that are not installed
//   ("No module named 'fastapi'", not one of the project's own folders) says so instead of failing.

const path = require('path');
const fs = require('fs');
const { countsNote } = require('./suite-counts'); // #578
const {
  joinTestCommands,
  prefixed,
  splitTestCommands,
  underFolder,
} = require('./suite-command-parts');
const { detectTestCommands } = require('./test-commands');

// quoted from an import ("No module named 'fastapi'"), bare from `python -m pytest` ("No module named pytest")
const MISSING_MODULE = /No module named ['"]?([\w.]*\w)['"]?/g;
const PYTHON_COMMAND = /\b(pytest|python3?|py)\b/;
const isPython = (command) => PYTHON_COMMAND.test(String(command || ''));

function detectedEntries(command, cwd) {
  const typed = String(command || '').trim();
  const entries = detectTestCommands(cwd);
  const several = entries.length > 1 || (entries.length === 1 && entries[0].folder !== '.');
  if (!typed || typed === joinTestCommands(entries)) return several ? entries : null;
  // a line in joinTestCommands' shape the person kept (a subset of the default) or an older default: its own parts,
  // each in its folder, never more (a typed command always wins); never one shell line: cmd.exe's parentheses do
  // not keep a `cd` inside them
  return splitTestCommands(typed);
}

// the files of a files round that belong to an entry, relative to its folder; null: the round is not a files round
function filesFor(entry, files) {
  if (!Array.isArray(files)) return null;
  return underFolder(entry.folder, files).filter((f) => /\.py$/.test(f) === isPython(entry.command));
}

// the run's changed files (a list or a getter of repository paths) seen from the entry's folder, so that the
// failures of a subfolder are classed against the change (affected-tests.js classifyFailures)
function changedIn(changedFiles, folder) {
  if (changedFiles == null || folder === '.') return changedFiles;
  return () => {
    const all = typeof changedFiles === 'function' ? changedFiles() : changedFiles;
    return Array.isArray(all) ? underFolder(folder, all) : all;
  };
}

const folderKey = (folder) => folder.replace(/[^\w.-]/g, '_');

// the base checkout (and its last green commit) seen from the entry's folder, asked once for every entry
function inFolder(getter, folder) {
  if (typeof getter !== 'function') return getter;
  let once = null;
  return async () => {
    once ??= Promise.resolve(getter());
    const b = await once;
    return b?.dir && folder !== '.' ? { ...b, dir: path.join(b.dir, folder) } : b;
  };
}

const ENDED = { pass: 'passed', fail: 'failed', blocked: 'could not run', not_run: 'ran no test' };
const sum = (outs, k) => (outs.every((o) => o[k] == null) ? null : outs.reduce((n, o) => n + (o[k] || 0), 0));

async function runEach(entries, args, runSuite) {
  const { cwd, round, logName, files, base, lastGreenBase, changedFiles, baseCacheDir } = args;
  const outs = [];
  const commands = [];
  for (const [i, entry] of entries.entries()) {
    const own = filesFor(entry, files);
    if (own && !own.length) continue;
    const stem = `${logName || `suite-${round}`}-${i + 1}`;
    const o = await runSuite({
      ...args,
      command: entry.command,
      cwd: path.join(cwd, entry.folder),
      logName: stem,
      baseLogStem: stem,
      changedFiles: changedIn(changedFiles, entry.folder),
      // a subfolder's base results keyed apart: backend/main_test.go and worker/main_test.go are both main_test.go
      baseCacheDir: baseCacheDir && entry.folder !== '.' ? path.join(baseCacheDir, folderKey(entry.folder)) : baseCacheDir,
      files: own,
      base: inFolder(base, entry.folder),
      lastGreenBase: inFolder(lastGreenBase, entry.folder),
    });
    for (const k of ['failures', 'flaky', 'preexisting', 'preexisting_failures']) o[k] = (o[k] || []).map((f) => (f && typeof f === 'object' ? {
      ...f, file: prefixed(entry.folder, f.file), ...(k === 'failures' && o.log ? { suiteLog: o.log } : {}),
    } : f));
    outs.push(o);
    commands.push({ folder: entry.folder, command: o.command || entry.command, step_command: entry.command,
      status: o.status, log: o.log, human_log: o.human_log, note: countsNote(o) });
  }
  if (!outs.length) return runSuite({ ...args, command: entries[0].command, files: [] });
  const status = ['fail', 'blocked', 'pass'].find((s) => outs.some((o) => o.status === s)) || 'not_run';
  const worst = outs.find((o) => o.status === status) || outs[0];
  const all = (k) => outs.flatMap((o) => o[k] || []);
  const ran = commands.map((c) => `\`${c.command}\`${c.folder === '.' ? '' : ` in ${c.folder}/`} ${ENDED[c.status] || c.status}${c.note}`).join(', ');
  const others = outs.filter((o) => o.status !== 'pass' && o.message).map((o) => o.message).join(' ');
  return {
    ...worst,
    status,
    command: joinTestCommands(entries),
    // #601: the joined line as given, not one entry's (each entry's own command is wrapped by runSuite)
    step_command: joinTestCommands(entries),
    commands,
    exit_code: outs.find((o) => o.exit_code)?.exit_code ?? worst.exit_code,
    duration_ms: outs.reduce((n, o) => n + (o.duration_ms || 0), 0),
    // #610: each command's wait for the suite slot
    ...(outs.some((o) => o.slot_waited_ms) ? { slot_waited_ms: outs.reduce((n, o) => n + (o.slot_waited_ms || 0), 0) } : {}),
    timed_out: outs.some((o) => o.timed_out),
    passed: sum(outs, 'passed'),
    failed: sum(outs, 'failed'),
    in_change: sum(outs, 'in_change') ?? undefined,
    outside_change: sum(outs, 'outside_change') ?? undefined,
    cannot_tell: sum(outs, 'cannot_tell') ?? undefined, // #684
    failures: all('failures'),
    flaky: all('flaky'),
    preexisting: all('preexisting'),
    preexisting_failures: all('preexisting_failures'),
    new_baselines: all('new_baselines'),
    running: all('running'),
    reason: outs.filter((o) => o.reason).map((o) => `${o.command}: ${o.reason}`).join('; ') || null,
    message: `The suite ${status === 'pass' ? 'passed' : status === 'fail' ? 'failed' : status === 'blocked' ? 'could not run' : 'ran no test'} in round ${round}: ${ran}.${others ? ` ${others}` : ''}`,
  };
}

// a module the project holds itself (a folder or a file at its root or under src/) is not a dependency
const ownModule = (cwd, name) => {
  const top = name.split('.')[0];
  return ['', 'src'].some((d) => [top, `${top}.py`].some((f) => { try { return fs.existsSync(path.join(cwd, d, f)); } catch { return false; } }));
};

function missingPythonDeps(command, text, code, cwd) {
  if (!isPython(command) || code === 0 || /^FAILED\s/m.test(String(text || ''))) return null;
  const modules = [...new Set([...String(text || '').matchAll(MISSING_MODULE)].map((m) => m[1]))].filter((m) => !ownModule(cwd, m));
  if (!modules.length) return null;
  const named = modules.slice(0, 5).map((m) => `No module named '${m}'`).join(', ');
  return {
    status: 'blocked',
    failure_kind: 'environment',
    reason: `the Python dependencies are not installed (${named}): install them in the checkout (a .venv with \`pip install -r requirements.txt\` or \`pip install -e .\`) and retry`,
    cause: `${modules.join(', ')}: not installed in the checkout the tests ran in`,
  };
}

module.exports = {
  detectedEntries,
  filesFor,
  missingPythonDeps,
  runEach,
};
