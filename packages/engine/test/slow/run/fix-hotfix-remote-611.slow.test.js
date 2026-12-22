// #611 whole simulated runs of workflows/fix.yaml in Remote mode, GitHub and GitLab: an urgent fix of a two-branch
// project goes by PR to production, then a second PR brings it to the work branch (both merged, the first refused,
// the second closed or in conflict); a common fix still ends at its first PR. The second PR's monitor step is found.
require('../../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadWorkflow } = require('../../../engine/workflow');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';
const { root, runSoftwareDevelopment } = require('../../engine-helpers');

const WORKFLOW = path.join(root, 'workflows', 'fix.yaml');
const PLATFORMS = [
  { name: 'GitHub', git_platform: 'gh', issue: 'https://github.com/acme/widgets/issues/7' },
  { name: 'GitLab', git_platform: 'gl', issue: 'https://gitlab.com/acme/widgets/-/issues/7' },
];
const GITHUB = PLATFORMS[0];
// a conflict card as the platform's read gives it (run-pr.js fetchPrMonitor's shape, as pr-monitor-requeue-423)
const GREEN = { state: 'open', detail: 'open', ci: { status: 'passed', failed: [] }, review: { status: 'approved', by: ['reviewer'] }, conflicts: { status: 'none' }, comments: { unanswered: 0 }, result: { ready: true, blockers: [] }, requests: [] };
const CONFLICT = { ...GREEN, state: 'conflict', detail: 'conflict', conflicts: { status: 'conflict' }, result: { ready: false, blockers: ['merge conflict'] } };

// the pr_monitor steps of fix.yaml other than the first one's (`pr_monitor`)
const otherMonitors = () => loadWorkflow(WORKFLOW).steps.filter((s) => s.type === 'pr_monitor' && s.id !== 'pr_monitor').map((s) => s.id);
// the second PR's watcher (the PR from the fix to the work branch): exactly one
function secondMonitor() {
  const ids = otherMonitors();
  assert.equal(ids.length, 1, `fix.yaml has exactly one pr_monitor step besides pr_monitor (the PR to the work branch): [${ids.join(', ')}]`);
  return ids[0];
}

const hotfix = (platform, more = {}) => ({
  mode: 'remote', hotfix: true, base_branch: 'prod', production_branch: 'prod', work_branch: 'hml',
  issue: platform.issue, git_platform: platform.git_platform, ...more,
});
const issuesOf = (platform) => [{ number: 7, url: platform.issue, title: 'The crash' }];
const run = (platform, inputs, mockSequences) => runSoftwareDevelopment({ file: 'fix.yaml', inputs, issues: issuesOf(platform), mockSequences });

const startedSteps = (events) => events.filter((e) => e.type === 'step.started').map((e) => e.step_id);
// the events from the second monitor's first start on
const fromSecond = (events, second) => events.slice(Math.max(0, events.findIndex((e) => e.type === 'step.started' && e.step_id === second)));
const texts = (events) => events.filter((e) => ['log', 'approval.requested', 'pr.fix'].includes(e.type)).map((e) => String(e.message || e.note || ''));

describe('#611 fix.yaml (remote): an urgent fix of a two-branch project', { concurrency: true }, () => {
  for (const platform of PLATFORMS) {
    test(`#611 ${platform.name}: both PRs merged, the fix goes to production by PR then to the work branch by a second PR, and the run ends well`, { timeout: 300000 }, async (t) => {
      const second = secondMonitor();
      const { events, finished, transitions } = await run(platform, hotfix(platform));
      assert.equal(finished.status, 'success', finished.error);
      assert.ok(transitions.includes('ci>pr_monitor') || transitions.includes('pr_open>pr_monitor'), transitions.join(' '));
      assert.ok(!transitions.includes('pr_monitor>end'), `the first PR's merge does not end the run: ${transitions.join(' ')}`);
      assert.ok(startedSteps(events).includes(second), `${second} is started: ${transitions.join(' ')}`);
      // #787: right after the first PR's merge the hotfix runs the whole suite (hotfix_verify), then the second PR
      assert.ok(transitions.includes('pr_monitor>hotfix_verify') && transitions.includes('hotfix_verify>bring_pr'), transitions.join(' '));
      assert.equal(transitions[transitions.length - 1], `${second}>end`, transitions.join(' '));
      // production (protected or not) gets the fix by PR only: Remote never merges or pushes to it itself
      assert.ok(!transitions.some((x) => /push_main|resolve_merge|merge_blocked/.test(x)), `no local merge in remote mode: ${transitions.join(' ')}`);
      assert.equal(events.filter((e) => e.type === 'pr.merge' && e.admin).length, 0, 'no admin merge');

      // the agent turns that open the second PR (between the first monitor and the second's start, or in it) name
      // the work branch, the first PR and the issue
      const firstPr = String(events.find((e) => e.type === 'step.finished' && ['ci', 'pr_open'].includes(e.step_id) && e.output?.pr_url)?.output?.pr_url || '');
      const firstNumber = events.find((e) => e.type === 'step.finished' && ['ci', 'pr_open'].includes(e.step_id) && e.output?.pr_number)?.output?.pr_number;
      const after = transitions.slice(transitions.findIndex((x) => x.startsWith('pr_monitor>')));
      const between = new Set(after.slice(0, after.findIndex((x) => x.endsWith(`>${second}`)) + 1).map((x) => x.split('>')[1]).concat([second]));
      const prompts = events.filter((e) => e.type === 'session.message_sent' && between.has(e.step_id)).map((e) => String(e.prompt || ''));
      if (!prompts.length) {
        t.diagnostic(`#611 no agent turn opens the second PR (steps ${[...between].join(', ')}): its prompt is not asserted`);
        return;
      }
      const names = (p) => p.includes('hml') && p.includes(platform.issue) && ((firstPr && p.includes(firstPr)) || (firstNumber != null && new RegExp(`[#!]${firstNumber}\\b`).test(p)));
      assert.ok(prompts.some(names), `a prompt opening the second PR names hml, the first PR (${firstPr || firstNumber}) and the issue ${platform.issue}: ${prompts.map((p) => p.slice(0, 300)).join(' || ')}`);
    });
  }

  test('#611 the first PR refused (closed without merging): the run ends failed and no second PR is watched', { timeout: 300000 }, async () => {
    const second = secondMonitor();
    const { events, finished, transitions } = await run(GITHUB, hotfix(GITHUB), { probes: { pr_monitor: ['closed'] } });
    assert.equal(finished.status, 'failed');
    assert.ok(!startedSteps(events).includes(second), `${second} never starts: ${transitions.join(' ')}`);
  });

  test('#611 the second PR closed without merging: the run is not a plain success and says the work branch did not get it', { timeout: 300000 }, async () => {
    const second = secondMonitor();
    const { events, finished, transitions } = await run(GITHUB, hotfix(GITHUB), { probes: { [second]: ['closed'] } });
    assert.ok(startedSteps(events).includes(second), `${second} is started: ${transitions.join(' ')}`);
    assert.notEqual(finished.status, 'success', 'production has the fix, the work branch does not: not a plain success');
    const told = [String(finished.error || ''), String(finished.message || ''), ...texts(fromSecond(events, second))];
    assert.ok(told.some((m) => m.includes('hml')), `the end or a log line names the work branch hml: ${told.join(' | ')}`);
  });

  test('#611 the second PR in conflict with the work branch: the conflict is told naming hml, and nothing is force-pushed', { timeout: 300000 }, async () => {
    const second = secondMonitor();
    const { events, transitions } = await run(GITHUB, hotfix(GITHUB), { probes: { [second]: [CONFLICT, 'merged'] } });
    assert.ok(startedSteps(events).includes(second), `${second} is started: ${transitions.join(' ')}`);
    const later = fromSecond(events, second);
    const told = texts(later);
    assert.ok(told.some((m) => /conflict/i.test(m) && m.includes('hml')), `a message names the conflict and hml: ${told.join(' | ')}`);
    const prompts = later.filter((e) => e.type === 'session.message_sent').map((e) => String(e.prompt || ''));
    // never forced onto the work branch (the run's own fix branch may still be updated with --force-with-lease)
    assert.equal(prompts.filter((p) => /(--force\S*|push\s+-f\b)[^\n]*\bhml\b/.test(p)).length, 0, 'no turn is told to force-push to hml');
  });

  test('#611 a common fix in Remote mode (no hotfix) still ends at its first PR: what must not change', { timeout: 300000 }, async () => {
    const { events, finished, transitions } = await run(GITHUB, { mode: 'remote', base_branch: 'hml', production_branch: 'prod', issue: GITHUB.issue, git_platform: 'gh' });
    assert.equal(finished.status, 'success', finished.error);
    assert.equal(transitions[transitions.length - 1], 'pr_monitor>end', transitions.join(' '));
    const others = otherMonitors();
    assert.deepEqual(startedSteps(events).filter((id) => others.includes(id)), [], 'no second PR is watched');
  });
});
