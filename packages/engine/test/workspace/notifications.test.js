const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runNotice, interruptedNotice, sessionNotice, productOwnerNotice, liveRoadmapNotice, shouldNotify, attentionSignal, promptLine, WaitDetector } = require('../../domains/workspace/notifications');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { createService } = require('../../service');

const RUN = { workflow: 'software-development', project: 'demo', mock: false };

test('a run notice names the workflow, the project and the new status', () => {
  const started = runNotice({ type: 'workflow.started', run_id: 'r1', workflow: 'software-development' }, RUN);
  assert.equal(started.title, 'Run started: software-development');
  assert.equal(started.body, 'Project: demo');
  assert.deepEqual(started.target, { runId: 'r1', workflow: 'software-development' });

  const gate = runNotice({ type: 'approval.requested', run_id: 'r1', step_id: 'human_review', message: 'Merge the PR?' }, RUN);
  assert.equal(gate.event, 'waiting');
  assert.equal(gate.title, 'Waiting for you: software-development');
  assert.equal(gate.body, 'Project: demo\nMerge the PR?');

  const ok = runNotice({ type: 'workflow.finished', run_id: 'r1', status: 'success', error: null }, RUN);
  assert.equal(ok.title, 'Run succeeded: software-development');
  assert.equal(ok.event, 'succeeded');

  const failed = runNotice({ type: 'workflow.finished', run_id: 'r1', status: 'failed', error: 'CI is red' }, { workflow: 'ai-arena', project: null, mock: true });
  assert.equal(failed.title, 'Run failed: ai-arena');
  assert.equal(failed.body, 'Project: none (simulation)\nCI is red');

  assert.equal(runNotice({ type: 'workflow.finished', run_id: 'r1', status: 'cancelled' }, RUN).title, 'Run cancelled: software-development');
  assert.equal(runNotice({ type: 'step.started', run_id: 'r1' }, RUN), null);
});

test('#312 an account switch and a run waiting for credits are notified with the agent, the accounts and the provider', () => {
  const sw = runNotice({ type: 'agent.account_switch', run_id: 'r1', agent: 'writer', step_id: 'write', provider: 'claude', from: 'Claude A', to: 'Claude B', reason: 'Claude AI usage limit reached', until: null }, RUN);
  assert.equal(sw.event, 'fallback');
  assert.equal(sw.title, 'Account switched: software-development');
  assert.equal(sw.body, 'Project: demo\nwriter moved to the account Claude B in write: Claude A hit its usage limit.');
  assert.deepEqual(sw.target, { runId: 'r1', workflow: 'software-development' });

  const wait = runNotice({ type: 'run.waiting_credits', run_id: 'r1', agent: 'writer', step_id: 'write', provider: 'claude', until: null }, RUN);
  assert.equal(wait.event, 'fallback');
  assert.equal(wait.title, 'Waiting for credits: software-development');
  assert.equal(wait.body, 'Project: demo\nNo claude account has credits left. The run waits: add or enable an account, or stop the run.');
});

// ---- #926: with Accounts v2 the notices say why, never the provider's own message -------------------------------
// accountNotice reads the new fields: agent.account_switch's choice_reason (why the new account was chosen) and
// run.waiting_credits's reason (why the run waits: notify.account_wait_title / notify.account_wait_body). The words come
// from run.account_reason.<code> and run.account_wait.<code> (an unknown code: .other). The tests read en.json at test
// time and check each literal part of the key's text (what is between its {placeholders}), so the wording is free.
const EN = () => JSON.parse(fs.readFileSync(path.join(__dirname, '../../../shared/i18n/en.json'), 'utf8'));
const RAW_926 = 'RAW-PROVIDER-926 You have hit your limit · resets 3pm';
const CHOICES_926 = ['below-threshold', 'unknown-quota', 'reserve', 'within-limits', 'next-in-turn', 'exclusive-use'];
const WAITS_926 = ['usage-limit', 'out-of-credits', 'account-limit', 'none-eligible', 'no-accounts'];
/** The literal parts of an en.json text (fails when the key is missing). */
function parts926(key) {
  const text = EN()[key];
  assert.equal(typeof text, 'string', `en.json has ${key}`);
  return text.split(/\{[^}]*\}/).map((p) => p.replace(/^[\s.,:;·—-]+|[\s.,:;·—-]+$/g, '')).filter((p) => p.length >= 3);
}
function says926(said, key) {
  const found = parts926(key);
  assert.ok(found.length > 0, `${key} has words`);
  for (const part of found) assert.ok(said.toLowerCase().includes(part.toLowerCase()), `"${said}" says ${key} ("${part}")`);
}
const switch926 = (choice) => runNotice({
  type: 'agent.account_switch', run_id: 'r1', agent: 'writer', step_id: 'write', provider: 'claude', from: 'Claude A', to: 'Claude B',
  from_id: 'acc-a', to_id: 'acc-b', reason: RAW_926, choice_reason: choice, until: '2026-12-01T15:00:00.000Z',
}, RUN);
const wait926 = (reason, more = {}) => runNotice({
  type: 'run.waiting_credits', run_id: 'r1', agent: 'writer', step_id: 'write', provider: 'claude', until: '2026-12-01T15:00:00.000Z',
  reason, next_attempt: '2026-12-01T15:00:00.000Z', ...more,
}, RUN);

for (const choice of CHOICES_926) {
  test(`#926 an account switch (Accounts v2) says why the new account was chosen: ${choice}`, () => {
    const n = switch926(choice);
    assert.equal(n.event, 'fallback');
    assert.deepEqual(n.target, { runId: 'r1', workflow: 'software-development' });
    for (const name of ['Claude A', 'Claude B', 'writer']) assert.ok(n.body.includes(name), `the body names ${name}: ${n.body}`);
    says926(n.body, `run.account_reason.${choice}`);
    for (const said of [n.title, n.body]) {
      assert.equal(said.includes(choice), false, `no raw code in "${said}"`);
      assert.equal(said.includes('RAW-PROVIDER-926'), false, `no provider message in "${said}"`);
    }
  });
}

test('#926 an account switch with an unknown choice code says the general reason, never the code', () => {
  const n = switch926('a-new-choice-926');
  says926(n.body, 'run.account_reason.other');
  assert.equal(`${n.title}\n${n.body}`.includes('a-new-choice-926'), false, n.body);
  assert.equal(`${n.title}\n${n.body}`.includes('RAW-PROVIDER-926'), false, n.body);
});

for (const reason of WAITS_926) {
  test(`#926 a run waiting for an account (Accounts v2) says why it waits: ${reason}`, () => {
    const n = wait926(reason);
    assert.equal(n.event, 'fallback');
    assert.deepEqual(n.target, { runId: 'r1', workflow: 'software-development' });
    assert.ok(n.title.includes('software-development'), n.title);
    says926(n.title, 'notify.account_wait_title');
    says926(n.body, 'notify.account_wait_body');
    says926(n.body, `run.account_wait.${reason}`);
    // not today's "No claude account has credits left" (flag off, #312)
    assert.equal(/credits left/i.test(n.body), false, n.body);
    for (const said of [n.title, n.body]) {
      assert.equal(said.includes(reason), false, `no raw code in "${said}"`);
      assert.equal(said.includes('RAW-PROVIDER-926'), false, `no provider message in "${said}"`);
    }
  });
}

test('#926 a wait with an unknown reason code says the general reason, never the code', () => {
  const n = wait926('a-new-wait-926');
  says926(n.body, 'notify.account_wait_body');
  says926(n.body, 'run.account_wait.other');
  assert.equal(`${n.title}\n${n.body}`.includes('a-new-wait-926'), false, n.body);
});

test('#926 a wait from exclusive use or with a limited account says its reason and never quotes the provider', () => {
  const n = wait926('usage-limit', { exclusive_use: 'acc-a', limited_until: '2026-12-01T18:00:00.000Z', message: RAW_926 });
  says926(n.body, 'run.account_wait.usage-limit');
  assert.equal(`${n.title}\n${n.body}`.includes('RAW-PROVIDER-926'), false, n.body);
  assert.equal(/credits left/i.test(n.body), false, n.body);
});

test('#926 a wait without a reason (Accounts v2 off) keeps today\'s notice', () => {
  const n = runNotice({ type: 'run.waiting_credits', run_id: 'r1', agent: 'writer', step_id: 'write', provider: 'claude', until: null }, RUN);
  assert.equal(n.title, 'Waiting for credits: software-development');
  assert.equal(n.body, 'Project: demo\nNo claude account has credits left. The run waits: add or enable an account, or stop the run.');
});

test('a run\'s display title (#84) is shown with its workflow; without one the workflow alone is used', () => {
  const titled = { ...RUN, title: 'Notifications, 2nd try after conflict' };
  const started = runNotice({ type: 'workflow.started', run_id: 'r1', workflow: 'software-development' }, titled);
  assert.equal(started.title, 'Run started: Notifications, 2nd try after conflict (software-development)');
  const gate = runNotice({ type: 'approval.requested', run_id: 'r1', step_id: 'human_review' }, titled);
  assert.equal(gate.title, 'Waiting for you: Notifications, 2nd try after conflict (software-development)');

  const interrupted = interruptedNotice({ runId: 'r1', workflow: 'software-development', project: 'demo', mock: false, title: 'Notifications' });
  assert.equal(interrupted.title, 'Run interrupted: Notifications (software-development)');
  const noTitle = interruptedNotice({ runId: 'r1', workflow: 'software-development', project: 'demo', mock: false });
  assert.equal(noTitle.title, 'Run interrupted: software-development');
});

// #226: with the phone pairing on, the gate's notice carries the link to that gate's page
// (packages/engine/domains/workspace/mobile-gates.js gateLink, a signed link for that gate only; test/mobile-gates.test.js).
test('#226 a gate notice carries the link to that gate\'s mobile page; other notices and no linker: no url', () => {
  const asked = [];
  const gateLink = (runId, approvalId) => { asked.push([runId, approvalId]); return `http://127.0.0.1:7400/gates/${runId}/${approvalId}?t=signed`; };
  const gate = runNotice({ type: 'approval.requested', run_id: 'r1', approval_id: 'a2', step_id: 'human_review', message: 'Merge the PR?' }, RUN, { gateLink });
  assert.equal(gate.event, 'waiting');
  assert.equal(gate.url, 'http://127.0.0.1:7400/gates/r1/a2?t=signed');
  assert.deepEqual(asked, [['r1', 'a2']]);
  assert.equal(runNotice({ type: 'workflow.started', run_id: 'r1' }, RUN, { gateLink }).url, undefined);
  assert.equal(runNotice({ type: 'approval.requested', run_id: 'r1', approval_id: 'a2' }, RUN).url, undefined);
});

test('notices respect the per-kind setting and what the focused window shows', () => {
  const gate = runNotice({ type: 'approval.requested', run_id: 'r1', message: 'ok?' }, RUN);
  const started = runNotice({ type: 'workflow.started', run_id: 'r1' }, RUN);
  const session = sessionNotice('t3', { title: 'fix the tests' });

  assert.equal(shouldNotify(gate, { settings: {}, context: null }), true);
  assert.equal(shouldNotify(gate, { settings: { notifyRuns: false }, context: null }), false);
  assert.equal(shouldNotify(session, { settings: { notifyRuns: false }, context: null }), true);
  assert.equal(shouldNotify(session, { settings: { notifySessions: false }, context: null }), false);

  // focused on the same run / terminal: nothing; on something else: shown
  assert.equal(shouldNotify(gate, { context: { focused: true, runId: 'r1' } }), false);
  assert.equal(shouldNotify(gate, { context: { focused: true, runId: 'r2' } }), true);
  assert.equal(shouldNotify(gate, { context: { focused: false, runId: 'r1' } }), true);
  assert.equal(shouldNotify(session, { context: { focused: true, terminalId: 't3' } }), false);
  assert.equal(shouldNotify(session, { context: { focused: true, terminalId: 't4' } }), true);
  // a run starting while the focused window shows another run (or none) is announced; not when it shows that run
  assert.equal(shouldNotify(started, { context: { focused: true, runId: 'r0' } }), true);
  assert.equal(shouldNotify(started, { context: { focused: true, runId: null } }), true);
  assert.equal(shouldNotify(started, { context: { focused: true, runId: 'r1' } }), false);
  assert.equal(shouldNotify(null, {}), false);
});

// ---- Live roadmap (#164): its notice opens the Roadmap screen (#254), not the Backlog -----------

test('liveRoadmapNotice: names the project and the refill, and its click opens the project\'s Roadmap screen', () => {
  const n = liveRoadmapNotice({ project: { id: 'demo', name: 'Demo' }, refill: { status: 'added', added: 2, message: 'Two stages added.' } });
  assert.equal(n.title, 'Live roadmap: +2 stages: Demo');
  assert.equal(n.body, 'Two stages added.');
  assert.deepEqual(n.target, { view: 'roadmap', projectId: 'demo' });
  assert.deepEqual(liveRoadmapNotice({ refill: { status: 'budget' } }).target, { view: 'roadmap', projectId: null });
});

// ---- Product Owner (#149): a notice for an answer the owner has not seen yet -------------------

test('productOwnerNotice: names the project, previews a draft\'s title when the answer drafted an issue, else the answer\'s own text; an error gets its own title', () => {
  const ok = productOwnerNotice({ project: { id: 'demo', name: 'Demo' }, message: { text: 'Here is the plan.', mode: 'plan' } });
  assert.equal(ok.kind, 'po');
  assert.equal(ok.event, 'answered');
  assert.equal(ok.title, 'The Product Owner answered: Demo');
  assert.equal(ok.body, 'Here is the plan.');
  assert.deepEqual(ok.target, { view: 'backlog', projectId: 'demo', openPO: true });

  const draft = productOwnerNotice({ project: { id: 'demo' }, message: { mode: 'issue', issue: { draft: { title: 'Fix the crash' } } } });
  assert.equal(draft.body, 'Draft: Fix the crash');

  const failed = productOwnerNotice({ project: { id: 'demo' }, message: { error: true, text: 'Budget exceeded' } });
  assert.equal(failed.event, 'failed');
  assert.equal(failed.title, 'The Product Owner could not answer: demo');
});

test('shouldNotify: a po notice stays quiet while the window shows that project\'s Product Owner drawer, but is shown for any other project, no project, or while unfocused', () => {
  const notice = productOwnerNotice({ project: { id: 'demo' }, message: { text: 'ok' } });
  assert.equal(shouldNotify(notice, { context: { focused: true, poProjectId: 'demo' } }), false);
  assert.equal(shouldNotify(notice, { context: { focused: true, poProjectId: 'other' } }), true);
  assert.equal(shouldNotify(notice, { context: { focused: true, poProjectId: null } }), true);
  assert.equal(shouldNotify(notice, { context: { focused: false, poProjectId: 'demo' } }), true);
  assert.equal(shouldNotify(notice, { settings: { notifyPO: false }, context: null }), false);
});

test('spots the attention signals CLIs write to a terminal', () => {
  assert.deepEqual(attentionSignal('\x1b]9;Claude needs your permission to use Bash\x07'), { message: 'Claude needs your permission to use Bash' });
  assert.deepEqual(attentionSignal('x\x1b]777;notify;Codex;Approval requested\x1b\\y'), { message: 'Codex: Approval requested' });
  assert.deepEqual(attentionSignal('done\x07'), { message: '' });
  // a progress bar (OSC 9;4), a window title (OSC 0) and plain text are not
  assert.equal(attentionSignal('\x1b]9;4;1;50\x07'), null);
  assert.equal(attentionSignal('\x1b]0;my title\x07working…'), null);
  assert.equal(attentionSignal('héllo ✓'), null);
});

// A detector on fake timers; returns it with the list of notices it raised.
function detector(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fired = [];
  const d = new WaitDetector({ idleMs: 8000, onWaiting: (id, info, message) => fired.push({ id, title: info.title, message }) });
  d.watch('t1', { title: 'fix the tests' });
  return { d, fired };
}

test('finds the prompt-like line a CLI leaves at the end of its output', () => {
  // Claude's permission prompt, drawn with cursor moves and colors
  const claude = '\x1b[2K\x1b[1G\x1b[1mBash command\x1b[22m\x1b[3;1H  npm test\x1b[5;1H Do you want to proceed?\x1b[6;1H\x1b[36m❯ 1. Yes\x1b[39m\r\n  2. No';
  assert.equal(promptLine(claude), '❯ 1. Yes');
  assert.equal(promptLine('Apply this change? [y/N] '), 'Apply this change? [y/N]');
  assert.equal(promptLine('Which database should I use?\r\n'), 'Which database should I use?');
  assert.equal(promptLine('Done. Tests pass.\r\n╭────╮\r\n│ >  │\r\n╰────╯\r\n  ? for shortcuts'), '? for shortcuts');
  assert.equal(promptLine('I fixed it.\r\n› '), '›');
  assert.equal(promptLine('Press Enter to continue'), 'Press Enter to continue');
  // still working, or just output: not a prompt
  assert.equal(promptLine('Which file?\r\n✻ Running npm test… (12s · esc to interrupt)'), null);
  assert.equal(promptLine('> npm test\r\n  PASS src/a.test.js\r\n  compiling…'), null);
  assert.equal(promptLine(''), null);
});

test('a CLI that goes quiet at a prompt after the user typed is waiting, once per answer', (t) => {
  const { d, fired } = detector(t);
  d.output('t1', 'Do you trust this folder? (y/n)');
  t.mock.timers.tick(20000);
  assert.deepEqual(fired, [], 'nothing before the user typed');

  d.input('t1');
  d.output('t1', 'thinking ⠋');
  t.mock.timers.tick(5000);
  d.output('t1', 'thinking ⠙'); // still working: the spinner keeps writing
  t.mock.timers.tick(5000);
  d.output('t1', '\r\nShould I also update the README?\r\n');
  t.mock.timers.tick(7000);
  assert.deepEqual(fired, []);
  t.mock.timers.tick(1000);
  assert.deepEqual(fired, [{ id: 't1', title: 'fix the tests', message: 'Should I also update the README?' }]);

  d.output('t1', 'redraw after a resize');
  t.mock.timers.tick(20000);
  assert.equal(fired.length, 1, 'not again until the user answers');

  d.input('t1');
  d.output('t1', '\x1b]9;Permission needed\x07');
  assert.deepEqual(fired[1], { id: 't1', title: 'fix the tests', message: 'Permission needed' });
});

test('a CLI that goes quiet with no prompt, like a silent tool call, is still working', (t) => {
  const { d, fired } = detector(t);
  d.input('t1');
  d.output('t1', 'Running the test suite\r\n  npm test\r\n');
  t.mock.timers.tick(60000);
  assert.deepEqual(fired, []);
  // the tool call ends and the CLI shows its empty input box: now it waits
  d.output('t1', 'All 42 tests pass.\r\n│ > │\r\n');
  t.mock.timers.tick(8000);
  assert.deepEqual(fired, [{ id: 't1', title: 'fix the tests', message: '' }]);
});

test('a closed terminal raises nothing', (t) => {
  const { d, fired } = detector(t);
  d.input('t1');
  d.output('t1', 'working');
  d.close('t1');
  t.mock.timers.tick(20000);
  d.output('t1', 'late output');
  d.input('unknown');
  assert.deepEqual(fired, []);
});

// ---- through the service ------------------------------------------------------------------
const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-notify
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "do the work"
  - id: review
    type: human_approval
    message: "Accept the work?"
`;

function makeService(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-ws-'));
  process.env.CRAFTORIO_SIMULATION_ONLY = '1'; // tests never call real models
  const service = createService({ host: { trashItem: async () => {}, appVersion: '0', isPackaged: false } });
  // shutdown first (closes the index.db handle): rmSync right after would otherwise find it still
  // open and fail with EPERM on Windows. node:test runs t.after hooks in registration order.
  t.after(() => service.shutdown());
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  service.setWorkspace(setupWorkspace(dir, { persist: false }));
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-notify.yaml'), WORKFLOW);
  const shown = [];
  service.events.on('notify', (n) => shown.push(n));
  return { service, api: service.api, shown };
}

// Runs the fixture workflow to its end, approving its gate.
function runToEnd(service, api) {
  const finished = new Promise((resolve) => service.events.on('run:event', (ev) => {
    if (ev.type === 'approval.requested') setImmediate(() => api['approval:resolve']({ id: ev.approval_id, answer: true }));
    if (ev.type === 'workflow.finished') setImmediate(resolve);
  }));
  return api['run:start']({ file: 'fixture-notify.yaml', inputs: {}, mock: true }).then(async (r) => { await finished; return r; });
}

test('the service notifies a run starting, waiting at its gate and succeeding', async (t) => {
  const { service, api, shown } = makeService(t);
  const { runId } = await runToEnd(service, api);
  assert.deepEqual(shown.map((n) => n.title), ['Run started: fixture-notify', 'Waiting for you: fixture-notify', 'Run succeeded: fixture-notify']);
  assert.ok(shown.every((n) => n.kind === 'run' && n.target.runId === runId));
  assert.equal(shown[1].body, 'Project: none (simulation)\nAccept the work?');
  // the run ended: nothing left to report at the next start
  assert.equal(service.notifyInterruptedRun(), null);
});

test('the service stays quiet when run notifications are off, or about the run the focused window shows', async (t) => {
  const { service, api, shown } = makeService(t);
  api['settings:set']({ notifyRuns: false });
  await runToEnd(service, api);
  assert.deepEqual(shown, []);

  api['settings:set']({ notifyRuns: true });
  let focusedOn = null;
  service.events.on('run:event', (ev) => {
    if (ev.type === 'workflow.started' && !focusedOn) { focusedOn = ev.run_id; service.notifications['notify:context']({ focused: true, runId: ev.run_id }); }
  });
  await runToEnd(service, api);
  assert.deepEqual(shown, []);
});

test('a run that died with the app is notified as interrupted at the next start', async (t) => {
  const { service, api, shown } = makeService(t);
  const ws = service.workspace();
  const { runId } = await runToEnd(service, api);
  shown.length = 0;
  // the app closed in the middle of this run: no summary, its marker still there
  fs.rmSync(path.join(ws.runs, runId, 'summary.json'));
  fs.writeFileSync(ws.activeRun, JSON.stringify({ runId, workflow: 'fixture-notify', project: null, mock: true }));

  const notice = service.notifyInterruptedRun();
  assert.equal(notice.title, 'Run interrupted: fixture-notify');
  assert.deepEqual(shown.map((n) => n.title), ['Run interrupted: fixture-notify']);
  assert.equal(fs.existsSync(ws.activeRun), false);
  assert.equal(service.notifyInterruptedRun(), null, 'only once');
});

test('concurrent runs that died with the app are each notified as interrupted', async (t) => {
  const { service, api, shown } = makeService(t);
  const ws = service.workspace();
  const a = await runToEnd(service, api);
  const b = await runToEnd(service, api);
  shown.length = 0;
  for (const r of [a, b]) fs.rmSync(path.join(ws.runs, r.runId, 'summary.json'));
  fs.writeFileSync(ws.activeRun, JSON.stringify([a, b].map((r) => ({ runId: r.runId, workflow: 'fixture-notify', project: null, mock: true }))));

  assert.equal(service.notifyInterruptedRun().target.runId, a.runId);
  assert.deepEqual(shown.map((n) => n.target.runId), [a.runId, b.runId]);
  assert.equal(fs.existsSync(ws.activeRun), false);
});
