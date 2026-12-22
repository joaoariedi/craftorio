// #833 the size of a plan's step (packages/shared/plan-step-size.js): the rule the Documents sign-off shows and
// files as `complexity:n` / `impact:n`. It reads the step's files (a new one counts twice), requirements, tasks and
// what it builds; a step creating a file or building a client, a server, a suite… is never low.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../plan-step-size');

const PLAN = [
  '# Plan', '', '## Files that change', '',
  '**New**', '- `src/api/cart-client.js`: GET and PUT', '- `test/fake-api-server.js`: a fake API', '',
  '**Changed**', '- `src/cart.js`: through the client', '- `src/deadline.js` (new): the deadline', '',
  '## Order of work', '', '1. One.', '',
].join('\n');

test('#833 newFiles reads the **New** group and a "(new)" mark, not the changed files', () => {
  assert.deepEqual(S.newFiles(PLAN), ['src/api/cart-client.js', 'test/fake-api-server.js', 'src/deadline.js']);
  assert.deepEqual(S.newFiles(PLAN.replace('**New**', '**Novos**')), ['src/api/cart-client.js', 'test/fake-api-server.js', 'src/deadline.js']);
});

test('#833 sizeStep: a one-file edit is low; a client, a fake server and a contract suite is high', () => {
  const small = S.sizeStep({ text: 'Set the 7-day deadline in src/deadline.js.', files: ['src/deadline.js'] });
  const large = S.sizeStep({
    text: 'Cart in the account: the GET/PUT client, a fake API server and the contract suite (R1, R2, R3).',
    files: ['src/api/cart-client.js', 'test/fake-api-server.js', 'test/cart-contract.test.js', 'src/cart.js'],
    created: ['src/api/cart-client.js', 'test/fake-api-server.js', 'test/cart-contract.test.js'],
    refs: ['R1', 'R2', 'R3'],
  });
  assert.deepEqual([small, large], [{ complexity: 1, impact: 2, level: 'low' }, { complexity: 5, impact: 4, level: 'high' }]);
});

test('#833 sizeStep: a step creating a file or building a module (in Portuguese too) is never low', () => {
  assert.equal(S.sizeStep({ text: 'Create src/store.js.', files: ['src/store.js'], created: ['src/store.js'] }).level, 'medium');
  assert.equal(S.sizeStep({ text: 'Criar o cliente da API do carrinho.' }).complexity >= 3, true);
  assert.equal(S.sizeStep({ text: 'Notas da versão.' }).level, 'low');
});

test('#833 sizeStep: a folder in a path (src/api/, `services/`, node_modules, cart.service.js) builds nothing', () => {
  for (const text of ['Fix the typo in src/api/cart.js.', 'Rename the folder `services/`.', 'Ignore node_modules in the lint.', 'Fix cart.service.js.']) {
    assert.deepEqual(S.sizeStep({ text, files: ['src/api/cart.js'] }), { complexity: 1, impact: 2, level: 'low' }, text);
  }
});

test('#833 sizeStep: one thing named twice (suite/suites, service/services, cliente/client) counts once', () => {
  const files = ['src/a.js', 'src/b.js', 'src/c.js'];
  const once = S.sizeStep({ text: 'Move the suite.', files }).complexity;
  for (const text of ['Move the suite and the other suites.', 'Move the service and the other services.', 'Mover o cliente (the client).']) {
    assert.equal(S.sizeStep({ text, files }).complexity, once, text);
  }
});

test('#833 sizeStep: the step\'s tasks (its list lines) add to its size', () => {
  const plain = S.sizeStep({ text: 'Edit src/a.js.', files: ['src/a.js'] }).complexity;
  const tasks = S.sizeStep({ text: 'Edit src/a.js:\n- the header\n- the rows\n- the totals\n- the footer', files: ['src/a.js'] }).complexity;
  assert.ok(tasks > plain, `${plain} → ${tasks}`);
});

test('#833 resize keeps 1–5; levelOf maps 1–2 low, 3 medium, 4–5 high; stepLabels writes the labels', () => {
  assert.deepEqual([S.resize(1, -1), S.resize(5, 1), S.resize(3, 1)], [1, 5, 4]);
  assert.deepEqual([1, 2, 3, 4, 5].map(S.levelOf), ['low', 'low', 'medium', 'high', 'high']);
  assert.deepEqual(S.stepLabels({ complexity: 4, impact: 3, level: 'high' }, ['area:engine']), ['complexity:4', 'impact:3', 'area:engine']);
});

test('#833 areasOf: the project\'s area labels naming a folder of the step\'s files, none when it has none', () => {
  const known = ['area:engine', 'area:renderer', 'bug', 'area:docs'];
  assert.deepEqual(S.areasOf(['packages/engine/a.js', 'docs/x.md'], known), ['area:docs', 'area:engine']);
  assert.deepEqual([S.areasOf(['src/a.js'], known), S.areasOf(['packages/engine/a.js'], [])], [[], []]);
});
