// The module-cycle ratchet (#536, scripts/module-cycle.js): the current tree passes, a new edge in a cycle
// fails naming file and line, a listed edge that left the cycle must leave the list.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { checkModuleCycle, moduleCycles, readFrozen, render } = require('../scripts/module-cycle.js');

const ROOT = path.join(__dirname, '..');
const D = 'packages/engine/domains';
// a graph over three real domain modules: backlog -> run -> workspace -> backlog is one cycle
const edge = (a, b, line) => ({ from: `${D}/${a}/x.js`, to: `${D}/${b}/y.js`, line });
const ring = [edge('backlog', 'run', 3), edge('run', 'workspace', 4), edge('workspace', 'backlog', 5)];
const frozen = ['backlog -> run', 'run -> workspace', 'workspace -> backlog'];

// #661: the cases of this repository's own state are the rule's, run by npm run check (and the run's check step);
// what stays here proves the rule catches each thing, on a fixture.

test('a listed ring passes; requires outside a cycle are not edges', () => {
  const graph = [...ring, edge('agents', 'run', 9)];
  assert.deepEqual(Object.keys(moduleCycles(ROOT, graph).edges), frozen.slice().sort());
  assert.deepEqual(checkModuleCycle({ root: ROOT, frozen, graph }), []);
});

test('a new edge in the cycle fails, naming the file and line', () => {
  const graph = [...ring, edge('run', 'backlog', 12)];
  const problems = checkModuleCycle({ root: ROOT, frozen, graph });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].kind, 'cycle-edge');
  assert.equal(problems[0].file, `${D}/run/x.js`);
  assert.equal(problems[0].line, 12);
  assert.match(problems[0].message, /new edge in the module cycle/);
});

test('a new module joining the cycle fails; a require of a listed pair does not', () => {
  const joined = [...ring, edge('run', 'agents', 20), edge('agents', 'backlog', 21), edge('backlog', 'run', 30)];
  const problems = checkModuleCycle({ root: ROOT, frozen, graph: joined });
  assert.deepEqual(problems.map((p) => p.line).sort(), [20, 21]);
});

test('a listed edge that left the cycle must leave the list', () => {
  const graph = [edge('backlog', 'run', 3), edge('run', 'workspace', 4)]; // no way back: no cycle
  const problems = checkModuleCycle({ root: ROOT, frozen, graph });
  assert.equal(problems.length, 3);
  assert.ok(problems.every((p) => p.kind === 'leave-list' && /remove it from the list/.test(p.message)));
});
