// #691: resuming a run whose work already landed. Found in run 20261211-230846-abc34939 (a cost limit right after
// develop finished) and its resumes:
// - after a limit stop, Resume suggested `develop`, the step that had already finished: it is the step after it now;
// - resuming a run another run had resumed and merged was accepted with no warning: runs:resume answers a question
//   naming that run and the commit (like run:start's kept-work question) until the owner confirms it; automation,
//   which cannot ask, is refused with the same words;
// - the resumed run came back on a detached HEAD at the base and failed at a supervisor's gate: a resumed run whose
//   change is already on the base ends well, saying so;
// - that gate's "stop" said the branch keeps the work, with the branch gone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const I18n = require('@craftorio/shared/i18n');
const { makeService } = require('../service/helpers');
const supervisor = require('../../domains/supervisor/supervisor');
const resume = require('../../engine/run/resume');
const supervision = require('../../engine/run/supervision');

const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-landed
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: develop
    agent: a
    prompt: "develop"
  - id: rule_check
    agent: a
    prompt: "check"
  - id: review
    agent: a
    prompt: "review"
`;

const T0 = Date.parse('2026-12-11T23:08:46.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();

// a run folder as the engine writes it: its events and its summary
function writeRun(ws, runId, events, status) {
  const dir = path.join(ws.runs, runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ run_id: runId, workflow: 'fixture-landed', status, started_at: events[0].ts, finished_at: events.at(-1).ts, inputs: {} }));
  return dir;
}

const started = (runId, s, extra = {}) => ({ ts: at(s), type: 'workflow.started', run_id: runId, workflow: 'fixture-landed', file: 'fixture-landed.yaml', inputs: {}, mock: true, ...extra });

// the run the cost limit stopped right after develop finished and routed to rule_check
function limitStopped(ws, runId = '20261211-230846-abc34939') {
  return writeRun(ws, runId, [
    started(runId, 0),
    { ts: at(1), type: 'step.started', step_id: 'develop', agent: 'a' },
    { ts: at(60), type: 'step.finished', step_id: 'develop', visit: 1, output: { summary: 'done' } },
    { ts: at(60), type: 'step.transition', from: 'develop', to: 'rule_check', when: '(sequential)' },
    { ts: at(61), type: 'limit.exceeded', limit: 'max_total_cost_usd', value: 1, current: 1.2 },
    { ts: at(61), type: 'workflow.finished', status: 'failed', error: 'Maximum cost exceeded (US$ 1).' },
  ], 'failed');
}

// the run that resumed it and merged its change into main as `commit`
function mergedResume(ws, fromId, commit, runId = '20261211-230922-be541433') {
  return writeRun(ws, runId, [
    started(runId, 100, { resumed_from: { run_id: fromId, step: 'rule_check' } }),
    { ts: at(101), type: 'step.started', step_id: 'rule_check', agent: 'a' },
    { ts: at(130), type: 'step.finished', step_id: 'rule_check', visit: 1, output: {} },
    { ts: at(131), type: 'worktree.merged', branch: 'fix/x', base: 'main', commit },
    { ts: at(140), type: 'workflow.finished', status: 'success' },
  ], 'success');
}

function setup(t) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  fs.writeFileSync(path.join(ws.workflows, 'fixture-landed.yaml'), WORKFLOW);
  return { service, api, ws };
}

// the next workflow.finished of the service's runs
const nextFinished = (service) => new Promise((resolve) => {
  const on = (ev) => { if (ev.type === 'workflow.finished') { service.events.off('run:event', on); resolve(ev); } };
  service.events.on('run:event', on);
});

test('#691 after a limit stop, Resume suggests the step after the last finished one, not the finished step', (t) => {
  const { api, ws } = setup(t);
  const dir = limitStopped(ws);
  assert.equal(supervisor.resumeSpec(dir, null).stoppedAt, 'rule_check');
  const o = api['runs:resumeOptions']({ runId: path.basename(dir) });
  assert.equal(o.suggested, 'rule_check');
  assert.equal(o.limit, 'max_total_cost_usd');
});

test('#691 resuming a run another run already resumed and merged asks first, naming that run and the commit', async (t) => {
  const { service, api, ws } = setup(t);
  const old = path.basename(limitStopped(ws));
  const commit = 'f0fb6b8c0ffee00000000000000000000000000a';
  const by = path.basename(mergedResume(ws, old, commit));
  const asked = await api['runs:resume']({ runId: old, step: 'rule_check' });
  assert.ok(asked.confirm, `a question, nothing started: ${JSON.stringify(asked).slice(0, 300)}`);
  assert.equal(asked.runId, by);
  assert.match(asked.confirm, new RegExp(`${old}[\\s\\S]*${by}[\\s\\S]*f0fb6b8`));
  assert.deepEqual(api['runs:active'](), [], 'no run started before the confirmation');
  // automation cannot ask: it is refused with the same words
  assert.throws(() => api['supervisor:resume']({ runId: old, step: 'rule_check' }), new RegExp(`already resumed by run ${by}`));
  // confirmed: the resume starts
  const ended = nextFinished(service);
  const out = await api['runs:resume']({ runId: old, step: 'rule_check', confirmed: true });
  assert.ok(out.runId && !out.confirm);
  assert.equal((await ended).status, 'success');
});

test('#691 a run that merged its change and ended well asks too; one that merged and failed after (its push) does not', async (t) => {
  const { service, api, ws } = setup(t);
  const merged = path.basename(mergedResume(ws, 'none', 'abc1234def', '20261211-231000-aaaaaaaa'));
  const asked = await api['runs:resume']({ runId: merged, step: 'review' });
  assert.match(asked.confirm || '', /already landed its change on main as abc1234/);
  const failedAfter = '20261211-232000-bbbbbbbb';
  writeRun(ws, failedAfter, [
    started(failedAfter, 0),
    { ts: at(1), type: 'step.started', step_id: 'review', agent: 'a' },
    { ts: at(5), type: 'step.finished', step_id: 'review', visit: 1, output: {} },
    { ts: at(6), type: 'worktree.merged', branch: 'fix/y', base: 'main', commit: 'def5678' },
    { ts: at(7), type: 'workflow.finished', status: 'failed', error: 'Could not push main' },
  ], 'failed');
  const ended = nextFinished(service);
  const out = await api['runs:resume']({ runId: failedAfter, step: 'review' });
  assert.ok(out.runId && !out.confirm, 'resumed at once, to finish its landing');
  await ended;
});

// a repository whose main holds `landed` (the change a run merged), and a commit that is not on main
function repoWithLanded(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'landed-691-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  git('init', '-q');
  fs.writeFileSync(path.join(dir, '.gitattributes'), '* text=auto\n');
  git('add', '.');
  git('commit', '-q', '-m', 'landed');
  const landed = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'other');
  fs.writeFileSync(path.join(dir, 'other.txt'), 'x\n');
  git('add', '.');
  git('commit', '-q', '-m', 'elsewhere');
  const elsewhere = git('rev-parse', 'HEAD');
  git('checkout', '-q', '--detach', 'main');
  return { dir, landed, elsewhere, git };
}

// a resumed run's state for startResumed (run/resume.js): its worktree on the repository, the merge its chain recorded
function resumedRun(repo, commit) {
  const events = [];
  const run = {
    ...resume.methods,
    resume: { runId: '20261211-230846-abc34939', landed: { runId: '20261211-230922-be541433', commit } },
    worktree: { repo, dir: repo, base: 'main' },
    replayed: false,
    replayConfirmedGate() { this.replayed = true; },
    emitEvent: (type, data) => events.push({ type, ...data }),
  };
  return { run, events };
}

test('#691 a resumed run whose change is already on the base ends at its start, saying so', async (t) => {
  const repo = repoWithLanded(t);
  const { run, events } = resumedRun(repo.dir, repo.landed);
  assert.equal(await run.startResumed(), 'end');
  assert.equal(run.replayed, false, 'nothing replayed: no step runs');
  const said = events.find((e) => e.kind === 'already_landed');
  assert.ok(said, 'said in the run log');
  assert.match(said.message, new RegExp(`already on main as ${repo.landed.slice(0, 7)} \\(merged by run 20261211-230922-be541433\\)`));
});

test('#691 a resumed run whose recorded merge is not on the base goes on as before', async (t) => {
  const repo = repoWithLanded(t);
  const { run, events } = resumedRun(repo.dir, repo.elsewhere);
  assert.equal(await run.startResumed(), null);
  assert.equal(run.replayed, true);
  assert.equal(events.some((e) => e.kind === 'already_landed'), false);
});

test('#691 a gate\'s "stop" never says the branch keeps the work when the run is on no branch', async (t) => {
  const repo = repoWithLanded(t);
  const run = { ...supervision.methods, worktree: { dir: repo.dir } };
  assert.equal(await run.stopConsequence(), I18n.t('engine.gate_stop_help_no_branch'));
  assert.doesNotMatch(await run.stopConsequence(), /branch keeps the work/);
  repo.git('checkout', '-q', 'other');
  assert.equal(await run.stopConsequence(), I18n.t('engine.gate_stop_help'));
});
