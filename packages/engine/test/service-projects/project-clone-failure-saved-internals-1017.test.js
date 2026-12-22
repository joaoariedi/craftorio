// #1017 internals (review round 3): the clone's open failure is saved on the import's record (`cloneFailed`), like
// the install's installFailed, so a process started later (no memory of the first failure) that retries and fails
// with another error (another code, so other facts) opens no second record; a clone that works clears the flag and
// closes the record. Records are read only through connectHub (packages/engine/test/helpers/failure-injection.js).
// No network, no model.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collect, disconnect, drain } = require('../helpers/failure-injection');

const ENGINE = path.join(__dirname, '..', '..');
const projects = require(path.join(ENGINE, 'domains', 'project', 'projects.js'));

function tempDir(t, prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

const write = (dir, id, record) => fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(record, null, 2));
const read = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
const base = (dir) => ({ name: 'Shop', repo: path.join(dir, 'missing-source'), folder: path.join(dir, 'clone'), createdAt: 'a' });
const noGit = () => Promise.reject(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }));
const cloneOk = (args) => (args[0] === 'clone' ? fs.promises.mkdir(args[args.length - 1], { recursive: true }).then(() => '') : Promise.reject(new Error('no upstream')));

test('#1017 a clone failure saved by an earlier process: a retry failing with another error records nothing', async (t) => {
  t.after(disconnect);
  const dir = tempDir(t, 'failure-1017-saved-clone-');
  write(dir, 'shop', { ...base(dir), status: 'failed', cloneError: 'fatal: repository not found', cloneFailed: true });
  await drain();
  const hub = collect();
  await projects.retryClone(dir, 'shop', { git: noGit });
  await projects.cloneJob(dir, 'shop');
  assert.equal(read(dir, 'shop').cloneFailed, true, 'the failure stays open');
  assert.match(read(dir, 'shop').cloneError, /ENOENT/);
  const names = (await hub.settle()).map((r) => r.name).filter((n) => n.startsWith('project.clone.'));
  assert.deepEqual(names, [], JSON.stringify(names));
});

test('#1017 a failed clone saves its open failure; the clone that works clears it and closes the record', async (t) => {
  t.after(disconnect);
  const dir = tempDir(t, 'failure-1017-keep-clone-');
  write(dir, 'cart', { ...base(dir), status: 'failed', cloneError: 'never cloned' });
  await drain();
  const hub = collect();
  await projects.retryClone(dir, 'cart', { git: noGit });
  await projects.cloneJob(dir, 'cart');
  assert.equal(read(dir, 'cart').cloneFailed, true);
  await projects.retryClone(dir, 'cart', { git: cloneOk });
  await projects.cloneJob(dir, 'cart');
  assert.equal(read(dir, 'cart').status, 'ready');
  assert.equal(read(dir, 'cart').cloneFailed, undefined, 'the success clears the saved failure');
  const names = (await hub.settle()).map((r) => r.name).filter((n) => n.startsWith('project.clone.'));
  assert.deepEqual(names, ['project.clone.failed', 'project.clone.completed'], JSON.stringify(names));
});

test('#1017 an interrupted clone read again saves its open failure once', async (t) => {
  t.after(disconnect);
  const dir = tempDir(t, 'failure-1017-orphan-clone-');
  write(dir, 'box', { ...base(dir), status: 'cloning' });
  await drain();
  const hub = collect();
  projects.readProject(dir, 'box');
  projects.readProject(dir, 'box');
  assert.equal(read(dir, 'box').cloneFailed, true);
  assert.equal(read(dir, 'box').status, 'cloning', 'the saved status is unchanged');
  const failed = (await hub.settle()).filter((r) => r.name === 'project.clone.failed');
  assert.equal(failed.reduce((sum, r) => sum + r.count, 0), 1);
});

test('#1017 a failed marker write leaves an interrupted clone readable and retryable', (t) => {
  const dir = tempDir(t, 'failure-1017-read-');
  write(dir, 'shop', { ...base(dir), status: 'cloning' });
  const original = fs.writeFileSync;
  const deny = t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    if (file === path.join(dir, 'shop.json')) throw new Error('read only');
    return original(file, ...args);
  });
  const project = projects.readProject(dir, 'shop');
  assert.equal(project.status, 'failed');
  assert.ok(project.cloneError);
  assert.equal(project.cloneFailed, undefined);
  const listed = projects.listProjects(dir).find((x) => x.id === 'shop');
  assert.equal(listed?.status, 'failed', 'the listing still shows the interrupted clone as failed');
  deny.mock.restore();
  assert.equal(projects.readProject(dir, 'shop').cloneFailed, true);
  assert.equal(read(dir, 'shop').cloneFailed, true);
});
