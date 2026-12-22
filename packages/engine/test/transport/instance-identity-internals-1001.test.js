// #1001: what instance-identity.js does with the files it finds (the acceptance tests are instance-identity-1001.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const START = path.join(__dirname, '..', 'fixtures', 'instance-identity-1001.js');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instance-internals-1001-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* EBUSY: the OS cleans it */ } });
  const start = (data, id = '') => {
    const env = { ...process.env, HOME: dir, USERPROFILE: dir, CRAFTORIO_USER_DATA: path.join(dir, data), CRAFTORIO_INSTANCE_ID: id };
    const r = spawnSync(process.execPath, [START], { env, encoding: 'utf8', timeout: 60e3, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  return { dir, start, claims: (id) => path.join(dir, '.craftorio', 'instances', id) };
}

// a claim as another installation's live process leaves it
const record = (fields = {}) => JSON.stringify({ pid: process.pid, host: os.hostname(), heartbeat_at: new Date().toISOString(), ...fields });

test('#1001 a copied data folder is refused while the first one runs, and has the identity once it ended', (t) => {
  const { dir, start, claims } = setup(t);
  const first = start('a');
  fs.cpSync(path.join(dir, 'a'), path.join(dir, 'b'), { recursive: true });
  const claim = path.join(claims(first.id), 'first.json');
  fs.writeFileSync(claim, record());
  const copy = start('b');
  assert.equal(copy.id, null);
  assert.match(copy.cause, /CRAFTORIO_INSTANCE_ID/);
  fs.rmSync(claim);
  assert.equal(start('b').id, first.id);
});

test('#1001 the claim of a process that ended is removed, one being written counts', (t) => {
  const { start, claims } = setup(t);
  assert.equal(start('a', 'team').id, 'team');
  assert.deepEqual(fs.readdirSync(claims('team')), [], 'a process that ended takes its claim away');
  const claim = path.join(claims('team'), 'other.json');
  fs.writeFileSync(claim, record({ heartbeat_at: new Date(Date.now() - 3600e3).toISOString() }));
  assert.equal(start('a', 'team').id, 'team');
  assert.equal(fs.existsSync(claim), false);
  fs.writeFileSync(claim, '');
  assert.equal(start('a', 'team').id, null);
});

test('#1001 the override does not replace the kept identity', (t) => {
  const { start } = setup(t);
  const kept = start('a').id;
  assert.equal(start('a', 'team').id, 'team');
  assert.equal(start('a').id, kept);
});

test('#1001 a damaged identity file is refused and left as it is', (t) => {
  const { dir, start } = setup(t);
  start('a');
  const file = path.join(dir, 'a', 'instance-id');
  fs.writeFileSync(file, '../x');
  const answer = start('a');
  assert.equal(answer.id, null);
  assert.match(answer.cause, /instance-id/);
  assert.equal(answer.cause.includes(dir), false);
  assert.equal(fs.readFileSync(file, 'utf8'), '../x');
});
