// Runs board (LAB, Workflows › Runs v2): the model behind runs:board and runs:board-detail
// (packages/engine/fronts/build/domains/runs-board-model.js): the Roadmap's stations per run, the
// lanes by workflow, the finished runs by the owner's day with child runs under their parent, the
// status counts, the summary strip and "Needs you".
const test = require('node:test');
const assert = require('node:assert');
const { runCost } = require('@craftorio/shared/session-cost');
const model = require('../../fronts/build/domains/runs-board-model');

const NOW = Date.parse('2026-12-04T15:00:00Z'); // 12:00 in São Paulo
const TZ = 'America/Sao_Paulo';
const iso = (min) => new Date(NOW - min * 60000).toISOString();
const WF = {
  metadata: { name: 'feature' },
  steps: ['tests', 'develop', 'review', 'merge'].map((id) => ({ id, type: 'agent' })),
  groups: [{ name: 'Tests', steps: ['tests'] }, { name: 'Develop', steps: ['develop'] }, { name: 'Review', steps: ['review'] }, { name: 'Merge', steps: ['merge'] }],
};
const trail = (n, last = 'done') => ['tests', 'develop', 'review', 'merge'].slice(0, n).map((step, i, a) => ({
  step, visit: 1, status: i === a.length - 1 ? last : 'done', agents: [{ agent: `${step}er`, provider: 'claude', model: 'opus', cost: 0.1, durationMs: 60000 }], cost: 0.1, durationMs: 60000, ts: iso(30 - i),
}));
const base = { file: 'feature.yaml', workflow: 'feature', tokens: { total: 1000 }, usd: 0.5 };
const RUNS = [
  { ...base, runId: 'live', status: 'running', title: '#1 Live', startedAt: iso(40), progress: trail(3, 'running'), gates: [] },
  { ...base, runId: 'gate', status: 'running', title: '#2 Gate', startedAt: iso(60), progress: trail(2, 'waiting'), gates: [{ step_id: 'approve', requested_at: iso(25) }] },
  { ...base, runId: 'ok', status: 'success', title: '#3 Ok', startedAt: iso(120), finishedAt: iso(80), durationMs: 40 * 60000, progress: trail(4), pr: { number: 9, url: 'https://x/pr/9', state: 'MERGED' } },
  { ...base, runId: 'parent', status: 'failed', title: 'Deliver #4 and #5', startedAt: iso(200), finishedAt: iso(150), durationMs: 50 * 60000, progress: trail(1) },
  { ...base, runId: 'kid1', status: 'success', title: '#4', startedAt: iso(199), finishedAt: iso(170), durationMs: 29 * 60000, progress: trail(4), parentRun: { run_id: 'parent' } },
  { ...base, runId: 'kid2', status: 'failed', title: '#5', startedAt: iso(199), finishedAt: iso(160), durationMs: 39 * 60000, progress: trail(3, 'failed'), parentRun: { run_id: 'parent' }, testedFailures: [{ step: 'suite', test: 'blocks', file: 'login.test.js' }] },
  { ...base, runId: 'old', status: 'success', title: 'Old', startedAt: iso(26 * 60), finishedAt: iso(26 * 60 - 20), durationMs: 20 * 60000, progress: trail(4) },
  { ...base, runId: 'sim', status: 'success', title: 'Simulated', startedAt: iso(10), finishedAt: iso(5), durationMs: 5 * 60000, progress: trail(4), mock: true },
];
const board = (query = {}) => model.board({ runs: RUNS, now: NOW, tz: TZ, query: { period: '24h', ...query }, workflowOf: () => WF, roadmapOf: (id) => (id === 'live' ? { stage: 2 } : null) });

test('runs board: the runs in progress are one lane per workflow with the Roadmap stations as columns', () => {
  const b = board();
  assert.equal(b.running.length, 1);
  assert.deepEqual(b.running[0].columns.map((c) => c.name), ['Tests', 'Develop', 'Review', 'Merge']);
  const [live, gate] = b.running[0].runs;
  assert.deepEqual(live.stations.map((s) => s.state), ['done', 'done', 'running', 'pending']);
  assert.deepEqual(live.origin, { kind: 'roadmap', stage: 2, name: null });
  assert.equal(gate.chip, 'waiting');
  assert.equal(gate.stations[1].state, 'waiting');
  assert.ok(live.progress > 0 && live.progress < 100);
});

test('runs board: finished runs by day, a parent with its children under it, simulated runs hidden', () => {
  const b = board();
  assert.equal(b.done[0].day, 'today');
  assert.deepEqual(b.done[0].runs.map((r) => r.id), ['ok', 'parent']);
  const parent = b.done[0].runs[1];
  assert.deepEqual(parent.children.map((c) => c.id), ['kid1', 'kid2']);
  assert.deepEqual(parent.result, { kind: 'children', delivered: 1, total: 2 });
  assert.equal(parent.children[1].failure.testCount, 1);
  assert.deepEqual(b.done[0].runs[0].result, { kind: 'pr_merged', pr: 9, url: 'https://x/pr/9' });
  assert.equal(b.hiddenSim, 1);
  assert.ok(!JSON.stringify(b).includes('"Simulated"'));
});

test('runs board: every run by default, the newest days listed in full until 30 runs, the older ones as totals until asked for', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ ...base, runId: `t${i}`, status: 'success', title: `T${i}`, startedAt: iso(10 + i), finishedAt: iso(5 + i), durationMs: 60000, progress: trail(4) }));
  const old = { ...base, runId: 'old', status: 'success', title: 'Old', startedAt: iso(26 * 60), finishedAt: iso(26 * 60 - 20), durationMs: 20 * 60000, progress: trail(4) };
  const all = (query = {}) => model.board({ runs: [...many, old], now: NOW, tz: TZ, query, workflowOf: () => WF });
  const b = all();
  assert.deepEqual(b.done.map((g) => [g.day, g.collapsed]), [['today', false], ['yesterday', true]]);
  assert.equal(b.done[1].totals.runs, 1);
  assert.deepEqual(all({ days: [b.done[1].key] }).done[1].runs.map((r) => r.id), ['old']);
  assert.deepEqual(all({ open: 'old' }).done[1].runs.map((r) => r.id), ['old'], 'a deep link lists the day of its run');
  assert.equal(board().done.some((g) => g.runs.some((r) => r.id === 'old')), false, '24 h leave it out');
  assert.deepEqual(board({ q: 'Old' }).done.flatMap((g) => g.runs.map((r) => r.id)), ['old'], 'a search looks at every period');
});

test('runs board: filters and counts', () => {
  const failed = board({ status: 'failed' });
  assert.equal(failed.running.length, 0);
  assert.deepEqual(failed.done[0].runs.map((r) => r.id), ['parent'], 'a parent stays for its failed child');
  assert.deepEqual(board().counts, { all: 6, running: 1, waiting: 2, success: 2, failed: 2 }, '#821: the failed parent needs you too');
  assert.deepEqual(board({ q: '#3' }).done[0].runs.map((r) => r.id), ['ok']);
  assert.equal(board({ origin: 'roadmap' }).running[0].runs.length, 1);
});

test('runs board: the summary strip and needs you', () => {
  const { summary: s, attention } = board();
  assert.equal(s.running, 1);
  assert.deepEqual(s.waiting, { count: 2, sinceMinutes: 150, step: null, runId: 'parent' }, '#821: the gate and the failure, as in the band');
  assert.equal(s.last24h.success, 2);
  assert.equal(s.last24h.failed, 2);
  assert.equal(s.last24h.rate, 50);
  assert.equal(s.last24h.prevRate, 100);
  assert.equal(s.spent.usd, 3, 'every run started today, children included');
  assert.deepEqual(attention.items.map((a) => `${a.reason}:${a.runId}`), ['review:gate', 'failed:parent']);
});

test('runs board detail: the stations with who worked there, the failure on the station that failed', () => {
  const d = model.detail({ run: RUNS.find((r) => r.runId === 'kid2'), workflow: WF, now: NOW });
  assert.deepEqual(d.timeline.map((x) => [x.name, x.state]), [['Tests', 'done'], ['Develop', 'done'], ['Review', 'failed'], ['Merge', 'pending']]);
  assert.equal(d.timeline[2].agents[0].name, 'reviewer');
  assert.deepEqual(d.timeline[2].failure.tests, ['login.test.js › blocks']);
  assert.equal(d.resumable, true);
  assert.equal(model.detail({ run: null }), null);
});

test('runs board: a live run whose trail waits at a gate counts as waiting without a gate in this process', () => {
  const other = { ...base, runId: 'elsewhere', status: 'running', title: '#6 Elsewhere', startedAt: iso(30), progress: trail(2, 'waiting'), gates: [] };
  const b = model.board({ runs: [other], now: NOW, tz: TZ, workflowOf: () => WF });
  assert.equal(b.summary.waiting.count, 1);
  assert.equal(b.running[0].runs[0].chip, 'waiting');
  assert.deepEqual(b.attention.items.map((a) => a.reason), ['review']);
});

test('runs board: an interrupted run (no finishedAt) worked until its trail ended, never until now', () => {
  const cut = { ...base, runId: 'cut', status: 'interrupted', title: 'Cut', startedAt: iso(20 * 60), durationMs: 20 * 60 * 60000, progress: [{ step: 'tests', status: 'done', agents: [], ts: iso(20 * 60), durationMs: 5 * 60000 }] };
  const b = model.board({ runs: [cut], now: NOW, tz: TZ, query: { period: '7d' }, workflowOf: () => WF });
  assert.equal(b.done[0].runs[0].minutes, 5);
  assert.equal(b.summary.avgMinutes, 5);
});

test('runs board: a paused run is Waiting and in Needs you; a null in the query keeps the default', () => {
  const paused = { ...base, runId: 'p', status: 'paused', title: 'Paused', startedAt: iso(50), finishedAt: iso(40), durationMs: 10 * 60000, progress: trail(2), paused: { step: 'review', at: iso(40) } };
  const b = model.board({ runs: [paused], now: NOW, tz: TZ, query: { status: null, origin: null, workflow: null }, workflowOf: () => WF });
  assert.equal(b.counts.waiting, 1);
  assert.equal(b.done[0].runs[0].chip, 'waiting');
  assert.deepEqual(b.attention.items.map((a) => a.reason), ['paused']);
});

// #789: the paused run a listed run continued (status resumed) is that run's history: no row, no count, not in Needs you
test('#789 runs board: a resumed paused run lists once, as the run that continued it', () => {
  const old = { ...base, runId: 'p', status: 'resumed', title: 'Paused', startedAt: iso(50), finishedAt: iso(40), durationMs: 10 * 60000, progress: trail(2), resumedBy: { runId: 'n', status: 'success' } };
  const next = { ...base, runId: 'n', status: 'success', title: 'Paused', startedAt: iso(30), finishedAt: iso(10), durationMs: 20 * 60000, progress: trail(4), resumedFrom: 'p' };
  const b = model.board({ runs: [old, next], now: NOW, tz: TZ, workflowOf: () => WF });
  assert.deepEqual(b.done.flatMap((d) => d.runs.map((r) => r.id)), ['n']);
  assert.equal(b.counts.all, 1);
  assert.deepEqual(b.attention.items, []);
});

test('runs board: Needs you lists a failure of the last 24 h that started before the period, with the total apart from the cut list', () => {
  const runs = Array.from({ length: 8 }, (_, i) => ({ ...base, runId: `f${i}`, status: 'failed', title: `F${i}`, startedAt: iso(30 * 60), finishedAt: iso(60 + i), durationMs: 60000, progress: trail(1, 'failed') }));
  const b = model.board({ runs, now: NOW, tz: TZ, workflowOf: () => WF });
  assert.equal(b.attention.total, 8);
  assert.equal(b.attention.items.length, 6);
});

// #741: a Documents screen item's write-doc run (inputs.item) is listed only under its own "Documents" option; a
// write-doc run without an item (a docs issue from the Backlog) is listed under "all" like any run, Needs you included
test('#741 runs board: document runs of an item only under their own option; a write-doc run without an item stays in "all"', () => {
  const doc = { file: 'write-doc.yaml', workflow: 'write-doc', tokens: { total: 10 }, usd: 0.1, status: 'running', startedAt: iso(50), progress: trail(2, 'waiting') };
  const docItem = { ...doc, runId: 'doc-item', title: 'Monthly report', inputs: { item: 'monthly-report', document: 'intent' }, gates: [{ step_id: 'interview_answers', requested_at: iso(20) }] };
  const docIssue = { ...doc, runId: 'doc-issue', title: '#9 Docs issue', inputs: {}, gates: [{ step_id: 'approval', requested_at: iso(15) }] };
  const runs = [RUNS[1], docItem, docIssue];
  const at = (query) => model.board({ runs, now: NOW, tz: TZ, query: { period: '24h', ...query }, workflowOf: () => WF, roadmapOf: () => null });
  const listed = (b) => [...b.running.flatMap((l) => l.runs), ...b.done.flatMap((d) => d.runs)].map((r) => r.id).sort();
  const all = at({});
  assert.deepEqual(listed(all), ['doc-issue', 'gate']);
  assert.deepEqual(all.attention.items.map((a) => a.runId).sort(), ['doc-issue', 'gate']);
  assert.equal(all.summary.waiting.count, 2);
  assert.equal(listed(at({ workflow: 'write-doc.yaml' })).includes('doc-item'), true);
  const onlyItem = model.board({ runs: [RUNS[1], docItem], now: NOW, tz: TZ, query: { period: '24h' }, workflowOf: () => WF, roadmapOf: () => null });
  const option = onlyItem.workflows.find((w) => w.id === 'write-doc.yaml');
  assert.deepEqual([option?.document, onlyItem.workflows.find((w) => w.id === 'feature.yaml')?.document], [true, undefined]);
});

// #820: the Run screen's Tokens is SessionCost.runCost's figure (input + output, the cache apart); the board says the same
const CACHED = { input: 113037, output: 21674, cache_read: 58945, cache_write: 17913, reasoning: 12711 };
const cachedRun = (runId, extra = {}) => ({ ...base, runId, status: 'success', title: runId, startedAt: iso(30), finishedAt: iso(10), durationMs: 20 * 60000, progress: trail(4), sessions: [{ tokens: CACHED }], tokens: { ...CACHED, total: 211569 }, ...extra });

test('#820 runs board: a run with cache tokens has the Run screen\'s token total in its row, its detail and Spent today', () => {
  const run = cachedRun('cached');
  const overview = runCost(run.sessions, {}).tokens.total;
  const b = model.board({ runs: [run], now: NOW, tz: TZ, workflowOf: () => WF });
  const shown = { row: b.done[0].runs[0].tokens, detail: model.detail({ run, workflow: WF, now: NOW }).tokens, spentToday: b.summary.spent.tokens };
  assert.deepEqual(shown, { row: overview, detail: overview, spentToday: overview });
});

test('#820 runs board: Spent today leaves the simulated runs\' tokens out, also when they are listed', () => {
  const spent = (runs) => model.board({ runs, now: NOW, tz: TZ, query: { showSim: true }, workflowOf: () => WF }).summary.spent.tokens;
  const real = cachedRun('real');
  assert.equal(spent([real, cachedRun('simulated', { mock: true })]), spent([real]));
});

test('#821 runs board: one paused, one failed and one run at a gate: the tile, the band and the Waiting chip agree', () => {
  const ended = { startedAt: iso(50), finishedAt: iso(40), durationMs: 10 * 60000 };
  const runs = [
    { ...base, runId: 'at-gate', status: 'running', title: 'Gate', startedAt: iso(60), progress: trail(2, 'waiting'), gates: [{ step_id: 'approve', requested_at: iso(25) }] },
    { ...base, ...ended, runId: 'paused', status: 'paused', title: 'Paused', progress: trail(2), paused: { step: 'review', at: iso(40) } },
    { ...base, ...ended, runId: 'failed', status: 'failed', title: 'Failed', progress: trail(3, 'failed') },
  ];
  const at = (query) => model.board({ runs, now: NOW, tz: TZ, query, workflowOf: () => WF });
  const b = at({});
  assert.deepEqual({ tile: b.summary.waiting.count, band: b.attention.total, chip: b.counts.waiting }, { tile: 3, band: 3, chip: 3 });
  const listed = at({ status: 'waiting' });
  const ids = [...listed.running.flatMap((l) => l.runs), ...listed.done.flatMap((d) => d.runs)].map((r) => r.id).sort();
  assert.deepEqual(ids, b.attention.items.map((a) => a.runId).sort(), 'the chip lists the runs of the band');
});

test('#821 runs board: a run waiting for credits needs you and is not running; a resumed, cancelled or older failure does not need you', () => {
  const old = { startedAt: iso(50 * 60), finishedAt: iso(49 * 60), durationMs: 60 * 60000 };
  const ended = { startedAt: iso(50), finishedAt: iso(40), durationMs: 10 * 60000 };
  const runs = [
    { ...base, runId: 'credits', status: 'running', title: 'Credits', startedAt: iso(60), progress: trail(2, 'running'), creditsSince: iso(12) },
    { ...base, ...ended, runId: 'resumed', status: 'failed', title: 'Resumed', progress: trail(3, 'failed'), resumedBy: { runId: 'x', status: 'success' } },
    { ...base, ...ended, runId: 'cancelled', status: 'cancelled', title: 'Cancelled', progress: trail(1) },
    { ...base, ...old, runId: 'old', status: 'failed', title: 'Old', progress: trail(3, 'failed') },
  ];
  const b = model.board({ runs, now: NOW, tz: TZ, workflowOf: () => WF });
  assert.deepEqual(b.summary.waiting, { count: 1, sinceMinutes: 12, step: null, runId: 'credits' });
  assert.deepEqual(b.attention.items.map((a) => [a.reason, a.runId]), [['credits', 'credits']]);
  assert.deepEqual([b.counts.waiting, b.counts.running, b.summary.running], [1, 0, 0]);
  assert.equal(b.running[0].runs[0].waitsCredits, true);
});

test('#821 runs board: a run with two open gates is one run in the tile, the band and the chip', () => {
  const run = { ...RUNS[1], gates: [{ step_id: 'b', requested_at: iso(5) }, { step_id: 'a', requested_at: iso(25) }] };
  const b = model.board({ runs: [run], now: NOW, tz: TZ, workflowOf: () => WF });
  assert.deepEqual([b.summary.waiting.count, b.attention.total, b.counts.waiting], [1, 1, 1]);
  assert.deepEqual([b.attention.items[0].step, b.attention.items[0].sinceMinutes], ['a', 25], 'since the oldest gate');
});

test('runs board: an unknown cost is unknown, not $0.00', () => {
  const codex = { ...base, runId: 'cx', status: 'success', title: 'Codex', startedAt: iso(30), finishedAt: iso(10), durationMs: 20 * 60000, progress: trail(4), usd: 0, costUnknown: true };
  assert.equal(model.board({ runs: [codex], now: NOW, tz: TZ, workflowOf: () => WF }).done[0].runs[0].usdUnknown, true);
});
