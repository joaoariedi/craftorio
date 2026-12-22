// #692 the PR monitor read GitHub's UNKNOWN mergeability (computed lazily after the base moved) as a branch
// protection and offered a bypass merge for a PR that was really in conflict. Now an UNKNOWN reads "GitHub is
// still computing", keeps the card's last known conflict state, never becomes a protection blocker, and the
// bypass waits for a real protection (mergeStateStatus BLOCKED). Seams: run-pr.js fetchPrMonitor (a reader standing
// in for gh) and mergeOptions; run/transitions.js notePrMonitorRead (the card the monitor keeps).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const runPr = require('../../domains/run/run-pr');
const { methods } = require('../../engine/run/transitions');

const URL = 'https://github.com/acme/widgets/pull/66';
const pull = (over) => ({ state: 'OPEN', isDraft: false, statusCheckRollup: [], reviewDecision: '', latestReviews: [], comments: [], reviews: [], headRefOid: 'abc123', ...over });
const reader = (pr) => async (cmd, args) => (args[0] === 'api' ? [] : pr);
const read = (pr) => runPr.fetchPrMonitor({ url: URL }, { reader: reader(pr) });
const ADMIN = { canMerge: true, canBypass: true };

test('#692 GitHub\'s mergeable UNKNOWN reads "still computing": no protection blocker, no bypass, no conflict line of its own', async () => {
  const m = await read(pull({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }));
  assert.match(m.detail, /GitHub is still computing/);
  assert.equal(m.conflicts, undefined, 'the read does not say whether it conflicts');
  assert.ok(!m.result.blockers.includes('a branch protection rule'), JSON.stringify(m.result));
  assert.ok(m.result.blockers.some((b) => /still computing/.test(b)), JSON.stringify(m.result));
  const o = runPr.mergeOptions(m, ADMIN);
  assert.deepEqual({ merge: o.merge, bypass: o.bypass, protection: o.blockers.includes('protection') }, { merge: false, bypass: false, protection: false });
});

test('#692 the monitor keeps the last known conflict while GitHub computes the mergeability', async () => {
  const seen = [];
  const run = { ...methods, ctx: { inputs: {} }, emitEvent: (type, data) => seen.push({ type, ...data }) };
  run.notePrMonitorRead(await read(pull({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })), { step_id: 'pr_monitor', url: URL });
  assert.equal(run.prMonitorCard.conflicts.status, 'base');
  const card = run.notePrMonitorRead(await read(pull({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })), { step_id: 'pr_monitor', url: URL });
  assert.equal(card.conflicts.status, 'base', 'the conflict is still the last known state');
  assert.ok(!card.result.blockers.includes('a branch protection rule'), JSON.stringify(card.result));
});

test('#692 a real protection (mergeStateStatus BLOCKED) still offers the bypass to an admin', async () => {
  const m = await read(pull({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' }));
  assert.deepEqual(m.conflicts, { status: 'none' });
  const o = runPr.mergeOptions(m, ADMIN);
  assert.deepEqual({ bypass: o.bypass, blockers: o.blockers }, { bypass: true, blockers: ['protection'] });
});

test('#692 a merge state GitHub already names (BLOCKED) wins over a mergeable still UNKNOWN', async () => {
  const m = await read(pull({ mergeable: 'UNKNOWN', mergeStateStatus: 'BLOCKED' }));
  assert.doesNotMatch(m.detail, /still computing/);
  assert.match(m.detail, /\(blocked\)/);
  assert.deepEqual(runPr.mergeOptions(m, ADMIN).blockers, ['protection']);
});

test('#692 a mergeable UNKNOWN with no merge state reads "still computing"', async () => {
  const m = await read(pull({ mergeable: 'UNKNOWN' }));
  assert.match(m.detail, /GitHub is still computing/);
  assert.equal(runPr.mergeOptions(m, ADMIN).bypass, false);
});
