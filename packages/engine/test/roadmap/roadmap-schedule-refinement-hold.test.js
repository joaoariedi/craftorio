// #1036 the schedule follows an item's refinement: one that waits for the owner (failed, or a question) holds no file,
// one in progress keeps its files and the items it holds say so, in the selection, the screen, the free lane and the order.
// Seams: the domain's pure advance(roadmap, { runOf, closed }) and roadmap-schedule.js (pure), as
// roadmap-schedule-files-640.test.js drives them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { advance } = require('../../domains/roadmap/roadmap');
const { freeLane, markWaits, rebuildOrder, stuckWaits } = require('../../domains/roadmap/roadmap-schedule');

const files = (...ps) => `## Expected files\n${ps.map((p) => `- \`${p}\`: change it`).join('\n')}\n`;
const dependsOn = (n) => `## Depends on\n- #${n}\n`;
const SHARED = files('src/x.js');
const WAIT_A = 'waits for #626: same file x.js';

const item = (id, number, extra = {}) => ({ id, workflow: 'feature.yaml', inputs: { mode: 'remote' }, mock: false, number, status: 'planned', runId: null, runs: [], error: null, body: SHARED, ...extra });
const refresh = (state, issueKey = 626) => ({ issueRefresh: { state, key: 'checked', issueKey } });
const a = (state, extra = {}) => item('a', 626, { ...(state ? refresh(state) : {}), ...extra });
const b = (extra = {}) => item('b', 618, extra);
const running = (x) => ({ ...x, runId: `run-${x.id}`, runs: [`run-${x.id}`] });
const plan = (items, extra = {}) => ({ state: 'running', simulated: false, error: null, pausedBy: null, scope: null, stages: [{ id: 's1', name: '', note: '', items }], updatedAt: null, ...extra });
const step = (roadmap, options = {}) => advance(roadmap, { runOf: (id) => (id ? { status: 'running' } : null), ...options });
const started = (s) => s.start.map((x) => x.id);
const itemOf = (roadmap, id) => roadmap.stages.flatMap((s) => s.items).find((x) => x.id === id);
const reason = (roadmap, id) => itemOf(roadmap, id).waitReason || '';
const pairs = (order) => order.waits.map((w) => [w.number, w.waitsFor]);

// ---- the selection
for (const state of ['failed', 'question']) {
  test(`#1036 ${state}: the other item is selected in both orders; the stopped one stays in the dispatch while nothing holds it`, () => {
    const first = step(plan([a(state), b()]));
    assert.deepEqual([started(first), reason(first.roadmap, 'b')], [['a', 'b'], '']);
    const second = step(plan([b(), a(state)]));
    assert.deepEqual([started(second), reason(second.roadmap, 'a')], [['b'], 'waits for #618: same file x.js']);
  });

  test(`#1036 ${state}: the stopped item's files to review hold nobody`, () => {
    const review = { fileMap: { files: [], changes: [{ kind: 'gone', from: 'src/lost.js', to: [] }], review: ['src/lost.js'] } };
    assert.deepEqual(started(step(plan([a(state, review), b({ body: files('src/y.js') })]))), ['a', 'b']);
    assert.deepEqual(started(step(plan([a(null, review), b({ body: files('src/y.js') })]))), ['a'], 'between two items that can start they still do');
  });
}

test('#1036 two items after a stopped one still hold each other', () => {
  const s = step(plan([a('failed'), b(), item('c', 620)]));
  assert.deepEqual([started(s), reason(s.roadmap, 'c')], [['a', 'b'], 'waits for #618: same file x.js']);
});

for (const state of [null, 'refreshing', 'correcting', 'retry', 'bypass']) {
  test(`#1036 ${state || 'no refinement'}: the item keeps its files, the later one waits for it`, () => {
    const s = step(plan([a(state), b()]));
    assert.deepEqual([started(s), reason(s.roadmap, 'b'), s.roadmap.state], [['a'], WAIT_A, 'running']);
  });
}

test('#1036 a simulated item, or any item of a simulated roadmap, is not stopped: it keeps its files', () => {
  assert.deepEqual(started(step(plan([a('failed', { mock: true }), b()]))), ['a']);
  assert.deepEqual(started(step(plan([a('failed'), b()], { simulated: true }))), ['a']);
});

test('#1036 a group is stopped by its failed issue only while the backlog does not know it closed', () => {
  const group = a('failed', { issues: [{ number: 626, body: SHARED }, { number: 627, body: '' }] });
  // the service's closed(): an item read from the platform is never told closed by the cache (areas/roadmap.js advanceEnv)
  const closed = (key, of) => !of && key === 626;
  assert.deepEqual(started(step(plan([group, b()]))), ['a', 'b']);
  assert.deepEqual(started(step(plan([group, b()]), { closed })), ['a']);
  const other = { ...group, ...refresh('failed', 999) };
  assert.deepEqual(started(step(plan([other, b()]))), ['a'], 'an issue the item no longer holds stops nothing');
});

test('#1036 an item that depends on the stopped one still waits for it', () => {
  const s = step(plan([a('failed'), b({ body: files('src/y.js') + dependsOn(626) })]));
  assert.deepEqual([started(s), reason(s.roadmap, 'b')], [['a'], 'waits for #626']);
});

test('#1036 a running item still holds both, the stopped one with its refinement kept', () => {
  const s = step(plan([running(item('r', 600)), a('failed'), b()]));
  assert.deepEqual([started(s), reason(s.roadmap, 'a'), reason(s.roadmap, 'b')], [[], 'waits for #600: same file x.js', 'waits for #600: same file x.js']);
  assert.equal(itemOf(s.roadmap, 'a').issueRefresh.state, 'failed');
});

// ---- the screen
for (const state of ['refreshing', 'correcting']) {
  test(`#1036 the screen says that an item waits for an earlier one ${state}, never for a later one`, () => {
    const shown = markWaits(plan([a(state), b()]));
    assert.deepEqual([reason(shown, 'a'), reason(shown, 'b')], ['', WAIT_A]);
    assert.deepEqual(itemOf(shown, 'b').waitFiles, { waitsFor: 626, files: [{ path: 'src/x.js' }] });
    const later = markWaits(plan([b(), a(state)]));
    assert.deepEqual([reason(later, 'a'), reason(later, 'b')], ['', '']);
  });
}

test('#1036 the screen shows no wait for an item the selection would not have chosen, or that holds nothing', () => {
  for (const state of ['failed', 'question', 'retry', 'bypass']) assert.equal(reason(markWaits(plan([a(state), b()])), 'b'), '', state);
  assert.equal(reason(markWaits(plan([a('refreshing', { mock: true }), b()])), 'b'), '', 'simulated');
  const held = markWaits(plan([item('d', 630, { body: '' }), a('refreshing', { body: SHARED + dependsOn(630) }), b()]));
  assert.deepEqual([reason(held, 'a'), reason(held, 'b')], ['waits for #630', ''], 'one that waits itself');
  const parent = plan([a('refreshing', { dependsOn: 'p' }), b()]);
  parent.stages.unshift({ id: 's0', name: '', note: '', disabled: true, items: [item('p', 640, { body: '' })] });
  assert.equal(reason(markWaits(parent), 'b'), '', 'one that waits for its parent');
});

test('#1036 Run anyway on an item that waits for a refinement: selected, and no wait shown', () => {
  const items = () => [a('refreshing'), b({ allowSharedFiles: true })];
  assert.deepEqual(started(step(plan(items()))), ['a', 'b']);
  assert.equal(reason(markWaits(plan(items())), 'b'), '');
});

test('#1036 a wait for a refinement never pauses the roadmap as stuck, with or without a free slot', () => {
  for (const canStart of [() => true, () => false]) assert.equal(step(plan([a('refreshing'), b()]), { canStart }).roadmap.state, 'running');
  assert.equal(stuckWaits(markWaits(plan([a('refreshing'), b()])), 0), '');
});

// ---- the free lane
test('#1036 the free lane a wait for a refinement opens offers nothing that meets the files in refinement', () => {
  const small = (number, file) => ({ number, title: `Small ${number}`, state: 'open', labels: ['complexity:1'], body: files(file) });
  const shown = markWaits(plan([a('refreshing', { body: files('src/x.js', 'src/only-a.js') }), b()]));
  const { offers } = freeLane(shown, { issues: [small(701, 'src/only-a.js'), small(702, 'src/free.js')] });
  assert.deepEqual(offers.map((o) => o.number), [702]);
});

// ---- the order
test('#1036 the rebuilt order lists no file wait for a stopped item; its own waits and the dependencies on it stay', () => {
  for (const state of ['failed', 'question']) {
    assert.deepEqual(pairs(rebuildOrder(plan([a(state), b()]))), [], state);
    assert.deepEqual(pairs(rebuildOrder(plan([b(), a(state)]))), [[626, 618]], `${state}, listed after`);
    assert.deepEqual(pairs(rebuildOrder(plan([a(state), b({ body: SHARED + dependsOn(626) })]))), [[618, 626]], `${state}, a dependency`);
  }
  for (const state of [null, 'refreshing', 'correcting', 'retry', 'bypass']) assert.deepEqual(pairs(rebuildOrder(plan([a(state), b()]))), [[618, 626]], String(state));
  assert.deepEqual(pairs(rebuildOrder(plan([a('failed'), b()], { simulated: true }))), [[618, 626]], 'simulated');
});
