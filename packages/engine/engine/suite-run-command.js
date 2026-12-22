// @ts-check
// How the suite step runs a command (from suite-step.js, #570's 1,000-line cap): `runCommand` runs it
// in a shell with its whole output in a log, stops it on the step's own timeout or (#570,
// suite-stall.js) once nothing moved, and leaves nothing behind (#390); `runningTestFiles` names the
// test files a cut round had not finished (#210).

const fs = require('fs');
const { spawn } = require('child_process');
const { TEST_FILE } = require('./filtered-command');
const { fileOf } = require('./output-lines');
const { processTreeCommands, processTreeCpu, stopProcessesIn } = require('./processes');
const { killTree, OWN_GROUP } = require('./providers');
const { minutes, stallWatch } = require('./suite-stall');

// The test files a list of processes runs, one per process (a runner listing many files is not one):
// what a timed-out suite had not finished.
function runningTestFiles(procs, cwd) {
  const files = new Set();
  // macOS: the processes show the real path (/private/var/…) of a folder reached through a link (/var/…)
  let real = cwd;
  try { real = require('fs').realpathSync(cwd); } catch { /* the folder is gone */ }
  for (const p of procs) {
    const found = String(p.cmd || '').match(TEST_FILE) || [];
    if (found.length === 1) files.add(fileOf(found[0], real !== cwd && found[0].startsWith(real) ? real : cwd));
  }
  return [...files].sort();
}

// Runs `command` in a shell in cwd, its whole output into logFile → { code, timedOut, stalled, idleMs,
// error, running }; running: on a timeout or a stall, the test files still running. Never rejects.
// timeoutMs: a limit on the total time, only when it is a positive number (#570: none by default).
// stallMs (#570): the command is stopped (timedOut and stalled true, idleMs) once nothing moved for that
// long: no output and its process tree used under BUSY_SHARE of one core (treeCpu, every pollMs). A
// tree whose CPU cannot be read counts as moving: silence alone never stops a command.
// onSpawn(pid): the shell's process, for the memory guard (#276).
// It leaves nothing behind (#390): once the command has ended, timed out or been stopped, what its
// process group still holds is stopped and, unless `sweep` is false (a folder the run does not own),
// every process still running from cwd (packages/engine/engine/processes.js: test workers orphaned when their
// runner ended, which taskkill /T can no longer find from the dead shell), named in the log.
function runCommand({ command, cwd, env, timeoutMs, stallMs = null, pollMs = null, treeCpu = processTreeCpu, signal, logFile, onSpawn, sweep = true }) {
  const childEnv = { ...env };
  // the engine may run inside Electron as node: the suite's own Electron children must not
  delete childEnv.ELECTRON_RUN_AS_NODE;
  delete childEnv.CLAUDECODE;
  return new Promise((resolve) => {
    const out = fs.createWriteStream(logFile, { flags: 'a' });
    let child;
    try {
      child = spawn(command, { cwd, env: childEnv, shell: true, windowsHide: true, ...OWN_GROUP });
    } catch (e) {
      out.end(`${e.message}\n`);
      resolve({ code: null, timedOut: false, error: e.message });
      return;
    }
    if (child.pid) onSpawn?.(child.pid);
    let timedOut = false;
    let stalled = false;
    let idleMs = null;
    let running = [];
    let finished = false;
    const stop = () => killTree(child);
    const cut = async (stall) => {
      if (timedOut || finished) return;
      timedOut = true;
      stalled = stall;
      if (stall) idleMs = watch?.idleMs() ?? null;
      try { running = runningTestFiles(await processTreeCommands(child.pid), cwd); } catch { /* best effort */ }
      stop();
    };
    // #570 (suite-stall.js): stopped once nothing moved for stallMs
    const watch = stallWatch({ pid: child.pid, stallMs, pollMs, treeCpu, ended: () => finished || timedOut, onStall: () => cut(true) });
    child.stdout?.on('data', (d) => { watch?.touch(); out.write(d); });
    child.stderr?.on('data', (d) => { watch?.touch(); out.write(d); });
    const timer = Number.isFinite(timeoutMs) && timeoutMs > 0 ? setTimeout(() => cut(false), timeoutMs) : null;
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop(); // #657: aborted before the command started: the event never comes
    const done = async (code, err) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      watch?.stop();
      signal?.removeEventListener('abort', stop);
      // the group outlives its leader while a member runs (never on Windows: a dead pid may be reused)
      if (process.platform !== 'win32') killTree(child);
      const left = sweep ? await stopProcessesIn(cwd).catch(() => []) : [];
      const named = left.map((p) => `pid ${p.pid}${p.stopped ? '' : ` (not stopped: ${p.error})`}: ${p.cmd || p.exe || '?'}`);
      const note = named.length ? `\nStopped ${named.length} process(es) the command left running in ${cwd}:\n${named.join('\n')}\n` : '';
      const why = stalled ? `\nStopped: nothing moved for ${minutes(idleMs)} (no output, no work by its processes).\n` : '';
      out.end(`${err ? `\n${err.message}\n` : ''}${why}${note}`, () => resolve({ code, timedOut, stalled, idleMs, error: err?.message || null, running }));
    };
    child.on('error', (e) => done(null, e));
    child.on('close', (code) => done(code));
  });
}

module.exports = {
  runCommand,
  runningTestFiles,
};
