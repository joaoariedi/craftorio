// One of two processes recording calls in the accounts ledger at the same time (test/accounts/ledger.test.js, #903):
// node ledger-writer.js <workspace folder>. It prints "ready", then for each line on stdin (a JSON array of calls)
// records them one after the other and prints one JSON line: { ok: true } or { ok: false, message }.
const readline = require('readline');
const { layout } = require('../../domains/workspace/workspace');
const { recordCall } = require('../../domains/accounts/ledger');

const ws = layout(process.argv[2]);

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let result;
  try {
    for (const call of JSON.parse(line)) await recordCall(ws, call);
    result = { ok: true };
  } catch (e) {
    result = { ok: false, message: e.message };
  }
  console.log(JSON.stringify(result));
});
console.log('ready');
