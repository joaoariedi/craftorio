// Preloaded (node --require) into a served engine by test/transport/engine-watchdog.test.js: once the file
// HOLD_ENGINE_FILE exists, the engine's thread is held by one synchronous call, as a long read would, for the
// milliseconds the file says. Before it, a process of its own group starts under the engine, as an agent's CLI does, and
// its pid goes in <file>.agent. Only in the engine itself: not in its guard, nor in a worker thread.
const fs = require('fs');
const { isMainThread } = require('worker_threads');

const file = process.env.HOLD_ENGINE_FILE;
if (isMainThread && file && process.env.CRAFTORIO_ENGINE_GUARD === String(process.ppid)) {
  const { spawn } = require('child_process');
  const { named } = require('../../engine/blocking');
  const timer = setInterval(() => {
    let ms = 0;
    try { ms = Number(fs.readFileSync(file, 'utf8')); } catch { return; }
    if (!ms) return; // not written whole yet
    fs.rmSync(file);
    const agent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    fs.writeFileSync(`${file}.agent`, String(agent.pid));
    named('a long read', () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms));
  }, 50);
  timer.unref();
}
