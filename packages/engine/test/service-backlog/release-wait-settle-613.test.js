// #613 a release run that ended while its version waited for the team's pull request (closed then Stop, cancelled
// during wait_approval) is not a shipped release: the releases service's afterRelease (settleRelease) records no
// history, tells no "shipped", chains nothing. ctx.notify and ctx.startWorkflowRun are the service's boundaries (fakes).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function setup(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'release-wait-613-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const ws = Object.fromEntries(['releases', 'backlog', 'runs', 'projects', 'discovery'].map((d) => [d, path.join(root, d)]));
  for (const d of Object.values(ws)) fs.mkdirSync(d, { recursive: true });
  const folder = path.join(root, 'repo');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(ws.projects, 'p1.json'), JSON.stringify({ name: 'demo', folder }));
  fs.writeFileSync(path.join(ws.releases, 'p1.json'), JSON.stringify({
    releases: [{ version: 'v1.0.0', tag: 'v1.0.0', date: '2026-11-01T10:00:00.000Z', commit: 'c0', issues: [], runs: [], status: 'shipped' }],
    next: { notes: '' },
  }));
  const started = [];
  const notices = [];
  const ctx = {
    ws, active: new Map(), refreshLocal: async () => {},
    notify: (n) => { notices.push(n); },
    startWorkflowRun: async (opts) => { started.push(opts); return { runId: 'x' }; },
  };
  const svc = require('../../service/areas/releases')(ctx);
  const end = (status) => svc.afterRelease(
    { file: 'release.yaml', workflow: 'release', projectId: 'p1', runId: 'run-wait', mock: false, inputs: { version: '1.1.0', base_branch: 'develop' } },
    { summary: {
      status, mock: false, finished_at: '2026-12-11T10:00:00.000Z', inputs: { version: '1.1.0' },
      steps: { version: { output: { version: '1.1.0' } } },
      release: { tag: 'v1.1.0', production: 'main', waiting: 'pull_request', pr_url: 'https://github.com/o/r/pull/9', tested: 'abc1234' },
    } },
  );
  const tags = () => JSON.parse(fs.readFileSync(path.join(ws.releases, 'p1.json'), 'utf8')).releases.map((r) => r.tag);
  return { end, started, notices, tags };
}

for (const status of ['cancelled', 'failed', 'success']) {
  test(`#613 a release run ended (${status}) while its version waited for the pull request is not recorded as shipped`, async (t) => {
    const { end, started, notices, tags } = setup(t);
    await end(status);
    assert.deepEqual(tags(), ['v1.0.0'], 'no v1.1.0 in the history');
    assert.deepEqual(notices.filter((n) => /shipped/.test(String(n?.title))).map((n) => n.title), []);
    assert.equal(started.length, 0, 'no sdlc-release chained');
  });
}
