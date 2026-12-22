// #621 every pull request of a run is a draft until its whole pipeline passed (Remote and Fork modes, GitHub and
// GitLab). Acceptance tests, written before the code, on three seams:
// - the engine's decision on the run's draft PR at each read (a new module, packages/engine/engine/run/pr-draft.js),
//   fed with the adapters' own list entry (github/gitlab parsePulls) so both platforms go through their real rules;
// - the run's PR card words (run-pr.js ghPrDisplay / glMrDisplay): a draft being tested says "draft, testing";
// - the prompts of the steps that open a PR/MR (fragments/pr-pipeline.yaml ci, pr_open, bring_pr) open it as a draft.
//
// The interface these tests assume (new, the developer implements it as named):
//   require('packages/engine/engine/run/pr-draft') → { decideDraftPr, DRAFT_CHECKS_GRACE_MS }
//   decideDraftPr(pull, { ciOnPrs = true, waitedMs = 0, givenUp = false } = {}) → { action, reason?, note? }
//     pull: the adapter's parsePulls entry ({ draft, state, ci: { status: none | running | manual | failed | passed } })
//     action:
//       'none'              not a draft (opened ready where drafts do not exist): nothing to mark
//       'ready'             every check passed, or the project has no CI on pull requests (ciOnPrs false: `note` says it
//                           was tested on this computer)
//       'wait'              checks running, or none started yet within DRAFT_CHECKS_GRACE_MS
//       'back_to_developer' a red check: the developer fixes it, the PR stays a draft
//       'stay_draft'        the run gave up: the PR stays a draft, `reason` says why
//       'ci_skips_drafts'   no check ever started on the draft after DRAFT_CHECKS_GRACE_MS: `reason` names the draft and
//                           what to do (the wait is bounded, never endless)
//     DRAFT_CHECKS_GRACE_MS: a finite number of ms, at most one hour.
require('../../domains/run').useRunComposition(); // #499: WorkflowRun needs the run's composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const github = require('@craftorio/shared/platforms/github');
const gitlab = require('@craftorio/shared/platforms/gitlab');
const runPr = require('../../domains/run/run-pr');
const { WorkflowRun, render } = require('../../engine/workflow');

const load = () => require('../../engine/run/pr-draft');
const decide = (pull, opts) => load().decideDraftPr(pull, opts);
const HOUR = 60 * 60 * 1000;

// ---- the adapters' list entries (GitHub and GitLab) ----------------------------------------------------
const check = (name, status, conclusion = null) => ({ __typename: 'CheckRun', name, status, conclusion });
const ghRaw = (over) => ({ number: 42, url: 'https://github.com/acme/app/pull/42', state: 'OPEN', isDraft: true, mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', statusCheckRollup: [], ...over });
const glRaw = (over) => ({ iid: 7, web_url: 'https://gitlab.com/acme/app/-/merge_requests/7', state: 'opened', draft: true, detailed_merge_status: 'draft_status', head_pipeline: null, ...over });
const gh = (over) => github.parsePulls([ghRaw(over)])[0];
const gl = (over) => gitlab.parsePulls([glRaw(over)])[0];

const PLATFORMS = {
  GitHub: {
    running: () => gh({ statusCheckRollup: [check('test', 'IN_PROGRESS'), check('lint', 'COMPLETED', 'SUCCESS')] }),
    failed: () => gh({ statusCheckRollup: [check('test', 'COMPLETED', 'FAILURE'), check('lint', 'COMPLETED', 'SUCCESS')] }),
    passed: () => gh({ statusCheckRollup: [check('test', 'COMPLETED', 'SUCCESS'), check('lint', 'COMPLETED', 'SUCCESS')] }),
    none: () => gh({ statusCheckRollup: [] }),
    opened: () => gh({ isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [check('test', 'IN_PROGRESS')] }),
  },
  GitLab: {
    running: () => gl({ head_pipeline: { status: 'running' } }),
    failed: () => gl({ head_pipeline: { status: 'failed' } }),
    passed: () => gl({ head_pipeline: { status: 'success' } }),
    none: () => gl({ head_pipeline: null }),
    opened: () => gl({ draft: false, detailed_merge_status: 'ci_still_running', head_pipeline: { status: 'running' } }),
  },
};

for (const [name, p] of Object.entries(PLATFORMS)) {
  test(`#621 ${name}: green at once → the draft becomes ready`, () => {
    assert.equal(decide(p.passed()).action, 'ready');
  });

  test(`#621 ${name}: checks still running → wait, the PR stays a draft`, () => {
    assert.equal(decide(p.running()).action, 'wait');
  });

  test(`#621 ${name}: red then green → back to the developer as a draft, then ready on the green head`, () => {
    const seq = [p.running(), p.failed(), p.running(), p.passed()].map((pull) => decide(pull).action);
    assert.deepEqual(seq, ['wait', 'back_to_developer', 'wait', 'ready']);
  });

  test(`#621 ${name}: the run gave up → the PR stays a draft and the run says why`, () => {
    const d = decide(p.failed(), { givenUp: true });
    assert.deepEqual([d.action, String(d.reason || '').trim() !== ''], ['stay_draft', true]);
  });

  test(`#621 ${name}: a CI that skips drafts → checks never start, said with what to do, never waited for without end`, () => {
    const grace = load().DRAFT_CHECKS_GRACE_MS;
    const early = decide(p.none(), { waitedMs: 0 });
    const late = decide(p.none(), { waitedMs: grace });
    const later = decide(p.none(), { waitedMs: 24 * HOUR });
    assert.deepEqual(
      [early.action, late.action, later.action, /draft/i.test(String(late.reason || ''))],
      ['wait', 'ci_skips_drafts', 'ci_skips_drafts', true],
    );
  });

  test(`#621 ${name}: no CI on pull requests → nothing to wait for, ready at once, saying it was tested on this computer`, () => {
    const d = decide(p.none(), { ciOnPrs: false, waitedMs: 0 });
    assert.deepEqual([d.action, /this computer/i.test(String(d.note || ''))], ['ready', true]);
  });

  test(`#621 ${name}: no draft available (opened ready) → nothing to mark`, () => {
    assert.equal(decide(p.opened()).action, 'none');
  });
}

test('#621 the wait for a draft\'s first check is bounded: DRAFT_CHECKS_GRACE_MS is finite, positive, at most one hour', () => {
  const g = load().DRAFT_CHECKS_GRACE_MS;
  assert.deepEqual([Number.isFinite(g), g > 0, g <= HOUR], [true, true, true]);
});

// ---- the run's PR card: "draft, testing" then "ready" -------------------------------------------------------
test('#621 GitHub: the run\'s card of a draft whose checks run says "draft, testing" (state stays draft)', () => {
  const d = runPr.ghPrDisplay(ghRaw({ statusCheckRollup: [check('test', 'IN_PROGRESS')] }));
  assert.deepEqual([d.state, /draft/i.test(d.detail), /testing/i.test(d.detail)], ['draft', true, true]);
});

test('#621 GitLab: the run\'s card of a draft MR whose pipeline runs says "draft, testing" (state stays draft)', () => {
  const d = runPr.glMrDisplay(glRaw({ head_pipeline: { status: 'running' } }));
  assert.deepEqual([d.state, /draft/i.test(d.detail), /testing/i.test(d.detail)], ['draft', true, true]);
});

test('#621 GitHub: once marked ready with every check green, the card says ready', () => {
  const d = runPr.ghPrDisplay(ghRaw({ isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [check('test', 'COMPLETED', 'SUCCESS')] }));
  assert.equal(d.state, 'ready');
});

// ---- the prompts that open the PR/MR: a draft in Remote and Fork modes ------------------------------------
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const tmp = (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pr-draft-621-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
};
function promptOf(t, file, stepId, inputs) {
  const dir = tmp(t);
  const run = new WorkflowRun({ file: path.join(ROOT, 'workflows', file), inputs: { task: 'Add x', repo_path: dir, project_path: dir, base_branch: 'main', issue: 'https://github.com/acme/app/issues/12', ...inputs }, mock: true, runsDir: dir, skillsDirs: [] });
  const step = run.wf.steps.find((s) => s.id === stepId);
  assert.ok(step, `step "${stepId}" in workflows/${file}`);
  return render(String(step.prompt), { ...run.ctx, inputs: { ...run.ctx.inputs }, run_branch: 'feat/x' });
}
const opensDraft = (prompt) => /--draft/.test(prompt);

for (const mode of ['remote', 'fork']) {
  test(`#621 ${mode}: the ci step opens the PR/MR as a draft (--draft)`, (t) => {
    assert.equal(opensDraft(promptOf(t, 'feature.yaml', 'ci', { mode, ci: 'pr+release' })), true);
  });

  test(`#621 ${mode}: the pr_open step (no CI on pull requests) opens the PR/MR as a draft too`, (t) => {
    assert.equal(opensDraft(promptOf(t, 'feature.yaml', 'pr_open', { mode, ci: 'none' })), true);
  });

  test(`#621 ${mode}: a hotfix's second PR/MR (bring_pr) opens as a draft too`, (t) => {
    assert.equal(opensDraft(promptOf(t, 'fix.yaml', 'bring_pr', { mode, ci: 'pr+release', hotfix: true, work_branch: 'develop', production_branch: 'main' })), true);
  });
}
