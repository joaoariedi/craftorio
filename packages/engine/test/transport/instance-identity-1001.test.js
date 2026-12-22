// #1001: each engine installation has a stable private identity. Real processes (test/fixtures/instance-identity-1001.js)
// on scratch homes and data folders ask engine-guard's instanceIdentity(), which answers { id, folder, cause }:
// - id: the installation's identity; folder: its own folder, readable by its owner only; cause: null
// - no safe identity: id and folder are null, and cause says why, with no local path
// An installation is its data folder: CRAFTORIO_USER_DATA, else the one in the user's home. CRAFTORIO_INSTANCE_ID sets the id.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const START = path.join(__dirname, '..', 'fixtures', 'instance-identity-1001.js');
const BIN = path.join(__dirname, '..', '..', 'bin', 'craftorio-engine.js');
const LIMIT = { timeout: 120e3 };

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instance-1001-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* EBUSY: the OS cleans it */ } });
  return dir;
}

// every installation of a test shares the home <dir>/home; `data` names its data folder, `id` is its override
function spawnIn(t, dir, file, args, { data, id } = {}) {
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const env = {
    ...process.env, CRAFTORIO_SIMULATION_ONLY: '1', CRAFTORIO_AUTH: 'off',
    HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'), XDG_CONFIG_HOME: path.join(home, '.config'),
  };
  for (const name of ['CRAFTORIO_USER_DATA', 'CRAFTORIO_INSTANCE_ID', 'CRAFTORIO_WORKSPACE', 'NODE_TEST_CONTEXT']) delete env[name];
  if (data) env.CRAFTORIO_USER_DATA = path.join(dir, data);
  if (id) env.CRAFTORIO_INSTANCE_ID = id;
  const child = spawn(process.execPath, [file, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const said = { child, out: '', err: '', exited: new Promise((resolve) => { child.once('close', resolve); }) };
  child.stdout.on('data', (c) => { said.out += c; });
  child.stderr.on('data', (c) => { said.err += c; });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await said.exited; });
  return said;
}

const answers = (said) => said.out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));

// one start that ends by itself → what each of its processes answered
async function startAll(t, dir, options, args = []) {
  const said = spawnIn(t, dir, START, args, options);
  assert.equal(await said.exited, 0, said.err);
  return answers(said);
}
const start = async (t, dir, options, args) => (await startAll(t, dir, options, args))[0];

// resolves when `ready(said)` is true, or when the process ended
async function until(said, ready) {
  let ended = false;
  said.exited.then(() => { ended = true; });
  while (!ready(said) && !ended) await new Promise((r) => { setTimeout(r, 20); });
}

// a start that stays alive → { answer, kill() }
async function hold(t, dir, options) {
  const said = spawnIn(t, dir, START, ['--hold'], options);
  await until(said, (s) => s.out.includes('\n'));
  assert.equal(answers(said).length, 1, said.err);
  return { answer: answers(said)[0], kill: async () => { said.child.kill('SIGKILL'); await said.exited; } };
}

function assertRefused(answer) {
  assert.equal(answer.id, null);
  assert.equal(answer.folder, null);
  assert.equal(typeof answer.cause, 'string');
  assert.notEqual(answer.cause.trim(), '');
}

test('#1001 the first start creates an identity, and a restart has the same one', LIMIT, async (t) => {
  const dir = scratch(t);
  const first = await start(t, dir);
  assert.match(first.id, /\S/);
  assert.equal(first.cause, null);
  const again = await start(t, dir);
  assert.equal(again.id, first.id);
  assert.equal(again.folder, first.folder);
});

test('#1001 two installations of one user have different identities and folders', LIMIT, async (t) => {
  const dir = scratch(t);
  const a = await start(t, dir, { data: 'a' });
  const b = await start(t, dir, { data: 'b' });
  assert.match(a.id, /\S/);
  assert.match(b.id, /\S/);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.folder, b.folder);
});

test('#1001 first starts at the same moment agree on one identity', LIMIT, async (t) => {
  const dir = scratch(t);
  const at = String(Date.now() + 1500);
  const all = await Promise.all(Array.from({ length: 6 }, () => start(t, dir, { data: 'a' }, ['--at', at])));
  assert.match(all[0].id, /\S/);
  assert.deepEqual(all.map((a) => a.id), Array(6).fill(all[0].id));
  assert.equal((await start(t, dir, { data: 'a' })).id, all[0].id, 'the one they agreed on is the one kept');
});

test('#1001 the guard and the engine it starts have the same identity', LIMIT, async (t) => {
  const dir = scratch(t);
  for (const options of [{ data: 'a' }, { data: 'b', id: 'team-server' }]) {
    const [guard, engine] = await startAll(t, dir, options, ['--guard']);
    assert.deepEqual([guard.role, engine?.role], ['guard', 'engine']);
    assert.notEqual(guard.pid, engine.pid);
    assert.match(guard.id, /\S/);
    assert.equal(engine.id, guard.id);
    assert.equal(engine.folder, guard.folder);
  }
});

test('#1001 an engine started from inside the engine, on a data folder of its own, has its own identity', LIMIT, async (t) => {
  const dir = scratch(t);
  const [, engine, inner] = await startAll(t, dir, { data: 'a' }, ['--guard', '--agent', path.join(dir, 'b')]);
  assert.match(engine.id, /\S/);
  assert.equal(inner?.role, 'guard');
  assert.match(inner.id, /\S/);
  assert.notEqual(inner.id, engine.id);
});

test('#1001 the instance folder is readable by its owner only, also one that was open to others', { ...LIMIT, skip: process.platform === 'win32' && 'no POSIX modes on Windows' }, async (t) => {
  const dir = scratch(t);
  const { folder } = await start(t, dir);
  const mode = () => (fs.statSync(folder).mode & 0o777).toString(8);
  assert.equal(fs.statSync(folder).isDirectory(), true);
  assert.equal(mode(), '700');
  fs.chmodSync(folder, 0o755);
  await start(t, dir);
  assert.equal(mode(), '700');
});

test('#1001 CRAFTORIO_INSTANCE_ID sets the identity, also after the engine was killed', LIMIT, async (t) => {
  const dir = scratch(t);
  const options = { data: 'a', id: 'team-server' };
  const first = await hold(t, dir, options);
  assert.equal(first.answer.id, 'team-server');
  await first.kill();
  const again = await start(t, dir, options);
  assert.equal(again.id, 'team-server');
  assert.equal(again.cause, null);
});

test('#1001 an identity another live installation has is refused, with the cause', LIMIT, async (t) => {
  const dir = scratch(t);
  const holder = await hold(t, dir, { data: 'a', id: 'team-server' });
  assert.equal(holder.answer.id, 'team-server');
  const other = await start(t, dir, { data: 'b', id: 'team-server' });
  assertRefused(other);
  assert.match(other.cause, /CRAFTORIO_INSTANCE_ID/);
  assert.equal(other.cause.includes(dir), false, other.cause);
});

test('#1001 two installations that take one identity at the same moment never both have it', LIMIT, async (t) => {
  const dir = scratch(t);
  const at = String(Date.now() + 1500);
  // both stay alive, so the one that has it still holds it when the other asks
  const both = ['a', 'b'].map((data) => spawnIn(t, dir, START, ['--hold', '--at', at], { data, id: 'team-server' }));
  await Promise.all(both.map((said) => until(said, (s) => s.out.includes('\n'))));
  const all = both.map((said) => answers(said)[0]);
  assert.equal(all.filter(Boolean).length, 2, both.map((s) => s.err).join('\n'));
  assert.ok(all.filter((a) => a.id !== null).length <= 1, JSON.stringify(all));
  for (const refused of all.filter((a) => a.id === null)) assertRefused(refused);
});

test('#1001 the served engine says on stderr that its identity was refused, and goes on without one', LIMIT, async (t) => {
  const dir = scratch(t);
  await hold(t, dir, { data: 'a', id: 'team-server' });
  const server = spawnIn(t, dir, BIN, ['--port', '0', '--workspace', path.join(dir, 'workspace')], { data: 'b', id: 'team-server' });
  await until(server, (s) => s.out.includes('Open: '));
  assert.match(server.out, /Open: /, server.err);
  assert.match(server.err, /CRAFTORIO_INSTANCE_ID/);
  assert.doesNotMatch(server.out, /CRAFTORIO_INSTANCE_ID/);
});

test('#1001 an override that is not a plain name is refused and writes nothing outside', LIMIT, async (t) => {
  const dir = scratch(t);
  const answer = await start(t, dir, { data: 'a', id: '../../../outside' });
  assertRefused(answer);
  assert.match(answer.cause, /CRAFTORIO_INSTANCE_ID/);
  const written = fs.readdirSync(dir, { recursive: true }).map(String);
  assert.deepEqual(written.filter((f) => path.basename(f) === 'outside'), []);
});

test('#1001 a data folder that cannot be written gives no identity, and the cause has no local path', LIMIT, async (t) => {
  const dir = scratch(t);
  // a file where a folder must be: refused on every OS, also to root
  fs.writeFileSync(path.join(dir, 'file'), '');
  const answer = await start(t, dir, { data: path.join('file', 'data') });
  assertRefused(answer);
  assert.equal(answer.cause.includes(dir), false, answer.cause);
});
