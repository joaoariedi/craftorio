// #601 said-and-seen.js details beyond the acceptance tests: an undone fact is not adjusted again by the next
// probe, a kept decision is asked again when the probe sees something new, the input is never mutated.
const test = require('node:test');
const assert = require('node:assert/strict');
const { change, compare, undo, choose, statusOf, seenOf } =require('../../domains/project/said-and-seen');

const AT = '2026-12-11T10:00:00.000Z';
const LATER = '2026-12-12T09:30:00.000Z';
const said = () => ({ settings: { test_command: 'npm test', changes: 'local' } });

test('an undone fact is not adjusted again while the probe sees the same', () => {
  const seen = [{ key: 'test_command', value: 'npm run test:ci', where: 'probe: suite' }];
  const back = undo(compare(said(), seen, { at: AT }).state, 'test_command');
  assert.equal(statusOf(back, 'test_command').status, 'different');
  const second = compare(back, seen, { at: LATER });
  assert.equal(second.same, true);
  assert.equal(second.state.settings.test_command, 'npm test');
});

test('a kept decision is asked again when the probe sees something new', () => {
  const first = compare(said(), [{ key: 'changes', value: 'remote', where: 'git log' }], { at: AT });
  const kept = choose(first.state, 'changes', 'mine');
  const second = compare(kept, [{ key: 'changes', value: 'fork', where: 'git log' }], { at: LATER });
  assert.deepEqual(second.waiting, [{ key: 'changes', said: 'local', seen: 'fork', where: 'git log' }]);
});

test('an empty command is not adjusted to what the probe found', () => {
  const r = compare({ settings: { check_command: '' } }, [{ key: 'check_command', value: 'npx eslint .', where: 'probe: checks' }], { at: AT });
  assert.equal(r.same, true);
  assert.equal(r.state.settings.check_command, '');
  assert.equal(statusOf(r.state, 'check_command').status, 'unchecked');
});

test('an adjustment stays undoable after a second probe', () => {
  const seen = [{ key: 'test_command', value: 'npm run test:ci', where: 'probe: suite' }];
  const second = compare(compare(said(), seen, { at: AT }).state, seen, { at: LATER });
  assert.equal(undo(second.state, 'test_command').settings.test_command, 'npm test');
});

test('a fact adjusted twice: undo goes back to the value before the last adjustment', () => {
  const first = compare(said(), [{ key: 'test_command', value: 'npm run test:ci', where: 'probe: suite' }], { at: AT });
  const second = compare(first.state, [{ key: 'test_command', value: 'yarn test', where: 'probe: suite' }], { at: LATER });
  assert.deepEqual(second.adjusted, [{ key: 'test_command', said: 'npm run test:ci', seen: 'yarn test', where: 'probe: suite' }]);
  assert.equal(second.state.settings.test_command, 'yarn test');
  assert.equal(undo(second.state, 'test_command').settings.test_command, 'npm run test:ci');
});

test('saving the same value keeps the check and a kept decision', () => {
  const kept = choose(compare(said(), [{ key: 'changes', value: 'remote', where: 'git log' }], { at: AT }).state, 'changes', 'mine');
  assert.equal(change(kept, 'changes', 'local'), kept);
});

test('compare never mutates the state it gets, and seenOf ignores a report without commands', () => {
  const input = said();
  const frozen = JSON.stringify(input);
  compare(input, [{ key: 'changes', value: 'remote', where: 'git log' }], { at: AT });
  assert.equal(JSON.stringify(input), frozen);
  assert.deepEqual(seenOf({}), []);
});
