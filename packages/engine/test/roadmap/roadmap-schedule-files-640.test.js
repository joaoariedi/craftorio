// #640 the Roadmap's order follows the files as they are now: an item's checked file map decides who waits for whom,
// an item with files to review never starts beside another, the order is rebuilt with its reasons and what changed,
// the order set by hand is kept and its clashes shown, and a free lane gets small work that meets nothing at work.
// Acceptance test, written before the code.
// Seams: the domain's pure advance(roadmap, { runOf }) as roadmap-schedule-381.test.js drives it, saveStages on a temp
// dir as roadmap-dependency-738.test.js, and packages/engine/domains/roadmap/roadmap-schedule.js (pure).
// The interface this test assumes: item.fileMap = { files, changes, review } (files used instead of the body's list;
// review not empty: "files to review"); runOf(runId).changedFiles, what a run really changed; rebuildOrder(roadmap,
// previous) -> { waits, changes, clashes }; freeLane(roadmap, { issues }) -> null | { offers, why }.
// New exports are read inside each test: before the code exists each test fails on its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const roadmaps = () => require('../../domains/roadmap/roadmap');
const rebuildOrder = (...args) => require('../../domains/roadmap/roadmap-schedule').rebuildOrder(...args);
const freeLane = (...args) => require('../../domains/roadmap/roadmap-schedule').freeLane(...args);

const dependsOn = (...ns) => `## Depends on\n${ns.map((n) => `- #${n}`).join('\n')}\n`;
const files = (...ps) => `## Expected files\n${ps.map((p) => `- \`${p}\`: change it`).join('\n')}\n`;
const map = (...ps) => ({ fileMap: { files: ps, changes: [], review: [] } });
const toReview = (p) => ({ body: files(p), fileMap: { files: [], changes: [{ kind: 'gone', from: p, to: [] }], review: [p] } });

const item = (id, number, extra = {}) => ({ id, workflow: 'feature.yaml', inputs: { mode: 'remote' }, mock: false, number, status: 'planned', runId: null, runs: [], error: null, body: '', ...extra });
const started = (id, number, extra = {}) => item(id, number, { runId: `run-${id}`, runs: [`run-${id}`], ...extra });
const stage = (id, items) => ({ id, name: '', note: '', items });
const plan = (...items) => ({ state: 'running', simulated: false, error: null, pausedBy: null, scope: null, stages: [stage('s1', items)], updatedAt: null });
const running = (changedFiles) => (runId) => (runId === 'run-a' ? { status: 'running', ...(changedFiles ? { changedFiles } : {}) } : null);
const reasonOf = (step, id) => String(step.roadmap.stages.flatMap((s) => s.items).find((x) => x.id === id).waitReason ?? '');
const startedIds = (step) => step.start.map((x) => x.id);

// ---- the file map in the schedule
test('#640 advance: files that now meet, though the issues\' lists do not, make the item wait', () => {
  const step = roadmaps().advance(plan(
    started('a', 413, { body: files('src/old.js'), ...map('src/x.js') }),
    item('b', 412, { body: files('src/x.js') }),
  ), { runOf: running() });
  assert.deepEqual([startedIds(step), reasonOf(step, 'b')], [[], 'waits for #413: same file x.js']);
});

test('#640 advance: files that no longer meet, though the issues\' lists do, hold nothing', () => {
  const step = roadmaps().advance(plan(
    started('a', 413, { body: files('src/x.js') }),
    item('b', 412, { body: files('src/x.js'), ...map('src/y.js') }),
  ), { runOf: running() });
  assert.deepEqual([startedIds(step), reasonOf(step, 'b')], [['b'], '']);
});

test('#640 advance: a folder meets a file under it, whichever item lists the folder; not a folder whose name only starts the same', () => {
  const startsBeside = (a, b) => {
    const step = roadmaps().advance(plan(started('a', 413, { body: files(a) }), item('b', 412, { body: files(b) })), { runOf: running() });
    return [startedIds(step), reasonOf(step, 'b').startsWith('waits for #413')];
  };
  assert.deepEqual(
    [startsBeside('src/home/', 'src/home/sub/x.js'), startsBeside('src/home/sub/x.js', 'src/home/'), startsBeside('src/home/', 'src/home-page/x.js')],
    [[[], true], [[], true], [['b'], false]],
  );
});

test('#640 advance: an item waits for a running one that really changed its file, listed or not', () => {
  const step = roadmaps().advance(plan(
    started('a', 413, { body: files('src/a.js') }),
    item('b', 412, { body: files('src/x.js') }),
    item('c', 414, { body: files('src/c.js') }),
  ), { runOf: running(['src/a.js', 'src/x.js']) });
  assert.deepEqual([startedIds(step), reasonOf(step, 'b')], [['c'], 'waits for #413: same file x.js']);
});

test('#640 advance: an item with files to review waits beside a running one, saying so, and starts alone', () => {
  const step = roadmaps().advance(plan(started('a', 413, { body: files('src/a.js') }), item('b', 412, toReview('src/lost.js'))), { runOf: running() });
  const alone = roadmaps().advance(plan(item('b', 412, toReview('src/lost.js'))), { runOf: () => null });
  const reason = reasonOf(step, 'b');
  assert.deepEqual([startedIds(step), reason.includes('files to review'), reason.includes('lost.js'), startedIds(alone)], [[], true, true, ['b']]);
});

test('#640 advance: nothing starts beside a running item with files to review', () => {
  const step = roadmaps().advance(plan(started('a', 413, toReview('src/lost.js')), item('b', 412, { body: files('src/b.js') })), { runOf: running() });
  assert.deepEqual(startedIds(step), []);
});

test('#640 advance: of two planned items, one with files to review, only the first listed starts', () => {
  const lost = () => item('lost', 412, toReview('src/lost.js'));
  const sure = () => item('sure', 414, { body: files('src/b.js') });
  const order = (...items) => startedIds(roadmaps().advance(plan(...items), { runOf: () => null }));
  assert.deepEqual([order(lost(), sure()), order(sure(), lost())], [['lost'], ['sure']]);
});

// #967: a path the line's description names is context (`src/x.js` here), never a file of the item
const mentions = (p) => `## Expected files\n- \`${p}\`: reads \`src/x.js\`\n`;

test('#967 advance: with no file map yet, a path only a description names makes nobody wait', () => {
  const step = roadmaps().advance(plan(started('a', 413, { body: files('src/x.js') }), item('b', 412, { body: mentions('src/b.js') })), { runOf: running() });
  assert.deepEqual([startedIds(step), reasonOf(step, 'b')], [['b'], '']);
});

test('#967 filesWait: paths listed in parentheses before any other count; a remark in parentheses does not', () => {
  const { filesWait } = require('../../domains/roadmap/roadmap-schedule');
  const waits = (line, file) => !!filesWait({ number: 2, body: files(file) }, [{ number: 1, body: `## Expected files\n- ${line}\n` }]);
  const listed = [
    '(`src/roadmap.js`, `src/cards/*.js`) and `docs/renderer.md`',
    'the screen (`src/roadmap.js`, `src/cards/*.js`) and `docs/renderer.md`',
    'the screen (`src/roadmap.js` (new), `src/cards/*.js`) and `docs/renderer.md`: why',
    'the screen (src/roadmap.js, src/cards/*.js) and docs/renderer.md',
  ];
  for (const line of listed) assert.deepEqual(['src/roadmap.js', 'src/cards/one.js', 'docs/renderer.md'].map((f) => waits(line, f)), [true, true, true], line);
  const remarks = [
    'the screen (see `src/x.js`): `src/roadmap.js`',
    'the settings (`src/x.js`): `src/roadmap.js`',
    'the settings (`src/x.js`) — `src/roadmap.js` (new)',
    'the settings (src/x.js): src/roadmap.js',
    'the screen (`src/roadmap.js`): reads `src/x.js`',
    '`src/roadmap.js` (`src/x.js`), `docs/renderer.md`',
    '`src/roadmap.js` (with `src/x.js`): why',
  ];
  for (const line of remarks) assert.deepEqual(['src/roadmap.js', 'src/x.js'].map((f) => waits(line, f)), [true, false], line);
});

test('#640 saveStages keeps an item\'s file map when the screen does not send it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roadmap-640-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const issues = [{ number: 1, title: 'Issue 1', url: 'https://github.com/o/r/issues/1', body: files('src/old.js'), pullRequests: [] }];
  const fileMap = { files: ['src/new.js'], changes: [{ kind: 'moved', from: 'src/old.js', to: ['src/new.js'] }], review: [] };
  const [s] = roadmaps().saveStages(dir, 'proj', [{ name: 'One', items: [{ workflow: 'feature.yaml', number: 1 }] }], { issues }).stages;
  roadmaps().updateRoadmap(dir, 'proj', (r) => ({ ...r, stages: r.stages.map((x) => ({ ...x, items: x.items.map((i) => ({ ...i, fileMap })) })) }));
  roadmaps().saveStages(dir, 'proj', [{ id: s.id, name: 'Renamed', items: [{ id: s.items[0].id, workflow: 'feature.yaml', number: 1 }] }], { issues });
  const [saved] = roadmaps().readRoadmap(dir, 'proj').stages;
  assert.deepEqual([saved.name, saved.items[0].fileMap], ['Renamed', fileMap]);
});

// ---- the order built again
const pair = (w) => [w.number, w.waitsFor];

test('#640 rebuildOrder: each pair that waits, with its reason: a dependency, and a file two items share', () => {
  const { waits, changes, clashes } = rebuildOrder(plan(
    item('a', 413, { body: files('src/x.js') }),
    item('b', 412, { body: files('src/old.js'), ...map('src/x.js') }),
    item('c', 414, { body: dependsOn(413) }),
    item('d', 415, { body: files('src/alone.js') }),
  ));
  const sorted = [...waits].sort((x, y) => x.number - y.number);
  assert.deepEqual(sorted.map((w) => [...pair(w), w.files]), [[412, 413, ['src/x.js']], [414, 413, []]]);
  assert.match(sorted[0].reason, /#413.*x\.js/);
  assert.match(sorted[1].reason, /#413/);
  assert.deepEqual([changes, clashes], [[], []]);
});

test('#640 rebuildOrder: an item already done holds nobody', () => {
  const { waits } = rebuildOrder(plan(
    started('a', 413, { status: 'done', body: files('src/x.js') }),
    item('b', 412, { body: files('src/x.js') }),
    item('c', 414, { body: files('src/x.js') }),
  ));
  assert.deepEqual(waits.map(pair), [[414, 412]]);
});

test('#640 rebuildOrder: after a merge moved files, what changed against the previous order: a wait added, a wait removed', () => {
  const items = (b, c) => plan(
    item('a', 413, { body: files('src/x.js') }),
    item('b', 412, { body: files('src/old.js'), ...map(b) }),
    item('c', 414, { body: files('src/x.js'), ...map(c) }),
  );
  const previous = rebuildOrder(items('src/old.js', 'src/x.js'));
  const { changes } = rebuildOrder(items('src/x.js', 'src/moved.js'), previous);
  const sorted = [...changes].sort((x, y) => x.number - y.number);
  assert.deepEqual(sorted.map((c) => [...pair(c), c.change]), [[412, 413, 'added'], [414, 413, 'removed']]);
  assert.match(sorted[0].reason, /x\.js/);
});

test('#640 rebuildOrder: the order set by hand is kept, and an item listed before the one it depends on is a clash', () => {
  const roadmap = plan(item('b', 412, { body: dependsOn(413) }), item('a', 413), item('c', 414, { body: dependsOn(413) }));
  const before = JSON.parse(JSON.stringify(roadmap.stages));
  const { clashes } = rebuildOrder(roadmap);
  assert.deepEqual([roadmap.stages, clashes.map(pair)], [before, [[412, 413]]]);
  assert.match(clashes[0].reason, /#413/);
});

test('#640 rebuildOrder: an item let run beside shared files ("Run anyway") waits for nobody over a file; others still wait for it', () => {
  const { waits } = rebuildOrder(plan(
    item('a', 413, { body: files('src/x.js') }),
    item('b', 412, { body: files('src/x.js'), allowSharedFiles: true }),
    item('c', 414, { body: files('src/x.js') }),
  ));
  assert.deepEqual(waits.map(pair).sort((x, y) => x[0] - y[0] || x[1] - y[1]), [[414, 412], [414, 413]]);
});

// ---- #618 a translation catalog two items share, its keys declared on its line
const catalogs = (...keys) => `## Expected files\n- \`i18n/en.json\`, \`i18n/pt-BR.json\`${keys.length ? `: keys ${keys.map((k) => `\`${k}\``).join(', ')}` : ''}\n`;
// what two planned items sharing the catalogs do: who starts, and who waits for whom in the order
const beside = (first, second) => {
  const items = () => plan(item('a', 413, { body: first }), item('b', 412, { body: second }));
  return [startedIds(roadmaps().advance(items(), { runOf: () => null })), rebuildOrder(items()).waits.map(pair)];
};

test('#618 advance, rebuildOrder: two items that declare disjoint keys of the same catalogs start together', () => {
  assert.deepEqual(beside(catalogs('settings.row_remove', 'settings.row_rename'), catalogs('backlog.wait_line')), [['a', 'b'], []]);
});

test('#618 advance, rebuildOrder: the same catalogs with no keys on one side, or the same key on both, still wait', () => {
  const holds = [['a'], [[412, 413]]];
  assert.deepEqual(
    [beside(catalogs('settings.row_remove'), catalogs()), beside(catalogs('settings.row_remove'), catalogs('settings.row_remove'))],
    [holds, holds],
  );
});

// the item b of a step that waits for a running or chosen a: its structured wait, what the card translates
const waitFiles = (step) => step.roadmap.stages[0].items.find((x) => x.id === 'b').waitFiles;
const catalogWait = (...whys) => ({ waitsFor: 413, files: whys.map((why, n) => ({ path: ['i18n/en.json', 'i18n/pt-BR.json'][n], why })) });

test('#618 advance: a wait on a catalog says which files and why; an ordinary file has no such reason', () => {
  const stepOf = (a, b) => roadmaps().advance(plan(started('a', 413, { body: a }), item('b', 412, { body: b })), { runOf: running() });
  assert.deepEqual([
    waitFiles(stepOf(catalogs('a.b'), catalogs())),
    waitFiles(stepOf(catalogs('a.b'), catalogs('a.b.c'))),
    waitFiles(stepOf(files('src/x.js'), files('src/x.js'))),
    waitFiles(stepOf(files('src/x.js'), files('src/y.js'))),
  ], [catalogWait('keys_missing', 'keys_missing'), catalogWait('keys_overlap', 'keys_overlap'), { waitsFor: 413, files: [{ path: 'src/x.js' }] }, undefined]);
});

test('#618 advance: a running item holds when its run changed a key it does not declare, or when its catalog could not be read', () => {
  const stepOf = (changedKeys, changedFiles = ['i18n/en.json']) => roadmaps().advance(
    plan(started('a', 413, { body: catalogs('settings.row') }), item('b', 412, { body: catalogs('backlog.wait') })),
    { runOf: () => ({ status: 'running', changedFiles, changedKeys }) },
  );
  const en = { waitsFor: 413, files: [{ path: 'i18n/en.json', why: 'keys_undeclared' }] };
  assert.deepEqual([
    startedIds(stepOf({ 'i18n/en.json': ['settings.row.one', 'settings.row'] })),
    startedIds(stepOf({}, ['src/a.js'])),
    waitFiles(stepOf({ 'i18n/en.json': ['settings.row', 'settings.other'] })),
    waitFiles(stepOf({ 'i18n/en.json': null })),
    waitFiles(stepOf(undefined)),
    waitFiles(stepOf(null, [])),
  ], [['b'], ['b'], en, en, en, catalogWait('keys_undeclared', 'keys_undeclared')]);
});

test('#618 advance: a running item that changed a catalog it never listed holds the one that declares its keys', () => {
  const step = roadmaps().advance(plan(started('a', 413, { body: files('src/a.js') }), item('b', 412, { body: catalogs('a.b') })), {
    runOf: () => ({ status: 'running', changedFiles: ['i18n/en.json'], changedKeys: { 'i18n/en.json': ['c.d'] } }),
  });
  assert.deepEqual(waitFiles(step), { waitsFor: 413, files: [{ path: 'i18n/en.json', why: 'keys_undeclared' }] });
});

test('#618 advance: in a group, every issue that lists the catalog declares its keys', () => {
  const group = (second) => item('b', 412, { issues: [{ number: 412, body: catalogs('a.b') }, { number: 415, body: second }] });
  const starts = (second) => startedIds(roadmaps().advance(plan(started('a', 413, { body: catalogs('c.d') }), group(second)), { runOf: running() }));
  assert.deepEqual([starts(catalogs('a.c')), starts(files('src/b.js')), starts(catalogs()), starts(catalogs('c.d'))], [['b'], ['b'], [], []]);
});

test('#618 advance: independent catalogs never release a dependency or files to review', () => {
  const stepOf = (extra) => roadmaps().advance(plan(started('a', 413, { body: catalogs('a.b') }), item('b', 412, { body: catalogs('a.c'), ...extra })), { runOf: running() });
  const dependency = stepOf({ body: catalogs('a.c') + dependsOn(413) });
  const review = stepOf({ fileMap: { files: ['i18n/en.json'], changes: [], review: ['src/lost.js'] } });
  assert.deepEqual([reasonOf(dependency, 'b'), waitFiles(dependency), reasonOf(review, 'b'), waitFiles(review)], ['waits for #413', undefined, 'files to review: lost.js', undefined]);
});

test('#618 the wait follows the active set: it names the running item, and goes when that one ends', () => {
  const items = () => plan(started('a', 413, { body: catalogs('a.b') }), started('c', 414, { body: catalogs('x.y') }), item('b', 412, { body: catalogs('x.y', 'a.b') }));
  const stepOf = (...atWork) => roadmaps().advance(items(), { runOf: (id) => (atWork.includes(id) ? { status: 'running' } : { status: 'success', merged: true }) });
  assert.deepEqual([waitFiles(stepOf('run-a', 'run-c')).waitsFor, waitFiles(stepOf('run-c')).waitsFor, startedIds(stepOf())], [413, 414, ['b']]);
});

// whether b waits for a running a, the same in planning, the dispatch, the screen's copy and the last look before a start
function sameAnswer(first, second) {
  const { filesHold, markWaits, scheduleOrder } = require('../../domains/roadmap/roadmap-schedule');
  const items = () => plan(started('a', 413, { body: first }), item('b', 412, { body: second }));
  const step = roadmaps().advance(items(), { runOf: running() });
  const marked = markWaits(roadmaps().withStatus(items(), running())).stages[0].items;
  const asked = [
    startedIds(step).length === 0, !!marked[1].waitReason, !!filesHold(marked[1], [marked[0]]), rebuildOrder(items()).waits.length > 0,
    scheduleOrder([{ number: 413, body: first }, { number: 412, body: second }]).conflicts.length > 0,
  ];
  assert.deepEqual([new Set(asked).size, marked[1].waitReason, marked[1].waitFiles], [1, reasonOf(step, 'b') || undefined, waitFiles(step)], second);
  return asked[0];
}

test('#618 planning, dispatch, the screen\'s copy and the last look before a start give the same answer', () => {
  const pairs = [[catalogs('a.b'), catalogs('a.c')], [catalogs('a.b'), catalogs()], [catalogs('a.b'), catalogs('a')], [catalogs('a.b') + files('src/x.js'), files('src/x.js') + catalogs('a.c')]];
  for (const [first, second] of pairs) sameAnswer(first, second);
});

// ---- #1035 the verdict of each shared file, kept in the order. An independent file beside one that holds may be listed
// too (`overlaps` is the whole comparison): only the ones that hold are pinned here
const holding = (w) => (w.overlaps || []).filter((o) => o.verdict !== 'independent');
const orderOf = (first, second) => rebuildOrder(plan(item('a', 413, { body: first }), item('b', 412, { body: second }))).waits;

test('#1035 one shared file not proven independent holds the item: every decision agrees, and the order names that file with its verdict', () => {
  const unsafe = { path: 'src/x.js', verdict: 'unknown', reason: 'unsupported_format' };
  const both = (verdict, reason) => ['i18n/en.json', 'i18n/pt-BR.json'].map((path) => ({ path, verdict, reason }));
  const cases = [
    [catalogs('a.b'), catalogs('a.c'), []],
    [catalogs('a.b') + files('src/x.js'), files('src/x.js') + catalogs('a.c'), [unsafe]],
    [catalogs('a.b'), catalogs('a'), both('conflict', 'keys_overlap')],
    [catalogs('a.b'), catalogs(), both('unknown', 'keys_missing')],
    [files('i18n/'), catalogs('a.b'), both('unknown', 'keys_missing')],
  ];
  for (const [first, second, overlaps] of cases) {
    assert.equal(sameAnswer(first, second), overlaps.length > 0, second);
    const waits = orderOf(first, second);
    assert.deepEqual(waits.map((w) => [...pair(w), w.files, holding(w)]), overlaps.length ? [[412, 413, overlaps.map((o) => o.path), overlaps]] : [], second);
  }
});

test('#1035 source code, lockfiles, changelogs, generated files and other JSON still hold, whatever keys their lines declare; the card gets no new reason', () => {
  for (const file of ['src/x.js', 'package.json', 'i18n/package-lock.json', 'i18n/CHANGELOG.json', 'i18n/generated/en.json']) {
    const body = (key) => `## Expected files\n- \`${file}\`: keys \`${key}\`\n`;
    const step = roadmaps().advance(plan(started('a', 413, { body: body('a.b') }), item('b', 412, { body: body('c.d') })), { runOf: running() });
    assert.deepEqual(
      [orderOf(body('a.b'), body('c.d')).map(holding), waitFiles(step)],
      [[[{ path: file, verdict: 'unknown', reason: 'unsupported_format' }]], { waitsFor: 413, files: [{ path: file }] }],
      file,
    );
  }
});

test('#1035 advance: a waiting item with no keys beside a run that changed undeclared ones: the reason is the run\'s', () => {
  const step = roadmaps().advance(plan(started('a', 413, { body: catalogs('a.b') }), item('b', 412, { body: catalogs() })), {
    runOf: () => ({ status: 'running', changedFiles: ['i18n/en.json', 'i18n/pt-BR.json'], changedKeys: { 'i18n/en.json': ['x.y'], 'i18n/pt-BR.json': ['x.y'] } }),
  });
  assert.deepEqual(waitFiles(step), catalogWait('keys_undeclared', 'keys_undeclared'));
});

test('#618 what the screen reads of a wait and the keys a run changed are never stored', () => {
  const extra = { waitReason: 'waits for #1: same file en.json', waitFiles: catalogWait('keys_missing'), changedFiles: ['i18n/en.json'], changedKeys: { 'i18n/en.json': ['a.b'] } };
  const [stored] = roadmaps().persisted(plan(item('b', 412, extra))).stages[0].items;
  assert.deepEqual(Object.keys(extra).filter((k) => k in stored), []);
});

// ---- a free lane
const issue = (number, labels, body, extra = {}) => ({ number, title: `Issue ${number}`, state: 'open', labels, body, ...extra });
// #413 runs, #412 waits for it: a lane is free
const waiting = (changedFiles) => roadmaps().advance(plan(
  started('a', 413, { body: files('src/x.js'), ...map('src/x.js', 'src/home/') }),
  item('b', 412, { body: files('src/x.js') }),
), { runOf: running(changedFiles) }).roadmap;

test('#640 freeLane: while an item waits, small work and technical debt that meet nothing at work are offered', () => {
  const issues = [
    issue(1, ['complexity:1'], files('src/one.js')),
    issue(2, ['complexity:2', 'type:feature'], files('src/two.js')),
    issue(3, ['complexity:8', 'type:refactor'], files('src/three.js')),
    issue(4, ['complexity:5', 'type:feature'], files('src/four.js')),
    issue(5, ['complexity:1'], files('src/five.js'), { state: 'closed' }),
    issue(6, ['complexity:1'], 'No list of files'),
    issue(7, ['complexity:1'], files('src/home/seven.js')),
    issue(412, ['complexity:1'], files('src/twelve.js')),
  ];
  const { offers, why } = freeLane(waiting(), { issues });
  assert.deepEqual([[...offers].sort((x, y) => x.number - y.number), why], [[
    { number: 1, title: 'Issue 1', files: ['src/one.js'] },
    { number: 2, title: 'Issue 2', files: ['src/two.js'] },
    { number: 3, title: 'Issue 3', files: ['src/three.js'] },
  ], '']);
});

test('#640 freeLane: an issue that meets what the running item really changed is not offered, and why names the running item', () => {
  const lane = freeLane(waiting(['src/one.js']), { issues: [issue(1, ['complexity:1'], files('src/one.js'))] });
  assert.deepEqual([lane.offers, lane.why.includes('#413')], [[], true]);
});

test('#967 freeLane: an issue whose description names a file at work is offered, with only the files it lists', () => {
  const lane = freeLane(waiting(), { issues: [issue(1, ['complexity:1'], mentions('src/one.js'))] });
  assert.deepEqual(lane.offers, [{ number: 1, title: 'Issue 1', files: ['src/one.js'] }]);
});

test('#640 freeLane: never offers an epic, queued or busy issue, one to enrich first, nor one that meets the waiting item\'s files', () => {
  const roadmap = roadmaps().advance(plan(
    started('a', 413, { body: files('src/x.js') }),
    item('b', 412, { body: files('src/x.js', 'src/wait.js') }),
  ), { runOf: running() }).roadmap;
  const small = (number, extra = {}, labels = ['complexity:1'], body = files(`src/free-${number}.js`)) => issue(number, labels, body, extra);
  const issues = [
    small(1),
    small(2, { isEpic: true }),
    small(3, {}, ['complexity:1', 'epic']),
    small(4, { queued: true }),
    small(5, { column: 'review' }),
    small(6, {}, ['complexity:1', 'needs-info']),
    small(7, { runs: [{ status: 'running' }] }),
    small(8, { runs: [{ status: 'pending' }] }),
    small(9, { pullRequests: [{ number: 90 }] }),
    small(10, {}, ['complexity:1'], files('src/wait.js')),
    small(11, { runs: [{ status: 'done' }] }),
  ];
  const lane = freeLane(roadmap, { issues });
  assert.deepEqual(lane.offers.map((o) => o.number).sort((x, y) => x - y), [1, 11]);
});

test('#640 freeLane: no lane is free while no planned item waits', () => {
  const issues = [issue(1, ['complexity:1'], files('src/one.js'))];
  const none = roadmaps().advance(plan(started('a', 413, { body: files('src/x.js') })), { runOf: running() }).roadmap;
  assert.deepEqual([freeLane(none, { issues }), freeLane(waiting(), { issues }).offers.length], [null, 1]);
});

test('#618 freeLane: an issue with keys of its own on a catalog at work is offered; one without keys, or with the same, is not', () => {
  const roadmap = roadmaps().advance(plan(started('a', 413, { body: catalogs('a.b') }), item('b', 412, { body: catalogs('a.b') })), { runOf: running() }).roadmap;
  const issues = [issue(1, ['complexity:1'], catalogs('a.c')), issue(2, ['complexity:1'], catalogs()), issue(3, ['complexity:1'], catalogs('a.b'))];
  assert.deepEqual(freeLane(roadmap, { issues }).offers.map((o) => o.number), [1]);
});
