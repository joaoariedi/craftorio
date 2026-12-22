// #922 the developer's own cases of the ledger's readModels, beside the acceptance tests of accounts:list.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readModels, readWindow, recordCall } = require('../../domains/accounts/ledger');
const workspace = require('../../domains/workspace/workspace');

const START = Date.parse('2026-12-16T10:00:00.000Z');
const QUERY = { accountId: 'one', start: START, end: START + 3600e3 };

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-models-922-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = workspace.setupWorkspace(dir, { persist: false });
  let n = 0;
  const call = (model, tokens) => recordCall(ws, { id: `call-${++n}`, time: new Date(START + n).toISOString(), accountId: 'one', model, tokens });
  return { ws, call };
}

test('#922 a model whose calls reported no tokens is listed last with none, and the rest still adds up to the window', async (t) => {
  const { ws, call } = setup(t);
  await call('a-silent', null);
  await call('b-model', { input: 30, output: 10 });
  const { models, complete } = readModels(ws, QUERY);
  assert.deepEqual(models, [{ model: 'b-model', tokens: 40, share: 1 }, { model: 'a-silent', tokens: 0, share: 0 }]);
  assert.deepEqual([complete, readWindow(ws, QUERY).tokens.total], [false, 40]);
});

test('#922 with no ledger yet there are no models, and nothing is missing', (t) => {
  assert.deepEqual(readModels(setup(t).ws, QUERY), { models: [], complete: true });
});
