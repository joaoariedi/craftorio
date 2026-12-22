// #785: automatic retrospectives have their own switch (settings `retrospectives.mode`: on, only at night, off,
// independent of Night watch) and caps: at most perDay started in 24 h and perRun for one finished run (on 13/12
// four started at once after one run). Public contract: learnings-inbox.js reserveRetrospective / retrospectiveHistory,
// night-watch.js retrospectivesAllowed, workspace settings.js readSettings / writeSettings, and the skills channels.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { reserveRetrospective, retrospectiveHistory } = require('../../domains/agents/learnings-inbox');
const { retrospectivesAllowed } = require('../../domains/night/night-watch');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { makeService } = require('../service/helpers');

const limits = { nightlyRemainingUsd: 100, monthlyRemainingUsd: 100, estimatedCostUsd: 0.1, estimatedTokens: 10 };
const trigger = (runId, step) => ({ kind: 'repeat', workflow: 'feature.yaml', step, runId, focus: `${step} failed` });

function root(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-caps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('#785 at most perRun retrospectives start for one finished run; the rest are dropped', async (t) => {
  const dir = root(t);
  const started = [];
  const enqueue = (entry) => { started.push(`${entry.inputs.run_id}/${entry.trigger.step}`); };
  const caps = { ...limits, perDay: 5, perRun: 2 };
  for (const step of ['develop', 'review', 'suite', 'acceptance_tests']) await reserveRetrospective(dir, trigger('run-729', step), caps, enqueue);
  assert.deepEqual(started, ['run-729/develop', 'run-729/review']);
  assert.equal(await reserveRetrospective(dir, trigger('run-730', 'suite'), caps, enqueue), true, 'another run has its own share');
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'learnings-inbox.json'), 'utf8'));
  assert.deepEqual((state.deferred || []).filter((entry) => ['suite', 'acceptance_tests'].includes(entry.step) && entry.runId === 'run-729'), [],
    'not kept to start later');
});

test('#785 at most perDay retrospectives start in 24 hours; the next one waits', async (t) => {
  const dir = root(t);
  const started = [];
  const enqueue = (entry) => { started.push(entry.inputs.run_id); };
  const caps = { ...limits, perDay: 2, perRun: 2 };
  for (const [runId, step] of [['a', 'develop'], ['b', 'review'], ['c', 'suite']]) await reserveRetrospective(dir, trigger(runId, step), caps, enqueue);
  assert.deepEqual(started, ['a', 'b']);
  const state = JSON.parse(fs.readFileSync(path.join(dir, 'learnings-inbox.json'), 'utf8'));
  assert.ok(state.deferred.some((entry) => entry.runId === 'c'), 'kept for the next day');
  assert.deepEqual(retrospectiveHistory(dir).map((entry) => entry.runId).sort(), ['a', 'b']);
});

test('#785 the switch: on always, only at night while Night watch watches, off never', () => {
  assert.equal(retrospectivesAllowed(undefined, () => true), false);
  assert.equal(retrospectivesAllowed({ mode: 'on' }, () => false), true);
  assert.equal(retrospectivesAllowed({ mode: 'night' }, () => false), false);
  assert.equal(retrospectivesAllowed({ mode: 'night' }, () => true), true);
  assert.equal(retrospectivesAllowed({ mode: 'off' }, () => true), false);
});

test('#785 the settings default to off, 5 a day and 2 per run, and refuse an unknown mode', (t) => {
  const ws = { settings: path.join(root(t), 'settings.json') };
  assert.deepEqual(readSettings(ws).retrospectives, { mode: 'off', perDay: 5, perRun: 2 });
  writeSettings(ws, { retrospectives: { perRun: 2 } });
  assert.equal(readSettings(ws).retrospectives.mode, 'off');
  writeSettings(ws, { retrospectives: { mode: 'on' } });
  assert.equal(readSettings(ws).retrospectives.mode, 'on');
  writeSettings(ws, { retrospectives: { mode: 'night' } });
  assert.deepEqual(readSettings(ws).retrospectives, { mode: 'night', perDay: 5, perRun: 2 });
  assert.throws(() => writeSettings(ws, { retrospectives: { mode: 'sometimes' } }), /Invalid automatic retrospectives/);
  assert.throws(() => writeSettings(ws, { retrospectives: { perDay: -1 } }), /Invalid automatic retrospectives/);
});

test('#785 Self-improvement lists the retrospectives with their settings, and a run its own', async (t) => {
  const { service, api } = makeService(t);
  const workspace = service.workspace().root;
  await reserveRetrospective(workspace, trigger('run-729', 'suite'), { ...limits, perDay: 5, perRun: 2 }, () => ({ runId: 'retro-1' }));
  const view = await api['skills:selfImprovement']();
  assert.deepEqual(view.settings, { mode: 'off', perDay: 5, perRun: 2 });
  assert.equal(view.retrospectives.length, 1);
  assert.deepEqual({ ...view.retrospectives[0], queuedAt: 0 }, {
    kind: 'repeat', workflow: 'feature.yaml', step: 'suite', runId: 'run-729', retrospectiveRunId: 'retro-1', queuedAt: 0,
    pending: true, proposals: 0, partial: false, focus: '', status: null, costUsd: 0.1, error: null,
  });
  assert.equal((await api['skills:runRetrospectives']({ runId: 'run-729' })).length, 1);
  assert.deepEqual(await api['skills:runRetrospectives']({ runId: 'other' }), []);
});
