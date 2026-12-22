// @ts-check
// A served engine ends when it is told to, also while its thread is held (#975). A signal is JavaScript on the main
// thread: held, the engine never sees it, and the runs' agents go on. So `npm run serve` is two processes: this light
// one, which gets the signals, and the engine, its child, with the same arguments and the same terminal.
// - SIGTERM or Ctrl+C: the engine is asked to stop (its own orderly stop, #651). After KILL_MS it is ended with every
//   process under it (the agents' CLIs, git), so nothing is left. Its runs are recovered at the next start.
// - The engine ends by itself: this process ends with its exit code. This process is killed: the engine stops.
// A signal sent to the engine's own process waits for its thread, as before: signal this one (the pid of `npm run serve`).

const { execFile, spawn } = require('child_process');
const { processTreeCommands } = require('../../engine/processes');
const { claimIdentity } = require('./instance-identity');

// the engine's pid is this process's child only when the flag names this process: an engine started by an agent of a
// run inherits the environment and gets a guard of its own
const FLAG = 'CRAFTORIO_ENGINE_GUARD';
// the guard's identity for its engine, as JSON; read only with the flag above
const IDENTITY = 'CRAFTORIO_ENGINE_IDENTITY';
// the orderly stop takes 3 s at most (bin/craftorio-engine.js); with the listing of the processes under 10 s in all
const KILL_MS = 6000;
const LIST_MS = 2500;
const SIGNALS = ['SIGINT', 'SIGTERM'];

/** @type {import('./instance-identity').Identity | null} */
let identity = null;

/**
 * The installation's identity (#1001, instance-identity.js): claimed once by the guard, the same in the engine it
 * started (call isGuarded() first). With none, id and folder are null and `cause` is safe to show.
 */
function instanceIdentity() {
  identity ??= claimIdentity();
  return identity;
}

/** Whether this process is the engine a guard started. The flag is taken away: what the engine starts never sees it. */
function isGuarded() {
  const guarded = process.env[FLAG] === String(process.ppid) && typeof process.send === 'function';
  if (guarded && process.env[IDENTITY]) identity = JSON.parse(process.env[IDENTITY]);
  delete process.env[FLAG];
  delete process.env[IDENTITY];
  return guarded;
}

const kill = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } };

// the engine and everything under it, listed before it dies: afterwards nothing says whose they were
async function killTree(pid) {
  if (process.platform === 'win32') {
    await new Promise((resolve) => { execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: LIST_MS }, resolve); });
    kill(pid);
    return;
  }
  const below = await Promise.race([processTreeCommands(pid), new Promise((resolve) => { setTimeout(resolve, LIST_MS, []); })]);
  kill(pid);
  for (const p of below) kill(p.pid);
}

/** Runs `file` with this process's arguments as the engine, until it ends. @param {string} file */
function guard(file) {
  const child = spawn(process.execPath, [...process.execArgv, file, ...process.argv.slice(2)], {
    env: { ...process.env, [FLAG]: String(process.pid), [IDENTITY]: JSON.stringify(instanceIdentity()) }, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true,
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (child.connected) child.send('stop', () => { /* it ended meanwhile */ });
    setTimeout(() => {
      console.error('The engine did not stop: it and the processes it started are ended. Its runs continue at the next start.');
      killTree(child.pid);
    }, KILL_MS);
  };
  for (const s of SIGNALS) process.on(s, stop);
  child.on('error', (e) => { console.error(`The engine could not start: ${e.message}`); process.exit(1); });
  child.on('exit', (code) => {
    // ended by the kill above: what was under it is still being ended
    if (stopping && code === null) { setTimeout(() => process.exit(0), 200); return; }
    process.exit(code ?? 1);
  });
}

/** In the engine: `stop` when the guard asks it, or when the guard is gone. @param {() => void} stop */
function onStop(stop) {
  process.on('message', (m) => { if (m === 'stop') stop(); });
  process.on('disconnect', stop);
}

module.exports = {
  guard,
  instanceIdentity,
  isGuarded,
  onStop,
};
