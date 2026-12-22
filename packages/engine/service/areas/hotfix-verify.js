// @ts-check
// Service area: the whole verification after a hotfix (#787, workflows/fix.yaml with `hotfix` on, fragments/
// hotfix-lane.yaml). The run's step hotfix_verify runs the whole suite on the merged base; when it ends
// (afterHotfixStep, from the run's step.finished event in areas/runs.js) verifyAfterHotfix reads its result:
// in Remote and Fork mode it starts the CI on the base by hand when the platform allows it
// (ciDispatchCommand: GitHub `workflow_dispatch`, GitLab `glab ci run`, after the issue and the notice), a red suite
// (a failed test, not the environment) files one fix issue (labels bug + hotfix-followup, the failing tests and the
// hotfix's commit) and notifies the person once (the notification center: phone push when enabled); a green one, or
// one that could not run (not_run, blocked, environment), files nothing. A simulated run never reaches
// the platform (no issue, no dispatch). The boundaries (runSuite, exec, createIssue, notify) are injected.

const fs = require('fs');
const path = require('path');
const epics = require('../../domains/backlog/epics');
const backlog = require('../../domains/backlog/backlog');
const project = require('../../domains/project');
const workspace = require('../../domains/workspace');
const { isOn } = require('@craftorio/shared/run-inputs');
const { platformOrDefault } = require('@craftorio/shared/platforms');

const VERIFY_STEP = 'hotfix_verify';
const FOLLOWUP_LABELS = ['bug', 'hotfix-followup'];

/**
 * the command that starts the CI on `ref` by hand, or null when the platform cannot (no workflow_dispatch)
 * @param {{ platform?: string, workflow?: string, ref?: string, dispatchable?: boolean }} [o]
 * @returns {string[] | null}
 */
function ciDispatchCommand({ platform, workflow, ref, dispatchable } = {}) {
  if (!dispatchable || !ref) return null;
  return platformOrDefault(platform).ciDispatchArgv({ workflow, ref });
}

/**
 * whether the repository's CI can be started by hand (the platform adapter reads its CI file)
 * @param {string} repo @param {string} platform @param {string} workflow
 */
function ciOf(repo, platform, workflow) {
  const adapter = platformOrDefault(platform);
  try {
    const file = path.join(repo, adapter.ciFile(workflow));
    return { workflow, dispatchable: fs.existsSync(file) && adapter.ciDispatchable(fs.readFileSync(file, 'utf8')) };
  } catch {
    return { workflow, dispatchable: false };
  }
}

const testName = (f) => String(f?.test || f?.file || f || '').trim();

function issueBody({ failures, hotfixCommit, issue, branch, message }) {
  const lines = (failures || []).map((f) => `- ${testName(f)}${f?.file && f.test ? ` (\`${f.file}\`)` : ''}`).filter((l) => l.trim() !== '-');
  return [
    `The whole suite is red on \`${branch}\` right after a hotfix.`,
    '',
    `Hotfix commit: ${hotfixCommit || 'unknown'}`,
    issue ? `Hotfix issue: ${issue}` : null,
    '',
    'Failing tests:',
    lines.length ? lines.join('\n') : `- ${message || 'see the run log'}`,
    '',
    'Fix it forward, or revert the hotfix from its run ("Revert the hotfix").',
  ].filter((l) => l !== null).join('\n');
}

/** @param {{ repo: string, mode: string, platform: string, branch: string, testCommand?: string, hotfixCommit?: string,
 *   issue?: string, ci?: { workflow?: string, dispatchable?: boolean }, runSuite: Function, exec?: Function | null,
 *   createIssue?: Function | null, notify?: Function | null }} o */
async function verifyAfterHotfix({ repo, mode, platform, branch, testCommand, hotfixCommit, issue, ci = {}, runSuite, exec, createIssue, notify }) {
  const suite = (await runSuite({ command: testCommand, cwd: repo })) || {};
  // the CI on the base, started by hand after the issue and the notice (a slow or stuck CLI never delays them)
  const dispatch = async () => {
    const argv = mode !== 'local' ? ciDispatchCommand({ platform, workflow: ci.workflow, ref: branch, dispatchable: ci.dispatchable }) : null;
    if (!argv || !exec) return false;
    try { return (await exec(argv, { cwd: repo }))?.code === 0; } catch { return false; }
  };
  const ciLine = (on) => (on ? ` The CI on ${branch} was started too.` : '');
  if (suite.status === 'pass') {
    const ciDispatched = await dispatch();
    return { status: 'pass', issue_url: '', failed_tests: [], ci_dispatched: ciDispatched, message: `The whole suite passed (green) on ${branch} after the hotfix.${ciLine(ciDispatched)}` };
  }
  // nothing tested (no test command, a half-rebased tree, the environment): no fix issue, no notice of a red
  if (suite.status !== 'fail' || suite.failure_kind === 'environment') {
    const ciDispatched = await dispatch();
    const why = suite.reason || suite.message || suite.status || 'not run';
    return { status: suite.status || 'not_run', issue_url: '', failed_tests: [], ci_dispatched: ciDispatched, message: `The whole suite could not run on ${branch} after the hotfix (${why}): nothing was filed.${ciLine(ciDispatched)}` };
  }
  const failed = (suite.failures || []).map(testName).filter(Boolean);
  let issueUrl = '';
  if (createIssue) {
    try {
      const created = await createIssue({
        title: `Whole suite red after the hotfix${hotfixCommit ? ` ${String(hotfixCommit).slice(0, 12)}` : ''}`,
        body: issueBody({ failures: suite.failures, hotfixCommit, issue, branch, message: suite.message }),
        labels: [...FOLLOWUP_LABELS],
      });
      issueUrl = created?.url || '';
    } catch (e) {
      console.error('hotfix follow-up issue:', e.message);
    }
  }
  if (notify) notify({ title: 'Red after the hotfix', body: `${failed.slice(0, 3).join(', ') || 'The whole suite failed'}${issueUrl ? ` · ${issueUrl}` : ''}` });
  const ciDispatched = await dispatch();
  const message = `The whole suite failed on ${branch} after the hotfix: ${failed.length} failing test(s).${issueUrl ? ` Fix issue: ${issueUrl}.` : ''}${ciLine(ciDispatched)}`;
  return { status: 'fail', issue_url: issueUrl, failed_tests: failed, ci_dispatched: ciDispatched, message };
}

// the platform CLI (backlog's execCli: the installed CLI, the Windows shim, a 60 s timeout) on the project's repository
// (`--repo`, gh and glab alike), answering verifyAfterHotfix's { code, stdout, stderr }
const execOnRepo = (repoName) => (argv) => backlog.execCli(argv[0], [...argv.slice(1), '--repo', repoName])
  .then((stdout) => ({ code: 0, stdout, stderr: '' }), (e) => ({ code: 1, stdout: '', stderr: e.message }));

module.exports = (ctx) => {
  // the run's hotfix_verify ended: the engine already ran the whole suite, its output is the result read here
  async function afterHotfixStep(run, ev) {
    if (ev?.step_id !== VERIFY_STEP || run.mock || !isOn(run.inputs?.hotfix) || !ev.output) return null;
    const inputs = run.inputs || {};
    let meta = null;
    try { meta = run.projectId ? project.readProject(ctx.ws.projects, run.projectId) : null; } catch { meta = null; }
    const data = run.projectId ? backlog.readBacklog(ctx.ws.backlog, run.projectId) : null;
    const repoName = data?.repo || meta?.repo;
    const platform = platformOrDefault(inputs.git_platform || data?.platform || workspace.readSettings(ctx.ws).backlogPlatform).id;
    const repo = inputs.repo_path || meta?.folder || '';
    const branch = inputs.base_branch || 'main';
    return verifyAfterHotfix({
      repo, mode: inputs.mode || 'local', platform, branch, testCommand: inputs.test_command,
      // fix.yaml's merged_commit: the local merge (Local), else the pull request's merge commit (Remote, Fork + PR)
      hotfixCommit: run.ctx?.local_merge?.commit || run.ctx?.steps?.pr_monitor?.output?.commit || '',
      issue: inputs.issue || '', ci: ciOf(repo, platform, inputs.ci_workflow || 'ci.yml'),
      runSuite: async () => ev.output,
      exec: repoName ? execOnRepo(repoName) : null,
      createIssue: repoName ? (a) => epics.createIssue({ platform, repo: repoName, dir: ctx.ws.backlog, ...a }) : null,
      notify: (n) => ctx.notify?.({ kind: 'run', event: 'hotfix_red', ...n, target: { runId: run.runId } }, { projectId: run.projectId }),
    });
  }

  return {
    afterHotfixStep,
    ciDispatchCommand,
    verifyAfterHotfix,
  };
};
