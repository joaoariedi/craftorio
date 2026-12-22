// #983: the Oracle's monthly budget is read in a worker, so it is a Promise: while it is read no other turn may slip in.
// One turn at a time holds from the moment it is asked for, for a question, a wake-up and a reset.
// Everything is simulated (mock: true); the budget's answer is held back by the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOracle } = require('../../domains/oracle/oracle');

// an Oracle whose budget is answered when the test calls answer(), or cannot be read when it calls fail()
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-983-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const unused = () => { throw new Error('not needed'); };
  let answer;
  let fail;
  const read = new Promise((resolve, reject) => { answer = () => resolve(null); fail = () => reject(new Error('no budget')); });
  const o = createOracle({
    dir: () => dir, tools: () => [], bridge: { start: unused }, mcpCommand: unused, skillsDirs: () => [], resolveCommand: unused,
    refuseReal: () => { throw new Error('Simulation only: no real model in tests.'); },
    agent: () => ({ model: 'claude-opus-5-5', effort: 'high' }), settings: () => ({}), budget: () => read,
  });
  t.after(() => o.release());
  return { o, answer, fail };
}

const answersOf = (o) => o.history().filter((m) => m.role === 'oracle').length;

test('#983 two questions sent while the budget is read: one is answered, the other is told the Oracle is busy', async (t) => {
  const { o, answer } = setup(t);
  const asked = ['First?', 'Second?'].map((question) => o.ask({ question, mock: true }));
  answer();
  const [first, second] = await Promise.allSettled(asked);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.match(String(/** @type {any} */ (second).reason?.message), /still answering the previous message/);
  assert.equal(answersOf(o), 1);
});

test('#983 a wake-up that comes while a question\'s budget is read is left for later, and the question is answered', async (t) => {
  const { o, answer } = setup(t);
  const asked = o.ask({ question: 'First?', mock: true });
  const woken = o.wake({ lines: ['10:00:00 r-gate: gate review waits for the owner'], runIds: ['r-gate'], mock: true });
  answer();
  assert.equal((await woken).deferred, true);
  assert.equal((await asked).message.role, 'oracle');
  assert.equal(answersOf(o), 1);
});

test('#983 a question sent while a wake-up\'s budget is read waits for that turn, and is answered', async (t) => {
  const { o, answer } = setup(t);
  const woken = o.wake({ lines: ['10:00:00 r-gate: gate review waits for the owner'], runIds: ['r-gate'], mock: true });
  const asked = o.ask({ question: 'First?', mock: true });
  answer();
  assert.equal((await woken).message.wake, true);
  assert.equal((await asked).message.role, 'oracle');
  assert.equal(answersOf(o), 2);
});

test('#983 a reset asked for while a question\'s budget is read is refused', async (t) => {
  const { o, answer } = setup(t);
  const asked = o.ask({ question: 'First?', mock: true });
  assert.equal(o.state().busy, true);
  await assert.rejects(() => o.reset({ mock: true }), /answering/);
  answer();
  assert.equal((await asked).message.role, 'oracle');
  assert.equal(o.state().busy, false);
});

test('#983 a budget that cannot be read leaves the Oracle free for the next question', async (t) => {
  const { o, fail } = setup(t);
  const asked = o.ask({ question: 'First?', mock: true });
  fail();
  await assert.rejects(() => asked, /no budget/);
  assert.equal(o.state().busy, false);
});
