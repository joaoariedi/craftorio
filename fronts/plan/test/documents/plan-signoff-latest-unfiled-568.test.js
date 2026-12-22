// #568 latestPlaced({ any: true }): the item's latest sign-off record, filed or not, so a plan opened from its card
// after its run failed filing the issues still names that run (docs:plan-signoff without a run id).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { latestPlaced } = require('@craftorio/engine/fronts/plan/domains/plan-signoff');

function runsWith(t, records) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'signoff-unfiled-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  for (const [name, record] of Object.entries(records)) {
    fs.mkdirSync(path.join(runsDir, name));
    fs.writeFileSync(path.join(runsDir, name, 'plan-signoff.json'), JSON.stringify(record));
  }
  return { runsDir, runDir: (name) => path.join(runsDir, name) };
}

const FILED = { projectId: 'p', item: 'x', result: { created: [{ number: 1 }] } };
const UNFILED = { projectId: 'p', item: 'x', choices: {} };

test('#568 latestPlaced skips a record never filed by default, finds it with any: true', (t) => {
  const dirs = runsWith(t, { '20261210-100000-aaaa': UNFILED });
  assert.equal(latestPlaced({ ...dirs, projectId: 'p', items: ['x'] }).size, 0);
  assert.equal(latestPlaced({ ...dirs, projectId: 'p', items: ['x'], any: true }).get('x')?.runId, '20261210-100000-aaaa');
});

test('#568 latestPlaced with any: true takes the newest record, filed or not', (t) => {
  const dirs = runsWith(t, { '20261210-100000-aaaa': FILED, '20261211-100000-bbbb': UNFILED });
  assert.equal(latestPlaced({ ...dirs, projectId: 'p', items: ['x'], any: true }).get('x')?.runId, '20261211-100000-bbbb');
  assert.equal(latestPlaced({ ...dirs, projectId: 'p', items: ['x'] }).get('x')?.runId, '20261210-100000-aaaa');
});
