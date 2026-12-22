// #652 (review 3) a copy that cannot move onto what it published never replays those acts again, and a copy on
// another branch than the documents branch publishes nothing (packages/engine/engine/docs-publish.js `done`,
// offBranch). Two copies of one bare remote, from docs-remote-fixture-652.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { team, request } = require('./docs-remote-fixture-652');

test('#652 a stuck copy: two acts on one line published, the next sync asks nothing and replays nothing', async (t) => {
  const tm = team(t);
  const { ana, bruno } = tm.people;
  // Bruno publishes the other document; Ana's copy has a change not committed to that file, so it cannot move
  const byBruno = await bruno.call('docs:accept', { projectId: 'app', item: tm.OTHER, doc: 'intent', runId: null });
  assert.equal(byBruno.publish?.status, 'pushed');
  ana.write(tm.intentFile, `${ana.read(tm.intentFile)}\nAna's note, not committed.\n`);
  const first = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, '**R1. List.** first.', 'msg-1'));
  const second = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, '**R1. List.** second.', 'msg-2'));
  assert.deepEqual([first.publish?.status, second.publish?.status], ['pushed', 'pushed'], JSON.stringify([first.publish, second.publish]));
  assert.equal(second.publish.stuck, true);
  const head = tm.originHead();
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  assert.equal(synced.conflicts, undefined, JSON.stringify(synced));
  assert.equal(synced.stuck, true);
  assert.deepEqual([tm.originHead(), tm.originShow(tm.specFile).includes('**R1. List.** second.')], [head, true]);
});

test('#652 a copy on another branch publishes nothing and names the branch', async (t) => {
  const tm = team(t);
  const { ana } = tm.people;
  const head = tm.originHead();
  ana.git('switch', '-q', '-c', 'feature');
  const out = await ana.call('docs:apply-request', request(tm, tm.LINES.r1, '**R1. List.** on a branch.', 'msg-1'));
  assert.equal(out.publish?.status, 'not_published', JSON.stringify(out.publish));
  assert.match(String(out.publish.reason), /feature/);
  assert.deepEqual(out.publish.offBranch, { branch: 'feature', base: 'main' });
  assert.equal(out.publish.stuck, undefined, 'not said as a copy behind');
  assert.equal(tm.originHead(), head);
  // the act stays Not published, with the branch named, on the document and on the list
  const read = await ana.call('docs:read', { projectId: 'app', item: tm.ITEM, doc: 'spec', runId: null });
  const listed = (await ana.call('docs:list', { projectId: 'app' })).find((it) => it.item === tm.ITEM).docs.find((d) => d.doc === 'spec');
  assert.match(String(read.unpublished?.reason), /feature/);
  assert.match(String(listed.unpublished?.reason), /feature/);
  const synced = await ana.call('docs:sync', { projectId: 'app' });
  assert.deepEqual([synced.stuck, synced.offBranch], [undefined, { branch: 'feature', base: 'main' }]);
});
