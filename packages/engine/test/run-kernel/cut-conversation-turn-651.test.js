// #651: the agent's first turn after the turn a stop or a crash cut (agentTurn's `cutTurn`, resume.js lostTurnNote)
// goes on in the provider conversation the cut turn ran in: its session takes that conversation, its turn is not
// its first (no <system> block, no handoff note: the conversation has them) and `cut_turn_continued` is logged.
// Never in a simulation. Seam: a WorkflowRun built and never started (as #644's tests), with a real machine
// (`simulated: false`) and `workingTurn` replaced by a fake provider: no CLI runs.
require('../../domains/run').useRunComposition(); // #499: these tests build runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');

const FIXTURE = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-cut-conversation-651 }
providers:
  claude: { type: claude-code, command: claude, args: ["-p"], resume_args: ["--resume", "{{ session_id }}"] }
agents:
  dev: { provider: claude, model: claude-opus-5-5, session: ephemeral, system_prompt: "You are the developer." }
steps:
  - id: develop
    agent: dev
    prompt: "Implement it."
`;

const CUT = () => ({ text: '<previous_attempt>\nit edited src/a.js\n</previous_attempt>', since: null, resume: { providerSessionId: 'claude-conv-1', provider: 'claude', account: null } });

function build(t, { simulated }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-conversation-651-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, FIXTURE);
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [] });
  fs.mkdirSync(run.runDir, { recursive: true });
  run.orchestrator = { id: 'orchestrator' };
  run.machine = { ...run.machine, simulated };
  run.ctx.steps.develop.visits = 1;
  // the developer worked in this run before: a fresh session would start from this note
  run.handoffNotes.set('dev', { text: 'NOTE OF THE EARLIER STEP', step: 'plan', visit: 1, path: null });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  const calls = [];
  run.workingTurn = async (call, turn, prompt) => {
    calls.push({ providerSessionId: call.session.providerSessionId, provider: call.session.provider, turn, prompt });
    return { text: 'done', usage: {}, costUsd: 0, context: { start: 0, peak: 0 }, tools: { subagents: 0, ran: 1, denials: 0 }, handoff: null };
  };
  return { run, events, calls };
}

test('the first turn after a cut one continues its conversation: its id, turn 2, no handoff note, logged', async (t) => {
  const { run, events, calls } = build(t, { simulated: false });
  const cutTurn = CUT();
  await run.agentTurn('dev', 'Implement it.', { stepId: 'develop', cutTurn });
  const [call] = calls;
  assert.equal(call.provider, 'claude');
  assert.equal(call.providerSessionId, 'claude-conv-1', 'the session takes the conversation the cut turn ran in');
  assert.equal(call.turn, 2, 'not the conversation\'s first turn');
  assert.doesNotMatch(call.prompt, /<handoff_note>/, 'the conversation already has what the note says');
  assert.doesNotMatch(call.prompt, /<system>/, 'the conversation already has its system prompt');
  const log = events.find((e) => e.type === 'log' && e.kind === 'cut_turn_continued');
  assert.equal(log?.agent, 'dev');
  assert.equal(log.step_id, 'develop');
  assert.match(log.message, /claude-conv-1/);
  assert.equal(cutTurn.used, true, 'decided once');

  // a later turn of the step (a retry, another agent turn) gets a session of its own
  await run.agentTurn('dev', 'Again.', { stepId: 'develop', cutTurn });
  assert.equal(calls[1].providerSessionId, null);
  assert.equal(calls[1].turn, 1);
  assert.equal(events.filter((e) => e.kind === 'cut_turn_continued').length, 1);
});

test('a simulation, or a turn with no cut one, starts a fresh session from the handoff note', async (t) => {
  const sim = build(t, { simulated: true });
  await sim.run.agentTurn('dev', 'Implement it.', { stepId: 'develop', cutTurn: CUT() });
  assert.equal(sim.calls[0].turn, 1);
  assert.equal(sim.calls[0].providerSessionId, null, 'a simulation never resumes a conversation');
  assert.match(sim.calls[0].prompt, /<handoff_note>\nNOTE OF THE EARLIER STEP/);
  assert.equal(sim.events.some((e) => e.kind === 'cut_turn_continued'), false);

  const real = build(t, { simulated: false });
  await real.run.agentTurn('dev', 'Implement it.', { stepId: 'develop' });
  assert.equal(real.calls[0].turn, 1);
  assert.equal(real.calls[0].providerSessionId, null);
  assert.match(real.calls[0].prompt, /<system>\nYou are the developer\./);
});
