// One of two processes saving account readings at the same time (test/accounts/readings-internals-904.test.js):
// node readings-writer.js <workspace folder> <account id>. It prints "ready", then for each line on stdin (a JSON
// { utilization, resetsAt, now }) records that Claude event and prints one JSON line: { ok: true } or { ok: false, code, message }.
const readline = require('readline');
const { layout } = require('../../domains/workspace/workspace');
const { recordClaudeEvent } = require('../../domains/accounts/readings');

const ws = layout(process.argv[2]);
const accountId = process.argv[3];

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let result;
  try {
    const { utilization, resetsAt, now } = JSON.parse(line);
    await recordClaudeEvent(ws, { accountId, event: { rate_limit_info: { unifiedWindows: { five_hour: { utilization, resetsAt } } } }, now });
    result = { ok: true };
  } catch (e) {
    result = { ok: false, code: e.code, message: e.message };
  }
  console.log(JSON.stringify(result));
});
console.log('ready');
