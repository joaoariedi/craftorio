// packages/engine/engine/machine-slot.js seats (owner, 2026-12-11): a slot may have more than one holder at once
// (the suite slot takes CRAFTORIO_SUITE_SEATS), and a seat past the first is taken only while the machine has the
// free memory asked. One seat stays the default: nothing changes for a machine that sets nothing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { acquireSlot, tryTake, seatFile, slotHolder } = require('../../engine/machine-slot');

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-slot-seats-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('one seat by default: a second caller is held while the first has the slot', (t) => {
  const dir = tmpDir(t);
  const a = tryTake('suite', { dir, holder: 'a', inherit: undefined });
  assert.ok(a.release);
  const b = tryTake('suite', { dir, holder: 'b', inherit: undefined });
  assert.ok(b.held, 'held');
  assert.equal(b.held.holder, 'a');
  a.release();
});

test('two seats with enough free memory: two holders at once, the third waits', (t) => {
  const dir = tmpDir(t);
  const opt = { dir, inherit: undefined, seats: 2, freeMb: () => 16000, minFreeMb: 8000 };
  const a = tryTake('suite', { ...opt, holder: 'a' });
  const b = tryTake('suite', { ...opt, holder: 'b' });
  assert.ok(a.release && b.release, 'both seated');
  assert.equal(b.seat, 2);
  assert.ok(fs.existsSync(seatFile('suite', 2, dir)));
  assert.equal(slotHolder('suite', { dir }).holder, 'a', 'seat 1 is the slot file');
  const c = tryTake('suite', { ...opt, holder: 'c' });
  assert.ok(c.held);
  b.release();
  assert.ok(!fs.existsSync(seatFile('suite', 2, dir)), 'release frees its own seat');
  const d = tryTake('suite', { ...opt, holder: 'd' });
  assert.ok(d.release, 'the freed seat is taken');
  a.release(); d.release();
});

test('the second seat waits while the machine has too little free memory; the first seat never does', (t) => {
  const dir = tmpDir(t);
  const low = { dir, inherit: undefined, seats: 2, freeMb: () => 3000, minFreeMb: 8000 };
  const a = tryTake('suite', { ...low, holder: 'a' });
  assert.ok(a.release, 'seat 1 is taken even with little memory: the suite always runs');
  const b = tryTake('suite', { ...low, holder: 'b' });
  assert.ok(b.held, 'seat 2 waits for memory');
  a.release();
});

test('a child of a holder on seat 2 inherits it without waiting', (t) => {
  const dir = tmpDir(t);
  const opt = { dir, seats: 2, freeMb: () => 16000, minFreeMb: 8000 };
  const a = tryTake('suite', { ...opt, inherit: undefined, holder: 'a' });
  const b = tryTake('suite', { ...opt, inherit: undefined, holder: 'b' });
  const child = tryTake('suite', { ...opt, inherit: b.token, holder: 'child' });
  assert.equal(child.inherited, true);
  assert.equal(child.token, b.token);
  a.release(); b.release();
});

test('acquireSlot with two seats: the first in line takes the seat that frees, in order', async (t) => {
  const dir = tmpDir(t);
  const opt = { dir, inherit: undefined, seats: 2, freeMb: () => 16000, minFreeMb: 8000, pollMs: 20 };
  const a = await acquireSlot('suite', { ...opt, holder: 'a' });
  const b = await acquireSlot('suite', { ...opt, holder: 'b' });
  const got = [];
  const pc = acquireSlot('suite', { ...opt, holder: 'c' }).then((s) => { got.push('c'); return s; });
  await new Promise((r) => setTimeout(r, 60));
  const pd = acquireSlot('suite', { ...opt, holder: 'd' }).then((s) => { got.push('d'); return s; });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(got, []);
  a.release();
  const c = await pc;
  b.release();
  const d = await pd;
  assert.deepEqual(got, ['c', 'd']);
  c.release(); d.release();
});
