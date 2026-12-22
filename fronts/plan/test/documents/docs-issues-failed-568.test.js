// #568 DocsRun.issuesFailed(events) (fronts/plan/views/docs/docs-run.js, its Node export): why a write-doc run ended
// without filing the plan's issues, read from the run's events. The engine emits a step.finished with error: true only
// when the supervisor redirects the step; when it gives up at once only workflow.finished failed follows the
// step.started (packages/engine/engine/workflow.js). → null when nothing failed there, else the reason ('' unknown).
const test = require('node:test');
const assert = require('node:assert/strict');

const { issuesFailed } = require('../../views/docs/docs-run.js');

const SIGNED_OUT = 'gh: You are not logged into any GitHub hosts. To log in, run: gh auth login';
const started = (visit = 1) => ({ type: 'step.started', step_id: 'file_issues', visit });
const failedStep = (visit = 1, error = SIGNED_OUT) => ({ type: 'step.finished', step_id: 'file_issues', visit, error: true, output: { error } });
const filed = (visit = 1) => ({ type: 'step.finished', step_id: 'file_issues', visit, output: { filed: [{ number: 11 }] } });
const ended = (status, error = null) => ({ type: 'workflow.finished', status, error });

test('#568 issuesFailed: no events, or no event at all of the filer, is no failure', () => {
  assert.deepEqual([issuesFailed(undefined), issuesFailed([]), issuesFailed([ended('failed', 'review timed out')])], [null, null, null]);
});

test('#568 issuesFailed: the filer\'s error then the run failed gives the step\'s reason', () => {
  assert.equal(issuesFailed([started(), failedStep(), ended('failed', 'stopped')]), SIGNED_OUT);
});

test('#568 issuesFailed: only the run failed while the filer ran gives the run\'s error', () => {
  assert.equal(issuesFailed([started(), ended('failed', SIGNED_OUT)]), SIGNED_OUT);
});

test('#568 issuesFailed: the run failed while the filer ran with no reason anywhere gives an empty reason, not null', () => {
  assert.equal(issuesFailed([started(), ended('failed')]), '');
});

test('#568 issuesFailed: the filer redirected after an error, a later visit filing the issues and the run ending well, is no failure', () => {
  assert.equal(issuesFailed([started(1), failedStep(1), started(2), filed(2), ended('success')]), null);
});

test('#568 issuesFailed: the filer still running (no end yet) is no failure', () => {
  assert.equal(issuesFailed([started(), failedStep()]), null);
});

test('#568 issuesFailed: the issues filed and the run failing later (another step) is no failure of the issues', () => {
  assert.equal(issuesFailed([started(), filed(), { type: 'step.started', step_id: 'place', visit: 1 }, ended('failed', 'roadmap busy')]), null);
});
