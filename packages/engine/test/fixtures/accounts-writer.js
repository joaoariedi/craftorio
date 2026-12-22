// One of two processes writing the accounts configuration at the same time (test/accounts/store.test.js, #899):
// node accounts-writer.js <workspace folder> <threshold>. It prints "ready", then for each line on stdin (the
// revision to base the write on) writes its threshold and prints one JSON line: { ok: true } or { ok: false, code, message }.
const readline = require('readline');
const { layout } = require('../../domains/workspace/workspace');
const { writeConfig } = require('../../domains/accounts/store');

const ws = layout(process.argv[2]);
const threshold = Number(process.argv[3]);

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  let result;
  try {
    await writeConfig(ws, { threshold }, { revision: Number(line) });
    result = { ok: true };
  } catch (e) {
    result = { ok: false, code: e.code, message: e.message };
  }
  console.log(JSON.stringify(result));
});
console.log('ready');
