// #381 issue dependency links order the work: a pure schedule of the issues (waves after what they depend on,
// cycles and unknown dependencies reported, two issues touching the same expected file never side by side), and
// the roadmap holding an item that depends on a running one or shares a file with it. Acceptance test, written
// before the code.
// Seams: packages/engine/domains/roadmap/roadmap-schedule.js (pure), the domain's pure advance(roadmap, { runOf })
// as roadmap-waiting-merge-423.test.js drives it, and saveStages on a temp dir as roadmap-dependency-738.test.js.
// The interface this test assumes: scheduleOrder(issues) -> { waves, order, cycles, missing, conflicts };
// filesWait(issue, running) -> null | { waitsFor, files, reason }; dependencyMap(issues) -> '#362 after #328; ...';
// advance gives an item that waits a `waitReason`; saveStages fills dependsOn from the issue's `## Depends on`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const schedule = () => require('../../domains/roadmap/roadmap-schedule');
const roadmaps = () => require('../../domains/roadmap/roadmap');

const dependsOn = (...ns) => `## Depends on\n${ns.map((n) => `- #${n}`).join('\n')}\n`;
const files = (...ps) => `## Expected files\n${ps.map((p) => `- \`${p}\`: change it`).join('\n')}\n`;
const iss = (number, body = '') => ({ number, body });

test('#381 scheduleOrder: waves put each issue after all it depends on, ties in input order', () => {
  const got = schedule().scheduleOrder([iss(1), iss(2, dependsOn(1)), iss(3), iss(4, dependsOn(2, 3))]);
  assert.deepEqual([got.waves, got.order, got.cycles, got.missing, got.conflicts], [[[1, 3], [2], [4]], [1, 3, 2, 4], [], [], []]);
});

test('#381 scheduleOrder: two issues of one wave sharing an expected file are split, and the pair is a conflict', () => {
  const got = schedule().scheduleOrder([iss(1, files('fronts/x/settings.js')), iss(2, files('fronts/x/settings.js')), iss(3, files('fronts/y/other.js'))]);
  assert.deepEqual([got.waves, got.conflicts], [[[1, 3], [2]], [{ issues: [1, 2], files: ['fronts/x/settings.js'] }]]);
});

test('#381 scheduleOrder: a cycle is reported and neither it nor what depends on it is scheduled', () => {
  const got = schedule().scheduleOrder([iss(2, dependsOn(1)), iss(1, dependsOn(2)), iss(3, dependsOn(1)), iss(4)]);
  assert.deepEqual([got.cycles, got.waves, got.order], [[[1, 2]], [[4]], [4]]);
});

test('#381 scheduleOrder: a dependency on an issue not in the input is reported as missing', () => {
  const got = schedule().scheduleOrder([iss(5, dependsOn(99)), iss(6)]);
  assert.deepEqual(got.missing, [{ number: 5, dependsOn: 99 }]);
});

test('#381 scheduleOrder: issue.links is used when given', () => {
  const got = schedule().scheduleOrder([{ number: 2, body: '', links: { dependsOn: [1], blocks: [] } }, iss(1)]);
  assert.deepEqual(got.waves, [[1], [2]]);
});

test('#381 scheduleOrder is deterministic: the same input gives the same output', () => {
  const input = [iss(1, files('a/x.js')), iss(2, files('a/x.js') + dependsOn(1)), iss(3, files('a/x.js'))];
  assert.deepEqual(schedule().scheduleOrder(input), schedule().scheduleOrder(JSON.parse(JSON.stringify(input))));
});

test('#381 filesWait: an issue sharing an expected file with a running one waits for it, naming the file', () => {
  const got = schedule().filesWait(iss(412, files('fronts/x/settings.js')), [iss(413, files('fronts/x/settings.js'))]);
  assert.deepEqual(got, { waitsFor: 413, files: ['fronts/x/settings.js'], reason: 'waits for #413: same file settings.js' });
});

test('#381 filesWait: several shared files are all named', () => {
  const got = schedule().filesWait(iss(412, files('src/a.js', 'src/b.js')), [iss(413, files('src/a.js', 'src/b.js', 'src/c.js'))]);
  assert.equal(got.reason, 'waits for #413: same files a.js, b.js');
});

test('#381 filesWait: no shared file -> null', () => {
  assert.equal(schedule().filesWait(iss(412, files('src/a.js')), [iss(413, files('src/b.js'))]), null);
});

test('#381 dependencyMap: who comes after whom, and the independent ones', () => {
  assert.equal(schedule().dependencyMap([iss(328), iss(362, dependsOn(328)), iss(363), iss(364)]), '#362 after #328; #363, #364 independent');
});

test('#381 dependencyMap: several dependencies on one line', () => {
  assert.equal(schedule().dependencyMap([iss(328), iss(362, dependsOn(328)), iss(365, dependsOn(328, 362))]), '#362 after #328; #365 after #328, #362');
});

test('#381 dependencyMap: a cycle is named at the end; no issues -> empty text', () => {
  const text = schedule().dependencyMap([iss(3), iss(1, dependsOn(2)), iss(2, dependsOn(1))]);
  assert.deepEqual([text.endsWith('; cycle #1, #2'), schedule().dependencyMap([])], [true, '']);
});

// roadmap advance, as roadmap-waiting-merge-423
const item = (id, number, extra = {}) => ({ id, workflow: 'feature.yaml', inputs: { mode: 'remote' }, mock: false, number, status: 'planned', runId: null, runs: [], error: null, body: '', ...extra });
const started = (id, number, extra = {}) => item(id, number, { runId: `run-${id}`, runs: [`run-${id}`], ...extra });
const stage = (id, items) => ({ id, name: '', note: '', items });
const plan = (stages) => ({ state: 'running', simulated: false, error: null, pausedBy: null, scope: null, stages, updatedAt: null });
const runningA = (runId) => (runId === 'run-a' ? { status: 'running' } : null);
const itemOf = (step, id) => step.roadmap.stages.flatMap((s) => s.items).find((x) => x.id === id);

test('#381 advance: a planned item sharing a file with a running one waits; the other starts', () => {
  const r = plan([stage('s1', [
    started('a', 413, { body: files('fronts/a/settings.js') }),
    item('b', 412, { body: files('fronts/a/settings.js') }),
    item('c', 414, { body: files('fronts/c/other.js') }),
  ])]);
  const step = roadmaps().advance(r, { runOf: runningA });
  assert.deepEqual([step.start.map((x) => x.id), itemOf(step, 'b').waitReason], [['c'], 'waits for #413: same file settings.js']);
});

test('#381 advance: the owner\'s allowSharedFiles override lets the item start', () => {
  const r = plan([stage('s1', [
    started('a', 413, { body: files('fronts/a/settings.js') }),
    item('b', 412, { body: files('fronts/a/settings.js'), allowSharedFiles: true }),
  ])]);
  assert.deepEqual(roadmaps().advance(r, { runOf: runningA }).start.map((x) => x.id), ['b']);
});

test('#381 advance: an item whose issue depends on a running one waits for it', () => {
  const r = plan([stage('s1', [
    started('a', 413, { body: files('fronts/a/settings.js') }),
    item('d', 415, { body: dependsOn(413) + files('fronts/d/own.js') }),
  ])]);
  const step = roadmaps().advance(r, { runOf: runningA });
  assert.deepEqual([step.start.map((x) => x.id), itemOf(step, 'd').waitReason], [[], 'waits for #413']);
});

test('#381 advance: two planned items sharing a file, nothing running: only the first starts', () => {
  const r = plan([stage('s1', [item('b', 412, { body: files('fronts/a/settings.js') }), item('e', 416, { body: files('fronts/a/settings.js') })])]);
  assert.deepEqual(roadmaps().advance(r, { runOf: () => null }).start.map((x) => x.id), ['b']);
});

// added after the review: the order inside one stage, an item waiting for its merge, cycles and unknown links
test('#381 advance: in one stage, the item listed first that depends on a planned one waits; only the dependency starts', () => {
  const r = plan([stage('s1', [item('d', 415, { body: dependsOn(413) }), item('a', 413)])]);
  const step = roadmaps().advance(r, { runOf: () => null });
  assert.deepEqual([step.start.map((x) => x.id), itemOf(step, 'd').waitReason], [['a'], 'waits for #413']);
});

test('#381 advance: an item whose issue depends on one waiting for its merge waits for it', () => {
  const inMonitor = (runId) => (runId === 'run-a' ? { status: 'running', atMergeGate: true, pr: { number: 7, url: 'https://github.com/o/r/pull/7', state: 'open' } } : null);
  const r = plan([stage('s1', [started('a', 413)]), stage('s2', [item('d', 415, { body: dependsOn(413) }), item('c', 414)])]);
  const step = roadmaps().advance(r, { runOf: inMonitor });
  assert.deepEqual([step.start.map((x) => x.id), itemOf(step, 'd').waitReason], [['c'], 'waits for #413']);
});

test('#381 advance: two items depending on each other (a cycle) never start, and both name the cycle', () => {
  const r = plan([stage('s1', [item('x', 1, { body: dependsOn(2) }), item('y', 2, { body: dependsOn(1) }), item('z', 3)])]);
  const step = roadmaps().advance(r, { runOf: () => null });
  assert.deepEqual(step.start.map((x) => x.id), ['z']);
  for (const id of ['x', 'y']) assert.match(String(itemOf(step, id).waitReason), /cycle #1, #2/);
});

test('#381 advance: a dependency on an open issue outside the roadmap is reported, and the item waits', () => {
  const r = plan([stage('s1', [item('m', 5, { body: dependsOn(99) }), item('n', 6)])]);
  const step = roadmaps().advance(r, { runOf: () => null });
  const reason = String(itemOf(step, 'm').waitReason);
  assert.deepEqual([step.start.map((x) => x.id), reason.includes('#99'), /not in the roadmap/.test(reason)], [['n'], true, true]);
});

test('#381 advance: a dependency on a closed issue outside the roadmap holds nothing', () => {
  const r = plan([stage('s1', [item('m', 5, { body: dependsOn(99) })])]);
  const step = roadmaps().advance(r, { runOf: () => null, closed: (key) => String(key).endsWith('99') });
  assert.deepEqual(step.start.map((x) => x.id), ['m']);
});

// added after the second review: advance's `open(key)` (the backlog knows the issue and it is open) decides which
// outside dependency holds; an issue the backlog does not know (e.g. older than the issues read) never holds.
// Without `open`, a dependency that is not closed holds (the test above).
test('#381 advance: a dependency on an issue the backlog does not know holds nothing; a known open one holds', () => {
  const r = () => plan([stage('s1', [item('m', 5, { body: dependsOn(99) })])]);
  const unknown = roadmaps().advance(r(), { runOf: () => null, open: () => false });
  const known = roadmaps().advance(r(), { runOf: () => null, open: (key) => String(key).endsWith('99') });
  assert.deepEqual([unknown.start.map((x) => x.id), known.start.map((x) => x.id)], [['m'], []]);
});

// a stage left with only planned items whose wait never ends by itself, and nothing running: the roadmap pauses
// with the reason in its error (never waits forever in silence)
test('#381 advance: a stage left with only a cycle, nothing running, pauses the roadmap naming the cycle', () => {
  const step = roadmaps().advance(plan([stage('s1', [item('x', 1, { body: dependsOn(2) }), item('y', 2, { body: dependsOn(1) })])]), { runOf: () => null });
  assert.deepEqual([step.start.length, step.roadmap.state, /cycle #1, #2/.test(String(step.roadmap.error))], [0, 'paused', true]);
});

test('#381 advance: an item depending on an issue of a later stage, nothing running, pauses the roadmap naming it', () => {
  const step = roadmaps().advance(plan([stage('s1', [item('d', 415, { body: dependsOn(413) })]), stage('s2', [item('a', 413)])]), { runOf: () => null });
  const error = String(step.roadmap.error);
  assert.deepEqual([step.start.length, step.roadmap.state, error.includes('#413'), error.includes('planned in a later stage')], [0, 'paused', true, true]);
});

// added after the third review: an item with no free slot is not a wait that never ends; a chain inside one stage
test('#381 advance: a planned item with no free slot beside items held by a cycle does not pause the roadmap', () => {
  const r = plan([stage('s1', [item('x', 1, { body: dependsOn(2) }), item('y', 2, { body: dependsOn(1) }), item('z', 3)])]);
  const step = roadmaps().advance(r, { runOf: () => null, canStart: (x) => x.id !== 'z' });
  assert.deepEqual([step.start.length, step.roadmap.state, step.roadmap.error ?? null], [0, 'running', null]);
});

test('#381 advance: a chain in one stage (#415 waits for #413, #413 depends on open #99 outside) pauses naming both waits', () => {
  const r = plan([stage('s1', [item('d', 415, { body: dependsOn(413) }), item('a', 413, { body: dependsOn(99) })])]);
  const step = roadmaps().advance(r, { runOf: () => null, open: (key) => String(key).endsWith('99') });
  const error = String(step.roadmap.error);
  assert.deepEqual([step.start.length, step.roadmap.state, error.includes('#415 waits for #413'), error.includes('#413 depends on #99, not in the roadmap')], [0, 'paused', true, true]);
});

test('#381 advance: an item depending on an open issue outside the roadmap, nothing running, pauses the roadmap naming it', () => {
  const step = roadmaps().advance(plan([stage('s1', [item('m', 5, { body: dependsOn(99) })])]), { runOf: () => null });
  assert.deepEqual([step.start.length, step.roadmap.state, String(step.roadmap.error).includes('#99')], [0, 'paused', true]);
});

test('#381 advance: an item waiting for a running one does not pause the roadmap', () => {
  const r = plan([stage('s1', [started('a', 413), item('d', 415, { body: dependsOn(413) })])]);
  const step = roadmaps().advance(r, { runOf: runningA });
  assert.deepEqual([step.start.length, step.roadmap.state], [0, 'running']);
});

test('#381 saveStages fills an item\'s dependsOn from its issue\'s "## Depends on" section', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roadmap-381-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const issue = (number, body = '') => ({ number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, body, pullRequests: [] });
  const saved = roadmaps().saveStages(dir, 'proj', [
    { name: 'One', items: [{ workflow: 'feature.yaml', number: 328 }] },
    { name: 'Two', items: [{ workflow: 'feature.yaml', number: 362 }] },
  ], { issues: [issue(328), issue(362, dependsOn(328))] });
  const read = roadmaps().readRoadmap(dir, 'proj');
  assert.equal(read.stages[1].items[0].dependsOn, saved.stages[0].items[0].id);
});

// ---- #618 the one exception to a shared file: a translation catalog whose keys both issues declare, with none in common
const CATALOG = 'packages/shared/i18n/en.json';
const lines = (...ls) => `## Expected files\n${ls.map((l) => `- ${l}`).join('\n')}\n`;
const keyed = (file, ...keys) => `\`${file}\`: keys ${keys.map((k) => `\`${k}\``).join(', ')}`;
const shared = (a, b) => schedule().filesWait(iss(2, a), [iss(1, b)])?.files ?? [];

test('#618 filesWait: disjoint keys of one catalog hold nothing; equal, parent or child keys do', () => {
  const meets = (mine, theirs) => shared(lines(keyed(CATALOG, ...mine)), lines(keyed(CATALOG, ...theirs))).length > 0;
  assert.deepEqual([
    meets(['a.b'], ['a.c']), meets(['a.b'], ['a.bc']), meets(['a.b', 'x.y'], ['x.z', 'a.c']),
    meets(['a.b'], ['a.b']), meets(['a.b'], ['a.b.c']), meets(['a.b.c'], ['a.b']), meets(['q.r', 'a'], ['a.b.c']),
  ], [false, false, false, true, true, true, true]);
});

test('#618 filesWait: keys missing or badly declared on either side hold', () => {
  const good = lines(keyed(CATALOG, 'a.b'));
  for (const bad of [`\`${CATALOG}\``, `\`${CATALOG}\`: new texts`, `\`${CATALOG}\`: keys`, keyed(CATALOG, 'c.*'), `${keyed(CATALOG, 'c.d')} and more`]) {
    assert.deepEqual([shared(good, lines(bad)), shared(lines(bad), good)], [[CATALOG], [CATALOG]], bad);
  }
});

test('#618 filesWait: another shared file beside an independent catalog still holds, and only it is named', () => {
  const got = schedule().filesWait(iss(2, lines(keyed(CATALOG, 'a.b'), '`src/a.js`: code')), [iss(1, lines('`src/a.js`: code', keyed(CATALOG, 'a.c')))]);
  assert.deepEqual(got, { waitsFor: 1, files: ['src/a.js'], reason: 'waits for #1: same file a.js' });
});

test('#618 filesWait: one exact catalog and also its folder or a pattern on a side hold', () => {
  for (const wide of ['packages/shared/i18n/', 'packages/shared/i18n/*.json']) {
    const both = lines(keyed(CATALOG, 'a.c'), keyed(wide, 'a.c'));
    assert.deepEqual([shared(lines(keyed(CATALOG, 'a.b')), both), shared(both, lines(keyed(CATALOG, 'a.b')))], [[CATALOG], [wide]], wide);
  }
});

test('#618 filesWait: declared keys change nothing on a lockfile, a changelog, a generated output, other JSON, a document or code', () => {
  const kept = [
    'package-lock.json', 'i18n/package-lock.json', 'CHANGELOG.md', 'i18n/changelog.json', 'README.md', 'docs/agents/testing.md', 'packages/shared/i18n/generated/en.json', 'package.json',
    'fronts/modules.json', 'i18n/index.js',
  ];
  for (const file of kept) assert.deepEqual(shared(lines(keyed(file, 'a.b')), lines(keyed(file, 'a.c'))), [file], file);
});

test('#618 filesWait: a generated output holds whatever the issues claim about it', () => {
  const claim = (file, key) => lines(`${keyed(file, key)}; generated by \`npm run docs\`, from inputs that are independent`);
  for (const file of ['README.md', CATALOG]) assert.deepEqual(shared(claim(file, 'a.b'), claim(file, 'a.c')), [file], file);
});

test('#618 scheduleOrder: issues with disjoint keys share a wave; with a key in common they are a conflict', () => {
  const got = schedule().scheduleOrder([iss(1, lines(keyed(CATALOG, 'a.b'))), iss(2, lines(keyed(CATALOG, 'a.c'))), iss(3, lines(keyed(CATALOG, 'a.b.c')))]);
  assert.deepEqual([got.waves, got.conflicts], [[[1, 2], [3]], [{ issues: [1, 3], files: [CATALOG] }]]);
});
