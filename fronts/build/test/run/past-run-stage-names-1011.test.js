// #1011 characterization, written before the groups of perf and refactor are renamed: a run recorded with the
// groups Pin, Measure / Refactor, Gates, Review and Merge shows those names, on every screen that draws them:
// the run folder read back, the runs list's strip, the Run screen's stations, the Roadmap card and the Runs board.
// The recorded groups are literals here (what an old run folder holds); the installed workflow is the real bundled file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const RunProgress = require('@craftorio/shared/run-progress-model');
const { loadWorkflow } = require('@craftorio/engine/engine/workflow');
const { readRun } = require('@craftorio/engine/domains/run/runs');
const board = require('@craftorio/engine/fronts/build/domains/runs-board-model');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const H = require('../roadmap-status-helpers');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const CHECKS = ['dependency_check', 'dependency_found', 'dependency_gate', 'suite', 'e2e', 'build', 'check_failed', 'check_environment', 'tests_failed', 'build_failed'];
const PAST = {
  perf: {
    names: ['Pin', 'Measure', 'Gates', 'Review', 'Merge'],
    trail: ['pin_behaviour', 'optimize', 'suite', 'review', 'push_main'],
    groups: [
      { name: 'Pin', steps: ['pin_behaviour', 'green_check', 'pin_failed'] },
      { name: 'Measure', steps: ['baseline', 'optimize', 'rule_check', 'measure', 'perf_blocked'] },
      { name: 'Gates', steps: CHECKS },
      { name: 'Review', steps: ['review', 'review_blocked'] },
      { name: 'Merge', steps: ['resolve_merge', 'merge_blocked', 'push_main', 'ci', 'ci_failed', 'pr_open', 'stack_follow', 'pr_monitor'] },
    ],
  },
  refactor: {
    names: ['Pin', 'Refactor', 'Gates', 'Review', 'Merge'],
    trail: ['pin_behaviour', 'refactor', 'suite', 'review', 'push_main'],
    groups: [
      { name: 'Pin', steps: ['pin_behaviour', 'green_check', 'pin_failed'] },
      { name: 'Refactor', steps: ['refactor', 'rule_check', 'migrate_tests'] },
      { name: 'Gates', steps: CHECKS },
      { name: 'Review', steps: ['task_check', 'task_check_incomplete', 'review', 'review_blocked', 'migration_notes', 'breaking_gate'] },
      { name: 'Merge', steps: ['clean_history', 'resolve_merge', 'merge_blocked', 'push_main', 'ci', 'ci_failed', 'whole_suite', 'pr_open', 'stack_follow', 'pr_monitor'] },
    ],
  },
};
const START = '2026-12-01T10:00:00.000Z';
const END = '2026-12-01T11:00:00.000Z';
const progressOf = (name) => PAST[name].trail.map((step) => ({ step, type: 'agent', visit: 1, status: 'done', ts: START, cost: 0.1, durationMs: 60000, agents: [{ agent: 'developer', provider: 'claude', model: 'opus', cost: 0.1, durationMs: 60000 }] }));

// the installed workflow as api.listWorkflows gives it
function installed(name) {
  const wf = loadWorkflow(path.join(ROOT, 'workflows', `${name}.yaml`));
  return {
    file: `${name}.yaml`, origin: 'default', name, inputs: wf.inputs || {}, outputs: wf.outputs || {}, groups: wf.groups,
    agents: Object.fromEntries(Object.entries(wf.agents || {}).map(([k, a]) => [k, { provider: a.provider, model: a.model }])),
    steps: wf.steps.map((s) => ({ ...s, type: s.type || 'agent', agent: s.agents ? s.agents.join(' · ') : s.agent || null })),
  };
}

test.afterEach(() => I18n.setLanguage('en'));

for (const name of Object.keys(PAST)) {
  const past = PAST[name];
  const file = `${name}.yaml`;

  for (const finished of [true, false]) {
    test(`#1011 ${name}: a past run ${finished ? 'with' : 'without'} a summary reads back the groups it recorded`, (t) => {
      const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'past-run-1011-'));
      t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
      const dir = path.join(runsDir, 'old-run');
      fs.mkdirSync(dir);
      const started = { type: 'workflow.started', ts: START, run_id: 'old-run', workflow: name, file, inputs: {}, groups: past.groups };
      fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(started)}\n`);
      if (finished) fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ run_id: 'old-run', workflow: name, status: 'success', started_at: START, finished_at: END, duration_ms: 3600000, inputs: {}, sessions: [], progress: [], groups: past.groups }));
      assert.deepEqual(readRun(runsDir, 'old-run').groups, past.groups);
    });
  }

  test(`#1011 ${name}: the runs list's strip of a past run shows its recorded names`, async () => {
    const app = loadApp();
    await app.boot();
    app.sandbox.__row = { runId: 'old-run', status: 'success', workflow: name, file, progress: progressOf(name), groups: past.groups };
    const html = app.run('runProgressStrip(__row)');
    assert.deepEqual([...html.matchAll(/<div class="rp-name">([^<]*)/g)].map((m) => m[1].trim()), past.names);
  });

  test(`#1011 ${name}: the Run screen's stations of a past run show its recorded names`, async () => {
    const app = loadApp();
    await app.boot();
    app.sandbox.__wf = installed(name);
    app.sandbox.__groups = past.groups;
    app.sandbox.__progress = progressOf(name);
    app.sandbox.__run = { id: 'old-run', status: 'success', workflow: name, file, inputs: {} };
    const names = JSON.parse(app.run(`(() => {
      state.workflows = [__wf];
      const v = newRunView(); v.past = true; v.run = __run; v.groups = __groups; v.trail = { steps: __progress };
      return JSON.stringify(runStations(v).map((st) => st.name));
    })()`));
    assert.deepEqual(names, past.names);
  });

  test(`#1011 ${name}: the Roadmap card of a past run names its stations as recorded`, async () => {
    const { R } = H.loadRoadmap({ listWorkflows: async () => [installed(name)], runTitle: (r) => r.workflow });
    R.html(H.roadmapOf([]), () => {});
    await H.settle();
    await H.settle();
    const run = H.run({ status: 'success', workflow: file, startedAt: START, finishedAt: END, progress: progressOf(name), groups: past.groups });
    const item = { id: 'a', status: 'done', workflow: file, workflowName: name, inputs: {}, mock: false, issues: [H.ref(101, 'Login page')], origin: START, runId: 'old-run', runs: ['old-run'], error: null, run };
    const html = R.html({ roadmap: { state: 'done', stages: [{ id: 'st1', name: '', note: '', items: [item] }] }, issues: [] }, () => {}, { showAll: true, since: 'total' });
    const labels = H.findAll(H.itemEl(html, 'a').outer, (e) => e.attrs['data-testid'] === 'roadmap-station')
      .map((st) => H.findEl(st.inner, (e) => 'aria-label' in e.attrs)?.attrs['aria-label'] || '');
    assert.equal(labels.length, 5);
    assert.deepEqual(past.names.filter((n, i) => !labels[i].includes(n)), [], `the glyphs read ${JSON.stringify(labels)}`);
  });

  test(`#1011 ${name}: the Runs board's detail of a past run shows its recorded names`, () => {
    const run = { runId: 'old-run', status: 'success', workflow: name, file, startedAt: START, finishedAt: END, durationMs: 3600000, inputs: {}, progress: progressOf(name), groups: past.groups };
    const d = board.detail({ run, workflow: installed(name), now: Date.parse(END) });
    assert.deepEqual(d.timeline.map((st) => st.name), past.names);
    assert.deepEqual(d.groups.map((g) => g.name), past.names);
  });
}

test('#1011 the old names of a past run stay translated in pt-BR', () => {
  I18n.setLanguage('pt-BR');
  assert.deepEqual(['Pin', 'Measure', 'Refactor', 'Gates'].map((n) => RunProgress.groupName(n, I18n.t)), ['Fixar comportamento', 'Medição', 'Refatorar', 'Verificações']);
});
