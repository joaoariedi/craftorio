// #402 acceptance, written before the code: the run screen shows what the PR watcher saw and why it did not wake
// the agent. The engine's `step.probe` event of a `ci` poll carries the watcher's `reason` (#397's case: "waiting
// for the failed job's log"); the Merge station (or the current step's trail entry it reads) shows that text while
// the step waits, and no stale reason once a later poll has none.
//
// Spec (the interface these tests assume): the run's events → run-progress-model's pure parts (trailOf, then
// pipeline for the stations). Which field holds the text is the implementation's (the reason as it came, or an
// i18n key whose English text it is).
const test = require('node:test');
const assert = require('node:assert/strict');
const en = require('../i18n/en.json');

const TEXT = "waiting for the failed job's log";
const STEPS = [
  { id: 'develop', type: 'agent', agent: 'developer' },
  { id: 'ci', type: 'agent', agent: 'ci_pusher' },
  { id: 'ci_failed', type: 'human_approval' },
  { id: 'pr_monitor', type: 'pr_monitor' },
];
const GROUPS = [
  { name: 'Develop', steps: ['develop'] },
  { name: 'Merge', steps: ['ci', 'ci_failed', 'pr_monitor'] },
];
const T0 = Date.parse('2026-12-07T10:00:00Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();

function events(probes) {
  let seq = 0;
  const ev = (type, data) => ({ type, seq: ++seq, ...data });
  return [
    ev('workflow.started', { ts: at(0) }),
    ev('step.started', { step_id: 'develop', step_type: 'agent', agent: 'developer', ts: at(1) }),
    ev('step.finished', { step_id: 'develop', duration_ms: 1000, ts: at(2) }),
    ev('step.started', { step_id: 'ci', step_type: 'agent', agent: 'ci_pusher', ts: at(3) }),
    ...probes.map((p, i) => ev('step.probe', {
      step_id: 'ci', probe: 'pr_checks', target: 'https://github.com/acme/widgets/pull/42', action: 'poll', iteration: 1, polls: i + 1, ts: at(60 * (i + 1)), ...p,
    })),
  ];
}

function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}
const says = (s) => s.includes(TEXT) || String(en[s] || '').includes(TEXT);

function merge(probes) {
  const RP = require('../run-progress-model');
  const trail = RP.trailOf(events(probes));
  const stations = RP.pipeline({ steps: STEPS, groups: GROUPS, mode: 'auto', progress: trail, status: 'running' });
  return { trail, station: stations.find((st) => st.steps.includes('ci')) };
}

const WATCHED = { state: 'failed', detail: 'checks failed: test', wake: false, reason: "a job failed while 1 job still runs: waiting for the failed job's log" };

test('#646 the Merge station says since when the run waits for the checks, and no more once the step ends', () => {
  const since = at(60);
  const { trail, station } = merge([{ ...WATCHED, since }]);
  assert.deepEqual([station.waitSince, trail.at(-1).waitSince], [since, since]);
  assert.equal('waitSince' in merge([{ ...WATCHED, since }, { state: 'passed', action: 'output' }]).trail.at(-1), false);
});

test('#402 the Merge station shows why the PR watcher did not wake the agent (#397: waiting for the failed job\'s log)', () => {
  const { trail, station } = merge([WATCHED]);
  assert.ok(station, 'the Merge station');
  assert.equal(station.current, 'ci');
  const found = strings(station).some(says) || strings(trail.at(-1)).some(says);
  assert.ok(found, `the Merge station (or its current step's trail entry) says "${TEXT}": ${JSON.stringify({ station, entry: trail.at(-1) })}`);
});

test('#402 guard: a later poll with another reason replaces it (no stale reason)', () => {
  const { trail, station } = merge([WATCHED, { state: 'pending', detail: '2 of 2 checks still running', wake: false, reason: 'the new checks are running' }]);
  assert.ok(!strings(station).some(says) && !strings(trail.at(-1)).some(says), 'the earlier reason is gone');
});
