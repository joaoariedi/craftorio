// #621 whole simulated runs in Remote mode on a repository with no draft pull requests: the agent opens nothing and
// answers drafts_unavailable, the whole suite runs on this computer, then the pull request opens ready; a whole suite
// that stays red opens none. feature.yaml through `ci` (tests left to the CI) and `clean_history`, chore.yaml through
// `pr_open` (its own whole_suite transitions, a selection of tests).
require('../../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';
const { runSoftwareDevelopment } = require('../../engine-helpers');

// the first turn of `stepId`: the platform refused the draft, nothing opened (mockSequences cannot script an empty URL)
const refuseDraft = (stepId) => (run) => {
  const send = run.sendToAgent.bind(run);
  let refused = false;
  run.sendToAgent = async (agent, prompt, opts) => {
    const res = await send(agent, prompt, opts);
    if (opts?.stepId !== stepId || refused) return res;
    refused = true;
    const out = { drafts_unavailable: true, pr_url: '', pr_number: 0, ...(stepId === 'ci' ? { ci_status: 'pending' } : { conflict: false, detail: 'Draft pull requests are not supported' }) };
    return { ...res, text: `\`\`\`json\n${JSON.stringify(out)}\n\`\`\`` };
  };
};
const CI = { mode: 'remote', ci: 'pr+release', tests_where: 'ci' };
const promptsOf = (events, stepId) => events.filter((e) => e.type === 'session.message_sent' && e.step_id === stepId).map((e) => String(e.prompt || ''));
// the transitions from the step that opens the pull request on
const from = (transitions, stepId) => transitions.slice(transitions.findIndex((x) => x.startsWith(`${stepId}>`)));
const logged = (events, re) => events.filter((e) => e.type === 'log' && re.test(e.message || '')).length;

// the build step runs its command for real, even in a simulation: the repository's own build (the 3D scenes, the docs)
// passed the stall limit on a CI runner, so the chore run builds with a command that ends at once
// one run at a time: three sharing the process on a loaded machine left one with no event for the stall limit
describe('#621 a repository with no draft pull requests', () => {
  test('#621 feature, tests left to the CI: the whole suite runs here first, then the pull request opens ready', { timeout: 300000 }, async () => {
    const { events, finished, transitions } = await runSoftwareDevelopment({ inputs: CI, onRun: refuseDraft('ci') });
    assert.equal(finished.status, 'success', finished.error);
    assert.deepEqual(from(transitions, 'ci').slice(0, 3), ['ci>whole_suite', 'whole_suite>clean_history', 'clean_history>ci'], transitions.join(' '));
    assert.equal(transitions.at(-1), 'pr_monitor>end');
    const [first, second] = promptsOf(events, 'ci');
    assert.match(first, /It opens as a draft/);
    assert.match(second, /no draft pull requests: open it without `--draft`/);
    assert.match(second, /after the whole suite ran on this computer/);
    assert.equal(logged(events, /no draft pull requests: the whole suite runs on this computer/), 1, 'the run says so');
  });

  test('#621 feature: a whole suite that stays red goes to the developer, then the run ends failed with no pull request', { timeout: 300000 }, async () => {
    const { events, finished, transitions } = await runSoftwareDevelopment({ inputs: CI, onRun: refuseDraft('ci'), mockSequences: { suite: { whole_suite: ['fail'] } } });
    assert.equal(finished.status, 'failed');
    assert.deepEqual(from(transitions, 'ci'), ['ci>whole_suite', 'whole_suite>whole_suite', 'whole_suite>whole_suite', 'whole_suite>end'], transitions.join(' '));
    assert.equal(promptsOf(events, 'whole_suite:delegate').length, 2, 'two rounds of the developer');
    assert.equal(promptsOf(events, 'ci').length, 1, 'the step that opens the pull request is not called again');
    assert.match(String(finished.error), /whole suite does not pass on this computer.*no pull request was opened/, 'the run says why');
  });

  test('#621 chore, no CI on pull requests and a selection of tests: a red then green whole suite, then the pull request opens ready', { timeout: 300000 }, async () => {
    const { events, finished, transitions } = await runSoftwareDevelopment({
      file: 'chore.yaml', inputs: { mode: 'remote', ci: 'none', suite_scope: 'module', build_command: 'node --version' }, onRun: refuseDraft('pr_open'),
      mockSequences: { conflict: [false], suite: { whole_suite: ['fail', 'pass'] } },
    });
    assert.equal(finished.status, 'success', finished.error);
    assert.deepEqual(from(transitions, 'pr_open').slice(0, 4), ['pr_open>whole_suite', 'whole_suite>whole_suite', 'whole_suite>pr_open', 'pr_open>pr_monitor'], transitions.join(' '));
    assert.match(promptsOf(events, 'pr_open')[1], /open it without `--draft`/);
  });
});
