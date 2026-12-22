// #1017 internals (review round 2): the edges the acceptance tests do not reach.
// - an install failure recorded by an earlier process (the record's installFailed) opens no second record when the
//   install fails again with another output, and the install that works closes it and clears the flag;
// - a clone job of a project removed and imported again under the same id never writes the new import's record,
//   never records its failure for it, and never drops the new import's own clone job.
// Records are read only through connectHub (packages/engine/test/helpers/failure-injection.js). No network, no model.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { collect, disconnect, drain } = require('../helpers/failure-injection');

const ENGINE = path.join(__dirname, '..', '..');
const projects = require(path.join(ENGINE, 'domains', 'project', 'projects.js'));
const installs = require(path.join(ENGINE, 'service', 'project-onboarding-install-failures.js'));

function tempDir(t, prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

const write = (dir, id, record) => fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(record, null, 2));
const read = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));

test('#1017 an install failure saved by an earlier process: a new failure adds nothing, a success closes it', async (t) => {
  t.after(disconnect);
  const dir = tempDir(t, 'failure-1017-saved-install-');
  write(dir, 'shop', { name: 'Shop', folder: dir, createdAt: 'a', installFailed: true });
  await drain();
  const hub = collect();
  const p = () => projects.readProject(dir, 'shop');
  installs.noteInstall(dir, p(), 'project-import:shop', { code: 1, output: 'another output' }, 'npm ci', 'npm ci exited with code 1', { current: p() });
  assert.equal(read(dir, 'shop').installFailed, true, 'the failure stays open');
  installs.noteInstall(dir, p(), 'project-import:shop', { code: 0 }, 'npm ci', '', { current: p() });
  assert.equal(read(dir, 'shop').installFailed, undefined, 'the success clears the saved failure');
  const names = (await hub.settle()).map((r) => r.name);
  assert.deepEqual(names.filter((n) => n.startsWith('project.install.')), ['project.install.completed'], JSON.stringify(names));
});

test('#1017 a failed install saves its open failure on the record', async (t) => {
  t.after(disconnect);
  const dir = tempDir(t, 'failure-1017-keep-install-');
  write(dir, 'cart', { name: 'Cart', folder: dir, createdAt: 'a' });
  await drain();
  const hub = collect();
  const p = projects.readProject(dir, 'cart');
  installs.noteInstall(dir, p, 'project-import:cart', { code: 1, output: 'npm ERR!' }, 'npm ci', 'npm ci exited with code 1', { current: p });
  assert.equal(read(dir, 'cart').installFailed, true);
  const names = (await hub.settle()).map((r) => r.name);
  assert.deepEqual(names.filter((n) => n.startsWith('project.install.')), ['project.install.failed']);
});

test('#1017 a late clone of a removed import leaves the next import under the same id alone', async (t) => {
  t.after(disconnect);
  const dir = tempDir(t, 'failure-1017-clone-identity-');
  const gates = [];
  const git = (args) => {
    if (args[0] !== 'clone') return Promise.reject(new Error('not a clone'));
    return new Promise((resolve, reject) => gates.push({ resolve, reject }));
  };
  const base = { name: 'Shop', repo: path.join(dir, 'missing-source'), folder: path.join(dir, 'clone') };
  write(dir, 'shop', { ...base, status: 'failed', cloneError: 'first', createdAt: 'a' });
  await drain();
  const hub = collect();
  await projects.retryClone(dir, 'shop', { git }); // import A clones
  const jobA = projects.cloneJob(dir, 'shop');
  // A removed, B imported under the same id, its clone started
  projects.removeProject(dir, 'shop');
  write(dir, 'shop', { ...base, status: 'failed', cloneError: 'b first', createdAt: 'b' });
  await projects.retryClone(dir, 'shop', { git });
  const jobB = projects.cloneJob(dir, 'shop');
  assert.notEqual(jobA, jobB);
  gates[0].reject(new Error('A failed late'));
  await jobA;
  assert.equal(read(dir, 'shop').status, 'cloning', 'A wrote nothing on B');
  assert.equal(read(dir, 'shop').cloneError, undefined);
  assert.equal(projects.cloneJob(dir, 'shop'), jobB, 'B\'s job is kept');
  gates[1].reject(new Error('B failed'));
  await jobB;
  assert.equal(read(dir, 'shop').cloneError, 'B failed');
  const failed = (await hub.settle()).filter((r) => r.kind === 'failure' && r.name === 'project.clone.failed');
  assert.equal(failed.reduce((sum, r) => sum + r.count, 0), 1, 'only B\'s failure is recorded');
  assert.doesNotMatch(JSON.stringify(failed), /A failed late/);
});
