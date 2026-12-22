// #1006: a process of its own on a scratch home, and the events it left on disk. Shared by the tests of the hub's
// start (test/events, test/service, test/transport and the desktop host's). Not a test file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// { dir, home, userData, env }: a home, a data folder and no workspace of their own
function scratch(t) {
  // the real path: macOS's temp folder is a link, and the paths are compared as texts
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'events-1006-')));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* EBUSY: the OS cleans it */ } });
  const home = path.join(dir, 'home');
  const userData = path.join(home, 'user-data');
  fs.mkdirSync(home, { recursive: true });
  const env = {
    ...process.env, CRAFTORIO_SIMULATION_ONLY: '1', CRAFTORIO_AUTH: 'off', CRAFTORIO_SERVER_TOKEN: 'events-1006-0123456789',
    CRAFTORIO_USER_DATA: userData, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'), XDG_CONFIG_HOME: path.join(home, '.config'),
  };
  for (const name of ['CRAFTORIO_WORKSPACE', 'CRAFTORIO_INSTANCE_ID', 'NODE_TEST_CONTEXT']) delete env[name];
  return { dir, home, userData, env };
}

// node <args> → { child, stdout(), stderr(), closed }; closed resolves to the exit code
function start(t, args, env) {
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const said = { stdout: '', stderr: '' };
  child.stdout.on('data', (c) => { said.stdout += c; });
  child.stderr.on('data', (c) => { said.stderr += c; });
  const closed = new Promise((resolve) => { child.once('close', resolve); });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await closed; });
  return { child, stdout: () => said.stdout, stderr: () => said.stderr, closed };
}

// the process to its end → { code, stdout, stderr }
async function run(t, args, env) {
  const p = start(t, args, env);
  const code = await p.closed;
  return { code, stdout: p.stdout(), stderr: p.stderr() };
}

// the last version of each record of a folder's events.jsonl, in order; [] when there is none
function recordsIn(folder) {
  let text = '';
  try { text = fs.readFileSync(path.join(folder, 'events.jsonl'), 'utf8'); } catch { return []; }
  const byId = new Map();
  for (const line of text.split('\n').filter(Boolean)) { const r = JSON.parse(line); byId.set(r.id, r); }
  return [...byId.values()];
}

const instancesFolder = (home) => path.join(home, '.craftorio', 'events');

// the records saved with no workspace open, of every instance of this home
function instanceRecords(home) {
  let ids = [];
  try { ids = fs.readdirSync(instancesFolder(home)); } catch { /* none */ }
  return ids.flatMap((id) => recordsIn(path.join(instancesFolder(home), id)));
}

// a workspace's records of no project
const workspaceRecords = (root) => recordsIn(path.join(root, 'events', 'global'));

module.exports = {
  instanceRecords,
  instancesFolder,
  recordsIn,
  run,
  scratch,
  start,
  workspaceRecords,
};
