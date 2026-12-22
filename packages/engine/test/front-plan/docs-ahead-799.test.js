// #799 With "Commit and push automatically" off on a separate documents repository that has a remote, the acts
// commit on this computer only: docs:location says how many (`ahead`, the commits touching the documents folder
// that origin/<base> lacks, no fetch), so the Documents screen can say the push is missing. Absent for local-only
// documents and for the product's own repository. On real git: docs-remote-fixture-652.js (a bare remote, Ana's copy).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { team, request } = require('./docs-remote-fixture-652');

// Ana turned publishing off on her computer (the record's docs.push false)
function pushOff(p, docs) {
  const file = path.join(p.projectsDir, 'app.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...record, docs }, null, 2));
  p.reopen();
}

test('#799 two acts with publishing off: docs:location says 2 not pushed; after a manual push, 0', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  pushOff(ana, { mode: 'repo', project: 'docs', folder: tm.FOLDER, push: false });
  const before = tm.originHead();
  const first = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, '**R1. List.** Ana: the last runs.', 'msg-1'));
  await ana.call('docs:apply-request', request(tm, tm.LINES.r2, '**R2. Filter.** Ana: by status.', 'msg-2'));
  const loc = await ana.call('docs:location', { projectId: 'app' });
  assert.deepEqual([first.publish?.status, loc.push, loc.pushSource, loc.ahead, tm.originHead()], ['off', false, 'person', 2, before]);
  ana.git('push', '-q', 'origin', 'main');
  assert.equal((await ana.call('docs:location', { projectId: 'app' })).ahead, 0);
});

test('#799 no `ahead` while publishing is on (the default for a separate repository with a remote)', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  pushOff(ana, { mode: 'repo', project: 'docs', folder: tm.FOLDER });
  const loc = await ana.call('docs:location', { projectId: 'app' });
  assert.deepEqual([loc.push, loc.pushSource, 'ahead' in loc], [true, 'default', false]);
});

test('#799 the product\'s own repository and local-only documents: no `ahead`', async (t) => {
  const own = team(t, { own: true });
  pushOff(own.people.ana, { mode: 'project', folder: own.FOLDER, push: false });
  const local = team(t);
  pushOff(local.people.ana, { mode: 'local' });
  const a = await own.people.ana.call('docs:location', { projectId: 'app' });
  const b = await local.people.ana.call('docs:location', { projectId: 'app' });
  assert.deepEqual([a.push, 'ahead' in a, b.mode, b.push, 'ahead' in b], [false, false, 'local', false, false]);
});
