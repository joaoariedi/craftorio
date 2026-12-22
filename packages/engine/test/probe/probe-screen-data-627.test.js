// #627 (acceptance tests, written before the code): what the Probe screen reads and what a probe's end changes.
// - probe:report { projectId } → { report | null, limits, facts, decisions }; probe:undo { projectId, key } → the same;
// - the report keeps each step's number of tries (domains/probe/report.js buildReport);
// - when a real probe ends (ctx.afterProbeRun(run, ev), the area hook service/areas/runs.js calls), the test and checks
//   commands that worked replace the saved ones that differ, once per report, with undo.
// Seam: the service on a scratch workspace (../service/helpers.js makeService). A real run never starts in a test
// (simulation only), so the probe's end is driven through the hook, with the report and the run's record on disk as a
// probe leaves them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeService } = require('../service/helpers');
const { buildReport } = require('../../domains/probe/report');
const { saveReport } = require('../../domains/probe/report-store');

const pause = (ms = 15) => new Promise((r) => setTimeout(r, ms));

// the service and the ctx its areas share, taken from the argument one area's factory is given
function serviceWithCtx(t) {
  const file = require.resolve('../../fronts/analyser/areas/diff');
  const original = require(file);
  let ctx = null;
  require.cache[file].exports = (given) => { ctx = given; return original(given); };
  try {
    return { ...makeService(t), ctx };
  } finally {
    require.cache[file].exports = original;
  }
}

async function shop(t, runDefaults = { test_command: 'npm test', check_command: 'npm run lint', base_branch: 'main', mode: 'local' }) {
  const { service, api, ctx } = serviceWithCtx(t);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-627-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const { id } = await api['projects:create']({ name: 'Web Shop', folder });
  const root = service.workspace().root;
  const saved = async () => (await api['projects:list']()).find((p) => p.id === id).runDefaults;
  const save = (patch) => api['projects:update']({ id, patch });
  await save({ runDefaults });
  const read = () => {
    assert.equal(typeof api['probe:report'], 'function', 'the service has the channel probe:report');
    return api['probe:report']({ projectId: id });
  };
  const fact = async (key) => (await read()).facts.find((f) => f.key === key);
  let n = 0;

  // a probe from its start to its end: the report and the run's record as it leaves them, then the hook
  async function probe(commands, { simulated = false, during = null } = {}) {
    await pause();
    const runId = `probe-${(n += 1)}`;
    const startedAt = Date.now();
    const now = await saved();
    const inputs = { repo_path: folder, open_pr: false, test_command: now.test_command || '', check_command: now.check_command || '' };
    const runDir = path.join(root, 'runs', runId);
    fs.mkdirSync(runDir, { recursive: true });
    const event = (type, more) => ({ run_id: runId, ts: new Date().toISOString(), type, ...more });
    const started = event('workflow.started', { workflow: 'probe', mock: simulated, project_id: id, inputs });
    fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${JSON.stringify(started)}\n`);
    await pause();
    if (during) await during();
    await pause();
    saveReport(root, id, {
      ...buildReport({ steps: Object.entries(commands).map(([step, command]) => ({ id: step, status: 'pass', duration_ms: 1000, tries: [{ command, status: 'pass' }] })) }),
      run_id: runId, project_id: id, started_at: new Date(startedAt).toISOString(), finished_at: new Date().toISOString(),
      duration_ms: 660000, cost_usd: 0.42, ...(simulated ? { simulated: true } : {}), comparison: { first: true, newly_failing: [], fixed: [] },
    });
    const run = { runId, projectId: id, mock: simulated, file: path.join(root, 'workflows', 'probe.yaml'), runDir, inputs, startedAt, wf: { metadata: { name: 'probe' } }, ctx: { inputs } };
    const end = async () => {
      assert.equal(typeof ctx.afterProbeRun, 'function', 'the probe area has the hook ctx.afterProbeRun');
      await ctx.afterProbeRun(run, event('workflow.finished', { status: 'success' }));
    };
    await end();
    return { end };
  }
  const undo = (key) => api['probe:undo']({ projectId: id, key });
  return { api, fact, id, probe, read, root, save, saved, undo };
}

// ---- the channel -----------------------------------------------------------------------------------------------------

test('#627 probe:report: none before the first probe, then the last one with its time and cost', async (t) => {
  const { id, read, root } = await shop(t);
  const before = await read();
  assert.deepEqual([before.report, before.limits.known], [null, false]);
  for (const [day, ms] of [['15', 1000], ['16', 660000]]) saveReport(root, id, { run_id: `r-${day}`, steps: [], finished_at: `2026-12-${day}T10:00:00.000Z`, duration_ms: ms, cost_usd: 0.42 });
  const { report, limits } = await read();
  assert.equal(report.run_id, 'r-16');
  assert.deepEqual([limits.known, limits.duration_ms, limits.cost_usd], [true, 660000, 0.42]);
});

test('#627 probe:report: an unreadable report file falls back to the one before', async (t) => {
  const { id, read, root } = await shop(t);
  const file = saveReport(root, id, { run_id: 'whole', steps: [], finished_at: '2026-12-15T10:00:00.000Z', duration_ms: 1 });
  fs.writeFileSync(path.join(path.dirname(file), '2026-12-16T10_00_00.000Z.json'), '{ "run_id": "cut sho');
  assert.equal((await read()).report.run_id, 'whole');
});

test('#627 probe:report and probe:undo refuse an unknown project', async (t) => {
  const { api, read } = await shop(t);
  await read();
  await assert.rejects(async () => api['probe:report']({ projectId: 'nobody' }));
  await assert.rejects(async () => api['probe:undo']({ projectId: 'nobody', key: 'test_command' }));
});

test('#627 what the screen keeps about a probe is never read as a report', async (t) => {
  const { probe, read, undo } = await shop(t);
  await probe({ suite: 'make test' });
  await undo('test_command');
  assert.equal((await read()).report.run_id, 'probe-1');
});

// ---- the tries -------------------------------------------------------------------------------------------------------

test('#627 each row of the report keeps how many tries it took', () => {
  const { steps } = buildReport({ steps: [
    { id: 'install', status: 'pass', tries: [{ command: 'npm ci', status: 'pass' }] },
    { id: 'build', status: 'pass', tries: [{ command: 'npm run build', status: 'fail' }, { command: 'make', status: 'pass' }] },
    { id: 'suite', status: 'could_not_run', tries: [{ command: 'a', status: 'fail' }, { command: 'b', status: 'fail' }, { command: 'c', status: 'fail' }] },
  ] });
  assert.deepEqual(steps.map((s) => [s.id, s.tries]), [['install', 1], ['build', 2], ['suite', 3]]);
});

// ---- the adjustment --------------------------------------------------------------------------------------------------

test('#627 a command that worked replaces the saved one that differs, keeping every other run default', async (t) => {
  const { fact, probe, saved } = await shop(t);
  await probe({ suite: 'make test', checks: 'npm run lint' });
  const { test_command, check_command, base_branch, mode } = await saved();
  assert.deepEqual([test_command, check_command, base_branch, mode], ['make test', 'npm run lint', 'main', 'local']);
  const adjusted = await fact('test_command');
  assert.deepEqual([adjusted.value, adjusted.status, adjusted.said, adjusted.seen, adjusted.undo], ['make test', 'checked', 'npm test', 'make test', true]);
  const same = await fact('check_command');
  assert.deepEqual([same.value, same.status, !!same.undo], ['npm run lint', 'checked', false], 'confirmed, nothing to undo');
});

test('#627 a report adjusts once: what the person sets afterwards stays', async (t) => {
  const { probe, save, saved } = await shop(t);
  const { end } = await probe({ suite: 'make test' });
  assert.equal((await saved()).test_command, 'make test');
  await save({ runDefaults: { ...(await saved()), test_command: 'npm test' } });
  await end();
  assert.equal((await saved()).test_command, 'npm test');
});

test('#627 Undo restores the saved command, and the next probe that sees the same does not adjust it again', async (t) => {
  const { fact, probe, saved, undo } = await shop(t);
  await probe({ suite: 'make test' });
  const after = await undo('test_command');
  assert.deepEqual(after.facts.filter((f) => f.key === 'test_command').map((f) => [f.value, !!f.undo]), [['npm test', false]], 'probe:undo answers the new state');
  const { test_command, base_branch, mode } = await saved();
  assert.deepEqual([test_command, base_branch, mode], ['npm test', 'main', 'local']);
  await probe({ suite: 'make test' });
  assert.equal((await saved()).test_command, 'npm test');
  assert.notEqual((await fact('test_command')).status, 'checked');
});

test('#627 after an undo, a probe that sees another command adjusts it', async (t) => {
  const { probe, saved, undo } = await shop(t);
  await probe({ suite: 'make test' });
  await undo('test_command');
  await probe({ suite: 'pnpm test' });
  assert.equal((await saved()).test_command, 'pnpm test');
});

test('#627 an empty command and checks turned off are never adjusted', async (t) => {
  const { probe, read, saved } = await shop(t, { check_command: 'off', base_branch: 'main' });
  await probe({ suite: 'make test', checks: 'npm run lint' });
  const now = await saved();
  assert.deepEqual([now.test_command || '', now.check_command], ['', 'off']);
  assert.equal((await read()).facts.some((f) => f.undo), false);
});

test('#627 a simulated probe adjusts nothing and checks nothing', async (t) => {
  const { probe, read, saved } = await shop(t);
  await probe({ suite: 'make test', checks: 'npm run lint' }, { simulated: true });
  assert.equal((await saved()).test_command, 'npm test');
  const { facts, report } = await read();
  assert.equal(report.simulated, true);
  assert.equal(facts.some((f) => f.status === 'checked' || f.undo), false);
});

test('#627 a command the person changed after the probe started is left as it is', async (t) => {
  const { probe, save, saved } = await shop(t);
  await probe({ suite: 'make test', checks: 'make lint' }, { during: async () => save({ runDefaults: { ...(await saved()), test_command: 'npm run test:mine' } }) });
  const { test_command, check_command } = await saved();
  assert.deepEqual([test_command, check_command], ['npm run test:mine', 'make lint'], 'only the changed one is left');
});

test('#627 changing a setting later removes its "checked" mark and its Undo; another setting keeps its own', async (t) => {
  const { fact, probe, save, saved } = await shop(t);
  await probe({ suite: 'make test', checks: 'make lint' });
  await save({ runDefaults: { ...(await saved()), test_command: 'npm run test:mine' } });
  const [changed, kept] = [await fact('test_command'), await fact('check_command')];
  assert.deepEqual([changed.value, changed.status, !!changed.undo], ['npm run test:mine', 'unchecked', false]);
  assert.deepEqual([kept.value, kept.status, kept.undo], ['make lint', 'checked', true]);
});

// ---- the decisions ---------------------------------------------------------------------------------------------------

test('#627 the decisions are shown as saved, not checked or not visible to the probe, never with a seen value', async (t) => {
  const { probe, read, save, saved } = await shop(t);
  await probe({ suite: 'npm test' });
  const { decisions } = await read();
  assert.deepEqual(decisions.map((d) => [d.key, d.status]).sort(), [['ai_merge', 'cannot_see'], ['how_changes_land', 'unchecked'], ['when_release', 'cannot_see']]);
  assert.equal(decisions.some((d) => 'seen' in d), false);
  const valueOf = async (key) => JSON.stringify((await read()).decisions.find((d) => d.key === key).value);
  const before = [await valueOf('how_changes_land'), await valueOf('ai_merge')];
  await save({ runDefaults: { ...(await saved()), mode: 'remote' }, autoMerge: { enabled: true, method: 'squash' } });
  assert.notEqual(await valueOf('how_changes_land'), before[0], 'how changes land follows the saved mode');
  assert.notEqual(await valueOf('ai_merge'), before[1], 'whether the AI merges follows the saved auto-merge');
});
