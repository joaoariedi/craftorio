// A process that waits for its turn of the `suite` slot (machine-slot-line-645.test.js):
// node slot-waiter.js <locks dir> <holder> <log file> <hold ms>. It appends "start <holder>" to the log
// when it takes the slot and "end <holder>" right before it frees it.
const fs = require('fs');
const { acquireSlot, SUITE_SLOT } = require('../../engine/machine-slot');

const [dir, holder, log, holdMs] = process.argv.slice(2);

(async () => {
  const held = await acquireSlot(SUITE_SLOT, { dir, holder, inherit: '', pollMs: 20, waitMs: 30000 });
  fs.appendFileSync(log, `start ${holder}\n`);
  await new Promise((r) => setTimeout(r, Number(holdMs)));
  fs.appendFileSync(log, `end ${holder}\n`);
  held.release();
})();
