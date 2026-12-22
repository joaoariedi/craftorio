// packages/ui-kit/run-meta.js renderNavRuns (#199), review findings: the attempts are grouped over
// every run the window knows, so a Retry that ended with success (it leaves the list) still hides
// the failed run it replaced; and the folded list opens when the open run is one of its attempts.
// Harness: the same extraction as renderer-nav-runs-attempts-199.test.js, reduced to what these need.
const test = require('node:test');
const assert = require('node:assert/strict');
const { withRegistries } = require('../page-registries');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadApp } = require('../renderer-app-harness');

const src = ['dom.js', 'page-state.js', 'view-registry.js', 'app.js', 'run-meta.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8')).join('\n');
const take = (re) => { const m = re.exec(src); assert.ok(m, `${re} not found`); return m[0]; };

function load() {
  const app = loadApp();
  return { state: app.state(), renderNavRuns: () => app.run('renderNavRuns()'),
    box: app.el('#nav-runs'), item: app.el('#nav-run-queue') };
}

const T0 = Date.parse('2026-11-30T16:42:49Z');
const run = (id, o) => ({ run: { id, workflow: 'security.yaml', projectId: 'ai-memory', issues: [{ number: 2405 }], startedAt: T0, ...o }, approvals: new Map(), steps: new Map() });

test('#199 a Retry that ended with success still hides the failed run it replaced', () => {
  const { renderNavRuns, state, box, item } = load();
  state.runs.set('a', run('a', { status: 'failed', error: 'push preflight' }));
  state.runs.set('b', run('b', { status: 'success', startedAt: T0 + 60000, retryOf: 'a' }));
  renderNavRuns();
  assert.doesNotMatch(box.innerHTML, /data-rq="a"/, 'the replaced run is not a card of its own');
  assert.match(item.innerHTML, /^Runs</, 'the run an attempt replaced leaves the indicator idle');
});

test('#199 the same, by hand (no retryOf): the success hides the failure of the same item', () => {
  const { renderNavRuns, state, box } = load();
  state.runs.set('a', run('a', { status: 'failed' }));
  state.runs.set('b', run('b', { status: 'success', startedAt: T0 + 60000 }));
  renderNavRuns();
  assert.doesNotMatch(box.innerHTML, /data-rq=/);
});

// runInfo (app.js) builds state.runs' run from workflow.started / runs:active: it keeps the run a
// roadmap Retry replaced when the source names it (camelCase or the event's snake_case), else null
function runInfoOf(x) {
  const sandbox = { state: { projects: [{ id: 'ai-memory', name: 'AI Memory', folder: '/p' }] }, ChainModel: require('@craftorio/shared/chain-model') };
  withRegistries(sandbox); // scripts register into PageBoot and Actions at load (#245)
  vm.createContext(sandbox);
  vm.runInContext(`${take(/const issuesOfRun = [^\n]+/)}\n${take(/function runInfo\(x\) \{[\s\S]*?\n\}/)}\nthis.out = runInfo(${JSON.stringify(x)});`, sandbox);
  return sandbox.out.retryOf;
}

test('#199 runInfo keeps retryOf from runs:active (retryOf) and workflow.started (retry_of), null without one', () => {
  assert.equal(runInfoOf({ runId: 'b', workflow: 'security.yaml', project_id: 'ai-memory', retryOf: 'a' }), 'a');
  assert.equal(runInfoOf({ run_id: 'b', workflow: 'security.yaml', project_id: 'ai-memory', retry_of: 'a' }), 'a');
  assert.equal(runInfoOf({ run_id: 'b', workflow: 'security.yaml', project_id: 'ai-memory' }), null);
});

test('#199 a Retry that failed too keeps one card: the latest failure, attempt 2, one failure in the queue indicator', () => {
  const { renderNavRuns, state, box, item } = load();
  state.runs.set('a', run('a', { status: 'failed' }));
  state.runs.set('b', run('b', { status: 'failed', startedAt: T0 + 60000, retryOf: 'a' }));
  renderNavRuns();
  assert.deepEqual([...box.innerHTML.matchAll(/data-rq="([^"]+)"/g)].map(m => m[1]), ['b']);
  assert.match(box.innerHTML, /data-rq="b" data-kind="failure"/);
  assert.match(item.innerHTML, /^Failures requiring action<span>1<\/span>/);
});

test('#199 the open run is a folded attempt: its folded list is drawn open', () => {
  const { renderNavRuns, state, box } = load();
  state.runs.set('a', run('a', { status: 'failed' }));
  state.runs.set('b', run('b', { status: 'running', startedAt: T0 + 60000, retryOf: 'a' }));
  renderNavRuns();
  assert.match(box.innerHTML, /<details class="nav-run-attempts" data-attempts="b">/, 'closed when the open run is not in it');
  state.runId = 'a';
  renderNavRuns();
  assert.match(box.innerHTML, /<details class="nav-run-attempts" data-attempts="b" open>/);
});
