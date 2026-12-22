// #787 review round 2: the hotfix lane's merge from the PR monitor (packages/engine/engine/run/pr-auto-merge.js).
// Only the hotfix's own PR (pr_monitor) is merged by the run with the project's auto-merge off; the second PR to
// the work branch (bring_monitor, #611) keeps the project's auto-merge. The owner's bypass merges with the project's
// method (a squash when it has none) and --admin.
//
// Seams: the engine's methods (packages/engine/engine/run/transitions.js) on a fake run, as
// pr-monitor-auto-merge-fix-423.test.js; the PR is read through the fake `probe`, and the platform commands are
// caught at the machine's prCommand (simulated: nothing reaches GitHub).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { methods } = require('../../engine/run/transitions');

const FRAGMENT = path.join(__dirname, '..', '..', '..', '..', 'fragments', 'pr-pipeline.yaml');
const stepOf = (id) => ({ ...(yaml.load(fs.readFileSync(FRAGMENT, 'utf8')).steps?.[id] || {}), id });

const PR = { url: 'https://github.com/acme/widgets/pull/9', number: 9 };
const BRING = { url: 'https://github.com/acme/widgets/pull/10', number: 10 };
const BASE_READ = { review: { status: 'approved', by: ['bob'] }, conflicts: { status: 'none' }, comments: { unanswered: 0 }, requests: [] };
// green: nothing blocks the merge
const GREEN = { ...BASE_READ, state: 'ready', detail: 'ready', ci: { status: 'success', failed: [] }, result: { ready: true, blockers: [] } };
// the CI still runs: the platform would refuse a plain merge; the account may bypass the protection
const RUNNING_BYPASS = { ...BASE_READ, state: 'pending', detail: 'CI running', ci: { status: 'running', failed: [] }, result: { ready: false, blockers: ['CI running'] }, can_bypass: true };

function fakeRun({ stepId, read, autoMerge, hotfix = true }) {
  const step = stepOf(stepId);
  const commands = [];
  const output = { pr_url: PR.url, pr_number: PR.number, conflict: false, ci_status: 'success' };
  const run = {
    ...methods,
    runId: 'run-787',
    wf: { steps: [stepOf('pr_monitor'), stepOf('bring_monitor'), { id: 'hotfix_verify' }], agents: { developer: {} } },
    ctx: {
      inputs: { mode: 'remote', base_branch: 'main', work_branch: 'develop', hotfix },
      auto_merge: autoMerge,
      steps: { develop: { output: { branch: 'fix/787' } }, pr_open: { output }, ci: { output }, bring_pr: { output: { pr_url: BRING.url, pr_number: BRING.number, conflict: false } } },
      vars: {},
      worktree_dir: '',
    },
    worktree: null,
    inputs: {},
    probeStats: {},
    counters: {},
    loops: {},
    abort: new AbortController(),
    machine: { transitionFault: () => {}, simulated: false, prCommand: async (c) => { commands.push([c.cli, ...c.args]); return { exit_code: 0, output: '' }; } },
    orchestrator: {},
    setStatus: () => {},
    emitEvent: () => {},
    probe: async () => ({ ...read, head: 'h1' }),
    waitForSlot: async () => {},
    requestApproval: async () => ({ answer: 'stop' }),
  };
  return { run, step, commands };
}

async function merges(opts) {
  const f = fakeRun(opts);
  await f.run.pollPrMonitor(f.step, {});
  return f.commands.filter((c) => c[0] === 'gh' && c[1] === 'pr' && c[2] === 'merge');
}
const flags = (c, ...names) => names.map((n) => !!c?.includes(n));

test('#787 a hotfix\'s own PR is merged by the run with the project\'s auto-merge off', async () => {
  const m = await merges({ stepId: 'pr_monitor', read: GREEN, autoMerge: { enabled: false } });
  assert.equal(m.length, 1, `one merge command: ${JSON.stringify(m)}`);
  assert.equal(m[0].includes('9'), true, `it merges the hotfix's PR: ${m[0].join(' ')}`);
});

test('#787 the PR to the work branch (bring_monitor) keeps the project\'s auto-merge: off, the run does not merge it', async () => {
  const m = await merges({ stepId: 'bring_monitor', read: GREEN, autoMerge: { enabled: false } });
  assert.equal(m.length, 0, `no merge command: ${JSON.stringify(m)}`);
});

test('#787 the PR to the work branch is merged when the project\'s auto-merge is on (#611 unchanged)', async () => {
  const m = await merges({ stepId: 'bring_monitor', read: GREEN, autoMerge: { enabled: true, method: 'squash' } });
  assert.equal(m.length, 1, `one merge command: ${JSON.stringify(m)}`);
  assert.deepEqual([m[0].includes('10'), ...flags(m[0], '--admin')], [true, false]);
});

test('#787 the hotfix bypass merges with a squash and --admin when the project names no method', async () => {
  const m = await merges({ stepId: 'pr_monitor', read: RUNNING_BYPASS, autoMerge: { enabled: false } });
  assert.equal(m.length, 1, `one merge command: ${JSON.stringify(m)}`);
  assert.deepEqual(flags(m[0], '--squash', '--merge', '--admin'), [true, false, true], m[0].join(' '));
});

test('#787 the hotfix bypass merges with the project\'s own method and --admin', async () => {
  const m = await merges({ stepId: 'pr_monitor', read: RUNNING_BYPASS, autoMerge: { enabled: false, method: 'rebase' } });
  assert.equal(m.length, 1, `one merge command: ${JSON.stringify(m)}`);
  assert.deepEqual(flags(m[0], '--rebase', '--squash', '--merge', '--admin'), [true, false, false, true], m[0].join(' '));
});

test('#787 a common fix\'s PR with the CI running is not bypassed', async () => {
  const m = await merges({ stepId: 'pr_monitor', read: RUNNING_BYPASS, autoMerge: { enabled: true, method: 'squash' }, hotfix: false });
  assert.equal(m.some((c) => c.includes('--admin')), false, `no --admin: ${JSON.stringify(m)}`);
});
