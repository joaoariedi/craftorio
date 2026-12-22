// #613 the engine's guards around a version that waits for its pull request, and the release machine adapter:
// - "Ask for a fix" (prFixFromApp) is refused in the release's wait_approval (a pr_monitor that sends no fix to an
//   agent: the team fixes its own pull request); a monitor that delegates still queues it;
// - closeDeliveredIssues (engine/run/transitions.js) closes nothing in Fork mode (origin is the fork; the numbers are
//   the upstream's);
// - release-machine.js: real().fetchBase without an origin is null; simulated().ship waits for a pull request only
//   in Remote mode with a production reached by pull request.
// The engine's methods on a fake run (as pr-fix-811.test.js); the platform and git origin are fakes or a temp clone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { fixture, git } = require('../worktree-helpers');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const transitions = () => require('../../engine/run/transitions');
const releaseStep = (id) => yaml.load(fs.readFileSync(path.join(ROOT, 'workflows', 'release.yaml'), 'utf8')).steps.find((s) => s.id === id);
const delegatingMonitor = () => ({ ...(yaml.load(fs.readFileSync(path.join(ROOT, 'fragments', 'pr-pipeline.yaml'), 'utf8')).steps?.pr_monitor || {}), id: 'pr_monitor' });

function monitorRun(step) {
  const events = [];
  const run = {
    ...transitions().methods,
    runId: 'run-613',
    wf: { steps: [step], agents: { developer: {} } },
    ctx: { inputs: { mode: 'remote', base_branch: 'develop' }, steps: {}, vars: {}, worktree_dir: '' },
    machine: { transitionFault: () => {}, simulated: false },
    emitEvent: (type, data) => events.push({ type, ...data }),
    prMonitor: step.id,
    prMonitorUrl: 'https://github.com/o/r/pull/9',
    wakePrMonitor: () => {},
  };
  return { run, events };
}

test('#613 Ask for a fix is refused while the release waits for its pull request (wait_approval sends no fix to an agent)', async () => {
  const step = releaseStep('wait_approval');
  assert.equal(step?.type, 'pr_monitor');
  const { run, events } = monitorRun(step);
  const r = await run.prFixFromApp({ prompt: 'fix the red check', ids: ['c1'], by: 'owner' });
  assert.deepEqual([r.queued, r.error], [false, 'the wait_approval step sends no fix to an agent']);
  assert.equal(events.filter((e) => e.type === 'pr.fix').length, 0, 'no fix round');
});

test('#613 a PR monitor that delegates to an agent still queues the fix', async () => {
  const { run, events } = monitorRun(delegatingMonitor());
  const r = await run.prFixFromApp({ prompt: 'fix the red check', ids: ['c1'], by: 'owner' });
  assert.equal(r.queued, true, JSON.stringify(r));
  assert.equal(events.filter((e) => e.type === 'pr.fix' && e.status === 'requested').length, 1);
});

function issueRun({ fork = false, mode = 'remote' } = {}) {
  const calls = [];
  const run = {
    ...transitions().methods,
    worktree: { repo: '/repo', base: 'develop', dir: '/repo/wt', ...(fork ? { fork: true } : {}) },
    ctx: { inputs: { mode, base_branch: 'develop' }, steps: {}, vars: {} },
    issues: ['https://github.com/o/r/issues/12'],
    inputs: {},
    runDir: '/runs/x',
    emitEvent: () => {},
    machine: {
      git: async () => 'https://github.com/o/r.git',
      closeDeliveredIssues: async (o) => { calls.push(o); return { closed: o.issues.map((number) => ({ number })), kept: [], failed: [] }; },
    },
  };
  return { run, calls };
}

test('#613 an issue delivered into the work branch is closed in Remote mode, never in Fork mode', async () => {
  const remote = issueRun();
  await remote.run.closeDeliveredIssues({ id: 'pr_monitor' }, 'abc');
  assert.deepEqual(remote.calls.map((c) => [c.branch, c.issues]), [['develop', [12]]]);
  for (const o of [{ fork: true }, { mode: 'fork' }]) {
    const fork = issueRun(o);
    await fork.run.closeDeliveredIssues({ id: 'pr_monitor' }, 'abc');
    assert.equal(fork.calls.length, 0, `nothing closed (${JSON.stringify(o)})`);
  }
});

test('#613 release machine: fetchBase without an origin is null (nothing fetched)', async (t) => {
  const { real } = require('../../domains/releases/release-machine');
  const f = fixture(t);
  git(f.repo, 'remote', 'remove', 'origin');
  assert.equal(await real({ runCommand: async () => ({ exit_code: 0, output: '' }) }).fetchBase({ repo: f.repo, base: 'main' }), null);
});

test('#613 simulated release machine: a version waits for its pull request only in Remote mode with landing pull_request', async () => {
  const { simulated } = require('../../domains/releases/release-machine');
  const s = simulated();
  const base = { repo: '/repo', base: 'develop', production: 'main', tag: 'v1.1.0', landing: 'pull_request' };
  const remote = await s.ship({ ...base, remote: true });
  assert.deepEqual([remote.waiting, remote.landed, remote.tagged, typeof remote.url === 'string' && remote.url.length > 0], ['pull_request', false, false, true]);
  // #687: one branch too (production the base, or none): the version's pull request to the base
  for (const o of [{ production: 'develop' }, { production: undefined }]) assert.equal((await s.ship({ ...base, remote: true, ...o })).waiting, 'pull_request', `a wait for ${JSON.stringify(o)}`);
  for (const o of [{ remote: false }, { remote: true, landing: 'merge' }, { remote: true, resumed: true }]) {
    const r = await s.ship({ ...base, ...o });
    assert.equal(r.waiting, undefined, `no wait for ${JSON.stringify(o)}`);
    assert.equal(r.skipped, true);
  }
});
