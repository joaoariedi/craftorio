// #689 the Oracle's review of a finished run said "the issue has no task list" for every run of a project whose
// backlog was never synced: reviewFacts read issues only through the synced backlog's target, which throws
// "Sync the backlog first", and fell back to the run's issue ref (no body). It now reads the issue from the
// project's own repository, and an issue that cannot be read at all is said so ("could not read #n: <reason>").
// Seams: the `reviewFacts` the service hands to createOracle (as oracle-review-facts-560.test.js captures it),
// backlog.fetchIssue standing in for gh, oracle-review-turn.js reviewRun (the review's message).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const I18n = require('@craftorio/shared/i18n');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const backlog = require('../../domains/backlog/backlog');
const oracle = require('../../domains/oracle/oracle');
const { reviewRun } = require('../../domains/oracle/oracle-review-turn');

const RUN = '20261211-223428-unsync689';
const BODY = '## What happens\nThe count is missing.\n\n## Tasks\n- [ ] Show the month\'s count\n- [ ] Use the singular for one\n- [x] Add a test\n';

function reviewFactsOf(t, fetchIssue) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-unsynced-689-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = setupWorkspace(dir, { persist: false });
  fs.mkdirSync(ws.projects, { recursive: true });
  fs.writeFileSync(path.join(ws.projects, 'demo.json'), JSON.stringify({ name: 'demo', repo: 'https://github.com/acme/demo.git', folder: path.join(dir, 'demo') }));
  const ctx = { ws, events: new EventEmitter(), liveRun: () => null, runIsLive: () => false, runAlive: () => false, runFolder: () => { throw new Error('no events'); } };
  const saved = { create: oracle.createOracle, fetchIssue: backlog.fetchIssue };
  let deps = null;
  oracle.createOracle = (opts) => { deps = opts; return {}; };
  backlog.fetchIssue = fetchIssue;
  t.after(() => { oracle.createOracle = saved.create; backlog.fetchIssue = saved.fetchIssue; });
  require('../../service/areas/oracle')(ctx).oracleService();
  assert.ok(!fs.existsSync(path.join(ws.backlog, 'demo.json')), 'the project has no synced backlog');
  return deps.reviewFacts;
}

const summary = { run_id: RUN, workflow: 'feature', status: 'success', project_id: 'demo', issues: [{ number: 58, url: 'https://github.com/acme/demo/issues/58', title: 'Month count' }] };

// the review's message, its facts from reviewFacts (no model: a simulated review counts the tasks)
async function review(reviewFacts) {
  const posted = [];
  await reviewRun({ runId: RUN, summary }, { mock: true, reviewFacts, post: (m) => { posted.push(m); return m; }, turn: async () => ({ text: '' }), propose: async () => {} });
  return posted[0];
}

test('#689 a project without a synced backlog reads its issue from the project\'s repository: its tasks are reviewed', async (t) => {
  const asked = [];
  const reviewFacts = reviewFactsOf(t, async (o) => { asked.push(o); return { number: 58, title: 'Month count', state: 'OPEN', body: BODY }; });
  const facts = await reviewFacts(RUN, summary);
  assert.deepEqual(asked.map((o) => [o.platform, o.repo, o.number]), [['github', 'https://github.com/acme/demo.git', 58]]);
  assert.equal(facts.issues[0].body, BODY);
  const m = await review(reviewFacts);
  assert.equal(m.text, I18n.t('oracle_review.simulated', { run: RUN, issue: '#58 Month count', total: 3 }));
});

test('#689 an issue that cannot be read says so, never "no task list"', async (t) => {
  const reviewFacts = reviewFactsOf(t, async () => { throw new Error('gh: HTTP 404'); });
  const facts = await reviewFacts(RUN, summary);
  assert.match(facts.issues[0].error, /HTTP 404/);
  const m = await review(reviewFacts);
  assert.match(m.text, /could not read #58: gh: HTTP 404/);
  assert.notEqual(m.text, I18n.t('oracle_review.no_tasks', { run: RUN, issue: '#58 Month count' }));
});
