// #148 internals of the light path: the rule (engine/light-path.js lightPath with the run's vars), the
// complexity the backlog gives a run (backlog.js runInputs from `complexity:n` labels) and the light path
// a resume restores (supervisor.js resumeSpec's `lightPath`, from the log event decideAfterStep records).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { lightPath } = require('../../engine/light-path');
const backlog = require('../../domains/backlog/backlog');
const supervisor = require('../../domains/supervisor/supervisor');

const UI = ['apps/desktop/renderer'];

test('#148 lightPath: complexity 1 without UI files is light; vars.light_path full keeps it full', () => {
  const inputs = { route: 'auto', complexity: 1, ui_folders: UI, task: 'Fix a typo in the README' };
  assert.equal(lightPath(inputs).light, true);
  assert.equal(lightPath(inputs, { light_path: 'full' }).light, false);
  assert.equal(lightPath(inputs, {}, ['apps/desktop/renderer/app.js']).light, false);
  assert.equal(lightPath(inputs, {}, ['README.md']).light, true);
});

test('#148 lightPath: route wins over vars and complexity', () => {
  assert.equal(lightPath({ route: 'light', complexity: 5 }, { light_path: 'full' }).light, true);
  assert.equal(lightPath({ route: 'full', complexity: 1 }).light, false);
  assert.equal(lightPath({ complexity: 0 }).light, false);
});

test('#148 lightPath: a code-first run does not say warm_up is skipped', () => {
  // #576: with no UI folder known, auto takes the full path, so the light one needs them
  assert.match(lightPath({ complexity: 1, ui_folders: UI }).reason, /warm_up/);
  assert.doesNotMatch(lightPath({ complexity: 1, ui_folders: UI, test_order: 'code_first' }).reason, /warm_up/);
});

const WF = { inputs: { task: { type: 'string' }, complexity: { type: 'number', default: 0 } } };

test('#148 runInputs fills complexity from the complexity label; a group takes the largest', () => {
  const one = { title: 'T', body: 'b', number: 1, url: 'https://github.com/o/r/issues/1', labels: [{ name: 'complexity:2' }] };
  assert.equal(backlog.runInputs(one, WF, null).complexity, 2);
  const group = { title: 'G', issues: [
    { title: 'a', body: '', number: 1, url: 'https://github.com/o/r/issues/1', labels: ['complexity:1'] },
    { title: 'b', body: '', number: 2, url: 'https://github.com/o/r/issues/2', labels: ['complexity:3'] },
  ] };
  assert.equal(backlog.runInputs(group, WF, null).complexity, 3);
});

test('#148 runInputs: no label, a saved value or no complexity input leave it alone', () => {
  const bare = { title: 'T', body: '', number: 1, url: 'https://github.com/o/r/issues/1', labels: [] };
  assert.equal(backlog.runInputs(bare, WF, null).complexity, undefined);
  const saved = { ...bare, labels: ['complexity:1'], inputs: { complexity: 4 } };
  assert.equal(backlog.runInputs(saved, WF, null).complexity, 4);
  assert.equal(backlog.runInputs({ ...bare, labels: ['complexity:1'] }, { inputs: { task: {} } }, null).complexity, undefined);
});

test('#148 resumeSpec carries the light path the run gave up (null when it never did)', (t) => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'run-148-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ev = (o) => JSON.stringify({ ts: '2026-12-01T10:00:00Z', ...o });
  const write = (extra) => fs.writeFileSync(path.join(dir, 'events.jsonl'), [
    ev({ type: 'workflow.started', workflow: 'feature', file: 'feature.yaml', inputs: { task: 'x', complexity: 1 } }),
    ev({ type: 'step.finished', step_id: 'develop', visit: 1, output: { files_changed: ['apps/desktop/renderer/a.js'] } }),
    ...extra,
  ].join('\n') + '\n');
  write([]);
  assert.equal(supervisor.resumeSpec(dir, 'develop').lightPath, null);
  write([ev({ type: 'log', level: 'info', message: 'back to the full path after step develop', vars: { light_path: 'full' } })]);
  assert.equal(supervisor.resumeSpec(dir, 'develop').lightPath, 'full');
});
