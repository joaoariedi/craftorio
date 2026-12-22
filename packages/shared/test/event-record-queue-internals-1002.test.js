// #1002: the recorder's queue at its edges (packages/shared/event-record.js): evidence dropped by a join across
// scopes leaves its place to another record.
const test = require('node:test');
const assert = require('node:assert/strict');
const { connectHub, recordEvent } = require('../event-record');

test('#1002 evidence dropped by a join across projects leaves room for the evidence of another event', (t) => {
  t.after(() => connectHub(null));
  const record = (name, projectId) => recordEvent({ name, module: 'project', scope: { projectId }, evidence: { facts: { name } } });
  // 200 names in five projects: a full queue, whose first 200 records hold all the evidence it keeps
  for (const projectId of ['shop', 'blog', 'docs', 'site', 'api']) {
    for (let i = 0; i < 200; i += 1) record(`project.clone.n${i}`, projectId);
  }
  record('project.clone.other', 'shop'); // joins the others by name, which empties them
  const received = [];
  connectHub((r) => { received.push(r); });
  assert.equal(received.length, 201);
  assert.deepEqual(received.filter((r) => Object.keys(r.evidence.facts).length).map((r) => r.evidence.facts), [{ name: 'project.clone.other' }]);
});
