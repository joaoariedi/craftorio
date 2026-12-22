// #721 (map N22): the engine's empty hooks folder (engine-git.js noHooksDir, `craftorio-no-hooks-<pid>-*` in the temp
// folder) does not pile up: an engine that exits removes its own, and the next one removes those a killed engine left;
// a live engine's folder and a non-empty folder of an earlier version are never removed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const ENGINE_GIT = path.join(__dirname, '..', '..', 'engine', 'engine-git.js');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-hooks-721-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
const left = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('craftorio-no-hooks-'));
const envFor = (dir) => ({ ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir });

// one engine start: its first git arguments make the folder; `kill`: the process dies without its exit handlers
function start(dir, { kill = false } = {}) {
  const code = `require(${JSON.stringify(ENGINE_GIT)}).safeGitArgs();${kill ? "process.kill(process.pid, 'SIGKILL');" : ''}`;
  try { execFileSync(process.execPath, ['-e', code], { env: envFor(dir), stdio: 'ignore' }); } catch { /* killed */ }
}

test('#721 starting the engine 10 times leaves no hooks folder once each exits', (t) => {
  const dir = tmp(t);
  for (let i = 0; i < 10; i++) start(dir);
  assert.deepEqual(left(dir), []);
});

test('#657 #721 an engine whose worker thread ran git too leaves no hooks folder once it exits', (t) => {
  const dir = tmp(t);
  const code = `const { safeGitArgs } = require(${JSON.stringify(ENGINE_GIT)}); safeGitArgs();
    const { Worker } = require('worker_threads');
    const w = new Worker(${JSON.stringify(`require(${JSON.stringify(ENGINE_GIT)}).safeGitArgs(); require('worker_threads').parentPort.on('message', () => {}).postMessage(1);`)}, { eval: true });
    w.once('message', () => { console.log(require('fs').readdirSync(process.env.TMPDIR).length); process.exit(0); });`;
  const during = execFileSync(process.execPath, ['-e', code], { env: envFor(dir), encoding: 'utf8' });
  assert.equal(during.trim(), '2', 'the engine and its worker each made one');
  assert.deepEqual(left(dir), []);
});

test('#721 engines killed 10 times leave at most one hooks folder (the next start removes the earlier ones)', (t) => {
  const dir = tmp(t);
  for (let i = 0; i < 10; i++) start(dir, { kill: true });
  assert.ok(left(dir).length <= 1, `left: ${left(dir)}`);
  start(dir);
  assert.deepEqual(left(dir), []);
});

test('#721 a running engine\'s folder and an earlier version\'s non-empty folder are kept; its empty one goes', async (t) => {
  const dir = tmp(t);
  const code = `console.log(require(${JSON.stringify(ENGINE_GIT)}).noHooksDir()); setInterval(() => {}, 1000);`;
  const live = spawn(process.execPath, ['-e', code], { env: envFor(dir), stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => live.kill('SIGKILL'));
  const liveDir = await new Promise((resolve) => live.stdout.once('data', (d) => resolve(String(d).trim())));
  fs.mkdirSync(path.join(dir, 'craftorio-no-hooks-oldAbc'));
  fs.mkdirSync(path.join(dir, 'craftorio-no-hooks-oldFul'));
  fs.writeFileSync(path.join(dir, 'craftorio-no-hooks-oldFul', 'pre-commit'), '');
  start(dir);
  assert.deepEqual(left(dir).sort(), [path.basename(liveDir), 'craftorio-no-hooks-oldFul'].sort());
});
