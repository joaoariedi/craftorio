// #651: an orderly stop of the engine (service.shutdown: a restart, an update, the app closed) leaves its runs as a
// crash does (recover-live-runs-607.test.js), and the next start recovers them: the turn the stop cut is a lost turn
// and the agent's next turn gets a <previous_attempt> block with the work in its folder (the commits since its step
// began, the files not committed); a run stopped before its first step starts from the beginning; a run the owner
// stopped (Stop) stays stopped.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { createService } = require('../../service');
const { RESUME_WORKFLOW } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEAD_PID = 999999;

// the developer works in a git folder of its own (inputs.repo), where it leaves commits and files not committed
const RESTART_WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-restart-651
inputs:
  repo: { type: string, required: true }
agents:
  dev: { provider: claude, model: m, session: ephemeral, working_dir: "{{ inputs.repo }}" }
steps:
  - id: plan
    agent: dev
    prompt: "plan the work"
  - id: work
    agent: dev
    prompt: "do the work"
`;

async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

const untilIdle = (service) => waitFor(() => service.api['runs:active']().length === 0, 'the service to be idle', 60000);

function scratch(t, { delayScale = '0.05' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orderly-stop-ws-'));
  const cliHome = fs.mkdtempSync(path.join(os.tmpdir(), 'orderly-stop-cli-home-'));
  process.env.CRAFTORIO_SIMULATION_ONLY = '1';
  const savedScale = process.env.CRAFTORIO_MOCK_DELAY_SCALE;
  process.env.CRAFTORIO_MOCK_DELAY_SCALE = delayScale;
  const services = [];
  t.after(async () => {
    for (const s of services) {
      if (s.down) continue;
      for (const run of s.api['runs:active']()) {
        try { s.api['run:stop']({ runId: run.runId }); } catch { /* already ended */ }
      }
      await untilIdle(s.service).catch(() => {});
      s.service.shutdown();
    }
    if (savedScale === undefined) delete process.env.CRAFTORIO_MOCK_DELAY_SCALE;
    else process.env.CRAFTORIO_MOCK_DELAY_SCALE = savedScale;
    for (let i = 0; ; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch (e) {
        if (i >= 100 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(e.code)) throw e;
        await sleep(100);
      }
    }
    fs.rmSync(cliHome, { recursive: true, force: true });
  });
  return { dir, cliHome, services };
}

function boot(sc) {
  const service = createService({ host: { trashItem: async () => {}, appVersion: '9.9.9', isPackaged: false, cliHome: sc.cliHome } });
  const events = [];
  service.events.on('run:event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => service.api['approval:resolve']({ runId: ev.run_id, id: ev.approval_id, answer: true }));
  });
  const s = { service, api: service.api, events, down: false };
  sc.services.push(s);
  service.setWorkspace(setupWorkspace(sc.dir, { persist: false }));
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-resume.yaml'), RESUME_WORKFLOW);
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-restart-651.yaml'), RESTART_WORKFLOW);
  return s;
}

async function runToEnd(s) {
  const { runId } = await s.api['run:start']({ file: 'fixture-resume.yaml', inputs: {}, mock: true });
  await waitFor(() => s.events.some((e) => e.type === 'workflow.finished' && e.run_id === runId), `run ${runId} to end`);
  await untilIdle(s.service);
  return { runId, runDir: path.join(s.service.workspace().runs, runId) };
}

const readLines = (runDir) => fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean);
const readEvents = (runDir) => readLines(runDir).map((l) => JSON.parse(l));
const readSummary = (runDir) => JSON.parse(fs.readFileSync(path.join(runDir, 'summary.json'), 'utf8'));
const visits = (summary) => Object.fromEntries(Object.entries(summary.steps).map(([id, s]) => [id, s.visits]));

// A run folder as the end of a process leaves it after event `cutIndex`, `extra` written by that process before
// it ended: no summary.json, a stale owner.json and the active-run mark naming it.
function leaveInterrupted(ws, runDir, cutIndex, extra = []) {
  const lines = readLines(runDir).slice(0, cutIndex + 1);
  let seq = JSON.parse(lines.at(-1)).seq;
  const ts = new Date().toISOString();
  for (const ev of extra) lines.push(JSON.stringify({ seq: ++seq, ts, run_id: path.basename(runDir), ...ev }));
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), lines.join('\n') + '\n');
  fs.rmSync(path.join(runDir, 'summary.json'), { force: true });
  fs.rmSync(path.join(runDir, 'result.md'), { force: true });
  const beat = new Date(Date.now() - 60000).toISOString();
  fs.writeFileSync(path.join(runDir, 'owner.json'), JSON.stringify({ pid: DEAD_PID, host: os.hostname(), started_at: beat, heartbeat_at: beat }));
  fs.writeFileSync(ws.activeRun, JSON.stringify([{ runId: path.basename(runDir), workflow: 'fixture-resume', mock: true, project: null, title: null }]));
  return lines.length;
}

const indexOf = (events, pred) => {
  const i = events.findIndex(pred);
  assert.ok(i >= 0, 'cut point not found in the recorded log');
  return i;
};

const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], { cwd: dir, stdio: 'pipe' }).toString();

function gitFolder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orderly-stop-repo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, 'README.md'), 'start\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'chore: start');
  return dir;
}

test('the engine stopped in order in the middle of a developer\'s turn: the next start continues it with <previous_attempt>, its commits and its files not committed', async (t) => {
  // turns long enough to stop one in its middle
  const sc = scratch(t, { delayScale: '1' });
  const repo = gitFolder(t);
  const a = boot(sc);
  const ws = a.service.workspace();
  const { runId } = await a.api['run:start']({ file: 'fixture-restart-651.yaml', inputs: { repo }, mock: true });
  const runDir = path.join(ws.runs, runId);
  // stopped once the developer's turn of `work` ran a tool call
  await waitFor(() => {
    const sent = a.events.find((e) => e.type === 'session.message_sent' && e.step_id === 'work');
    return sent && a.events.some((e) => e.type === 'session.stream' && e.session_id === sent.session_id && e.item?.kind === 'tool_result');
  }, 'the developer\'s turn of work to be under way', 30000);
  a.service.shutdown();
  a.down = true;
  await waitFor(() => a.api['runs:active']().length === 0, 'the stopped run to leave');

  assert.equal(fs.existsSync(path.join(runDir, 'summary.json')), false, 'an orderly stop does not end the run');
  const stopped = readEvents(runDir);
  assert.equal(stopped.some((e) => e.type === 'workflow.finished'), false);
  assert.deepEqual(stopped.filter((e) => e.type === 'run.stopping').map((e) => e.by), ['restart']);
  assert.ok(JSON.parse(fs.readFileSync(ws.activeRun, 'utf8')).some((m) => m.runId === runId), 'the active-run mark stays for the next start');
  const kept = stopped.length;

  // what the developer had done when the engine stopped: a commit, and files changed and not committed
  fs.writeFileSync(path.join(repo, 'done.js'), 'module.exports = 1;\n');
  git(repo, 'add', 'done.js');
  git(repo, 'commit', '-q', '-m', 'feat: first half of the work');
  fs.writeFileSync(path.join(repo, 'README.md'), 'start\nchanged\n');
  fs.writeFileSync(path.join(repo, 'half.js'), 'module.exports = 2;\n');

  boot(sc);
  await waitFor(() => fs.existsSync(path.join(runDir, 'summary.json')), 'the recovered run to end', 30000);

  const after = readEvents(runDir).slice(kept);
  const recovered = after.find((e) => e.type === 'run.recovered');
  assert.equal(recovered?.step_id, 'work');
  assert.deepEqual(recovered.lost_turns.map((l) => l.step_id), ['work'], 'the turn the orderly stop cut is recorded as cut');
  const next = after.find((e) => e.type === 'session.message_sent' && e.step_id === 'work');
  assert.ok(next, 'the step that was cut runs its turn again');
  assert.match(next.prompt, /<previous_attempt>/, 'the agent is told what it had already begun');
  assert.match(next.prompt, /stopped in order/);
  assert.match(next.prompt, /Commits since the step began:\n- [0-9a-f]+ feat: first half of the work/);
  assert.match(next.prompt, /Files changed and not committed:\n[\s\S]*README\.md[\s\S]*half\.js/);
  assert.equal(after.filter((e) => e.type === 'session.attempt_stopped').length, 0, 'the stop already recorded the attempt: not twice');

  const summary = readSummary(runDir);
  assert.equal(summary.status, 'success');
  assert.deepEqual(visits(summary), { plan: 1, work: 1 });
});

test('a run stopped in order before its first step starts from the beginning by itself', async (t) => {
  const sc = scratch(t);
  const a = boot(sc);
  const victim = await runToEnd(a);
  const ws = a.service.workspace();
  a.service.shutdown();
  a.down = true;
  const before = readEvents(victim.runDir);
  leaveInterrupted(ws, victim.runDir, indexOf(before, (e) => e.type === 'step.started') - 1, [{ type: 'run.stopping', by: 'restart' }]);

  boot(sc);
  await waitFor(() => fs.existsSync(path.join(victim.runDir, 'summary.json')), 'the run with no step yet to be recovered and end', 10000);
  const summary = readSummary(victim.runDir);
  assert.equal(summary.status, 'success');
  assert.deepEqual(visits(summary), { plan: 1, approve: 1, work: 1 });
  assert.equal(readEvents(victim.runDir).find((e) => e.type === 'run.recovered')?.step_id, 'plan');
});

test('a run of Resume from step stopped in order before its first step stays interrupted: it never starts again from the first step', async (t) => {
  const sc = scratch(t);
  const a = boot(sc);
  const victim = await runToEnd(a);
  const ws = a.service.workspace();
  a.service.shutdown();
  a.down = true;
  const before = readEvents(victim.runDir);
  leaveInterrupted(ws, victim.runDir, indexOf(before, (e) => e.type === 'step.started') - 1, [{ type: 'run.stopping', by: 'restart' }]);
  // the run resumed another one at `work`, carrying `plan` and `approve` (what workflow.js recordStart writes)
  const lines = readEvents(victim.runDir).map((e) => (e.type === 'workflow.started'
    ? { ...e, resumed_from: { run_id: '20261211-180000-aaaaaaaa', step: 'work' }, carried_steps: { plan: { output: {}, visits: 1 }, approve: { output: { approved: true }, visits: 1 } } }
    : e));
  const log = lines.map((e) => JSON.stringify(e)).join('\n') + '\n';
  fs.writeFileSync(path.join(victim.runDir, 'events.jsonl'), log);

  const b = boot(sc);
  await sleep(1500);
  assert.equal(b.api['runs:active']().some((r) => r.runId === victim.runId), false, 'not recovered at its first step');
  assert.equal(fs.readFileSync(path.join(victim.runDir, 'events.jsonl'), 'utf8'), log, 'nothing was appended');
});

test('a run the owner stopped is not recovered, even when the app closed before its stop ended', async (t) => {
  const sc = scratch(t);
  const a = boot(sc);
  const victim = await runToEnd(a);
  const ws = a.service.workspace();
  a.service.shutdown();
  a.down = true;
  const before = readEvents(victim.runDir);
  leaveInterrupted(ws, victim.runDir, indexOf(before, (e) => e.type === 'session.message_sent' && e.step_id === 'work'), [{ type: 'run.stopping', by: 'owner' }]);
  const log = fs.readFileSync(path.join(victim.runDir, 'events.jsonl'), 'utf8');

  const b = boot(sc);
  await sleep(1500);
  assert.equal(b.api['runs:active']().some((r) => r.runId === victim.runId), false, 'a stop stays a stop');
  assert.equal(fs.readFileSync(path.join(victim.runDir, 'events.jsonl'), 'utf8'), log, 'nothing was appended');
});
