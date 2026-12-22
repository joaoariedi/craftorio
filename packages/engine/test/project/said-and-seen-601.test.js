// #601: "Você disse / Eu vi", back end (craftorio-docs intents/2026-12-10-project-import/ intent.md R20.8, rules.md
// "Como funciona"): the import's answers compared with what the probe saw. A plain fact (the command that works) is
// adjusted by itself, told and with undo; a decision (how they work, when they publish, how much the AI decides) is
// never changed by itself: it waits for "use what was seen" or "keep mine", and a kept one is not asked again until
// the person changes it. Each setting knows whether it was checked and when, or that the probe cannot see it;
// changing it makes it unchecked again. Acceptance tests, written before the code; pure functions, no AI, no files.
//
// API assumed (implement these names):
// - packages/engine/domains/project/said-and-seen.js exports
//     seenOf(report) -> [{ key, value, where }]: what a probe report (domains/probe/report.js buildReport, its
//       `commands`: { <step id of workflows/probe.yaml>: <the command that passed> }) saw, as settings: the step
//       `suite` gives `test_command`, `checks` gives `check_command`, `install` `install_command`, `build`
//       `build_command`; `where` a non-empty string naming where it was seen;
//     compare(state, seen, { at }) -> { state, adjusted, waiting, same }: `state` is { settings: { <key>: <value> },
//       ... } (the import's answers and commands: test_command, check_command, install_command, build_command are
//       facts; changes, when_release, ai_merge are decisions; when_release and ai_merge the probe cannot see);
//       `seen` a list of { key, value, where } (seenOf's, and decisions read elsewhere, e.g. { key: 'changes',
//       value: 'remote', where: 'git log' }); `at` the probe's ISO date. Never mutates its input.
//       adjusted: [{ key, said, seen, where }] the facts it changed in the returned state's settings;
//       waiting:  [{ key, said, seen, where }] the decisions that differ, left unchanged, waiting for the person
//                 (a decision the person kept, still seen the same, is not in it);
//       same:     true when nothing was adjusted and nothing waits ("Tudo é como você disse");
//     undo(state, key) -> state: an adjusted fact back to what was said before its last adjustment (undoable until
//       the setting changes or a later probe adjusts it again);
//     choose(state, key, 'seen' | 'mine') -> state: "Usar o que vi" takes the seen value of a waiting decision,
//       "Manter o meu" keeps the setting and is not asked again until the setting changes;
//     change(state, key, value) -> state: the person changes a setting;
//     statusOf(state, key) -> { status: 'checked' | 'unchecked' | 'different' | 'cannot_see', at? }: "Conferido pela
//       sonda · {at}", "Ainda não conferido", "A sonda viu diferente", "A sonda não vê isto".
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => require('../../domains/project/said-and-seen');

const AT = '2026-12-11T10:00:00.000Z';
const LATER = '2026-12-12T09:30:00.000Z';

// what the person answered at the import
const said = () => ({
  settings: {
    test_command: 'npm test',
    check_command: 'npm run lint',
    changes: 'local',
    when_release: 'decide',
    ai_merge: 'see_first',
  },
});

// what the probe saw when everything is as the person said
const seenSame = () => [
  { key: 'test_command', value: 'npm test', where: 'probe: suite' },
  { key: 'check_command', value: 'npm run lint', where: 'probe: checks' },
  { key: 'changes', value: 'local', where: 'git log' },
];

const withSeen = (/** @type {any[]} */ list, /** @type {string} */ key, /** @type {any} */ value) =>
  list.map((s) => (s.key === key ? { ...s, value } : s));

const keys = (/** @type {any[]} */ list) => list.map((d) => d.key).sort();

test('seenOf: the commands that passed in the probe report become the settings it saw', () => {
  const { seenOf } = load();
  const seen = seenOf({
    steps: [],
    commands: { install: 'npm ci', suite: 'npm run test:ci', checks: 'npm run lint' },
  });
  const byKey = Object.fromEntries(seen.map((s) => [s.key, s.value]));
  assert.equal(byKey.test_command, 'npm run test:ci');
  assert.equal(byKey.check_command, 'npm run lint');
  assert.equal(byKey.install_command, 'npm ci');
  for (const s of seen) assert.equal(typeof s.where === 'string' && s.where.length > 0, true);
});

test('no difference: everything is as the person said, nothing adjusted, nothing waits', () => {
  const { compare } = load();
  const r = compare(said(), seenSame(), { at: AT });
  assert.equal(r.same, true);
  assert.deepEqual(r.adjusted, []);
  assert.deepEqual(r.waiting, []);
  assert.deepEqual(r.state.settings, said().settings);
});

test('each setting knows whether it was checked and when, or that the probe cannot see it', () => {
  const { compare, statusOf } = load();
  const before = said();
  assert.equal(statusOf(before, 'test_command').status, 'unchecked');
  const { state } = compare(before, seenSame(), { at: AT });
  assert.deepEqual(statusOf(state, 'test_command'), { status: 'checked', at: AT });
  assert.deepEqual(statusOf(state, 'changes'), { status: 'checked', at: AT });
  assert.equal(statusOf(state, 'when_release').status, 'cannot_see');
  assert.equal(statusOf(state, 'ai_merge').status, 'cannot_see');
});

test('a setting the person changes after a probe is unchecked again', () => {
  const { compare, change, statusOf } = load();
  const { state } = compare(said(), seenSame(), { at: AT });
  const changed = change(state, 'test_command', 'npm run test:unit');
  assert.equal(changed.settings.test_command, 'npm run test:unit');
  assert.equal(statusOf(changed, 'test_command').status, 'unchecked');
  assert.deepEqual(statusOf(changed, 'check_command'), { status: 'checked', at: AT });
});

test('a fact: the command that works is adjusted by itself, told with what was said, seen and where', () => {
  const { compare, statusOf } = load();
  const input = said();
  const r = compare(input, withSeen(seenSame(), 'test_command', 'npm run test:ci'), { at: AT });
  assert.equal(r.same, false);
  assert.deepEqual(r.waiting, []);
  assert.deepEqual(r.adjusted, [{ key: 'test_command', said: 'npm test', seen: 'npm run test:ci', where: 'probe: suite' }]);
  assert.equal(r.state.settings.test_command, 'npm run test:ci');
  assert.equal(input.settings.test_command, 'npm test', 'compare never mutates its input');
  assert.deepEqual(statusOf(r.state, 'test_command'), { status: 'checked', at: AT });
});

test('a fact adjusted by the probe can be undone back to what was said', () => {
  const { compare, undo } = load();
  const { state } = compare(said(), withSeen(seenSame(), 'test_command', 'npm run test:ci'), { at: AT });
  const back = undo(state, 'test_command');
  assert.equal(back.settings.test_command, 'npm test');
  assert.equal(back.settings.check_command, 'npm run lint');
});

test('a decision is never changed by itself: it waits, with what was said, seen and where', () => {
  const { compare, statusOf } = load();
  const r = compare(said(), withSeen(seenSame(), 'changes', 'remote'), { at: AT });
  assert.equal(r.same, false);
  assert.deepEqual(r.adjusted, []);
  assert.deepEqual(r.waiting, [{ key: 'changes', said: 'local', seen: 'remote', where: 'git log' }]);
  assert.equal(r.state.settings.changes, 'local');
  assert.equal(statusOf(r.state, 'changes').status, 'different');
});

test('a fact and a decision in the same probe: the fact is adjusted, the decision waits', () => {
  const { compare } = load();
  const seen = withSeen(withSeen(seenSame(), 'changes', 'remote'), 'check_command', 'npm run check');
  const r = compare(said(), seen, { at: AT });
  assert.deepEqual(keys(r.adjusted), ['check_command']);
  assert.deepEqual(keys(r.waiting), ['changes']);
  assert.equal(r.state.settings.check_command, 'npm run check');
  assert.equal(r.state.settings.changes, 'local');
});

test('a decision taken: "use what was seen" changes it to the seen value, now checked', () => {
  const { compare, choose, statusOf } = load();
  const { state } = compare(said(), withSeen(seenSame(), 'changes', 'remote'), { at: AT });
  const taken = choose(state, 'changes', 'seen');
  assert.equal(taken.settings.changes, 'remote');
  assert.equal(statusOf(taken, 'changes').status, 'checked');
});

test('a decision kept: "keep mine" leaves the setting as said', () => {
  const { compare, choose } = load();
  const { state } = compare(said(), withSeen(seenSame(), 'changes', 'remote'), { at: AT });
  const kept = choose(state, 'changes', 'mine');
  assert.equal(kept.settings.changes, 'local');
});

test('a second probe: a kept decision is not asked again while the setting stays the same', () => {
  const { compare, choose } = load();
  const seen = withSeen(seenSame(), 'changes', 'remote');
  const first = compare(said(), seen, { at: AT });
  const kept = choose(first.state, 'changes', 'mine');
  const second = compare(kept, seen, { at: LATER });
  assert.deepEqual(second.waiting, []);
  assert.deepEqual(second.adjusted, []);
  assert.equal(second.same, true);
  assert.equal(second.state.settings.changes, 'local');
});

test('a second probe: a kept decision is asked again once the person changed the setting', () => {
  const { compare, choose, change } = load();
  const seen = withSeen(seenSame(), 'changes', 'remote');
  const first = compare(said(), seen, { at: AT });
  const kept = choose(first.state, 'changes', 'mine');
  const changed = change(kept, 'changes', 'fork');
  const second = compare(changed, seen, { at: LATER });
  assert.deepEqual(second.waiting, [{ key: 'changes', said: 'fork', seen: 'remote', where: 'git log' }]);
  assert.equal(second.state.settings.changes, 'fork');
});

test('a second probe: the check date moves to the new probe and an adjusted fact stays adjusted', () => {
  const { compare, statusOf } = load();
  const seen = withSeen(seenSame(), 'test_command', 'npm run test:ci');
  const first = compare(said(), seen, { at: AT });
  const second = compare(first.state, seen, { at: LATER });
  assert.deepEqual(second.adjusted, []);
  assert.equal(second.same, true);
  assert.equal(second.state.settings.test_command, 'npm run test:ci');
  assert.deepEqual(statusOf(second.state, 'test_command'), { status: 'checked', at: LATER });
});
