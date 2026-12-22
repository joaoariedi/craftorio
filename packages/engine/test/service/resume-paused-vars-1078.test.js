// #1078: a paused run resumed goes on with its run variables (the `set:` of its transitions), as a recovered one
// does: a state recorded before the pause (the UI review that is due, a gate approved) is still there after it, also
// when the resumed run is paused again (its own log never set them). A resume from a chosen step starts with none:
// it never carries a gate's decision. Seam: the service's run:pause and runs:resume channels on a mock fixture.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeService } = require('./helpers');

const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: paused-vars }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: plan
    agent: a
    prompt: "plan the work"
    transitions:
      - when: "true"
        goto: approve
        set: { due: "the captures" }
  - id: approve
    type: human_approval
    message: "Proceed?"
  - id: work
    agent: a
    prompt: "due: {{ vars.due or 'nothing' }}."
`;
const DEADLINE_MS = 20000;

// starts (or resumes) a run and waits for its event of this type
async function until(service, type, start) {
  const seen = [];
  let on;
  let timer;
  const event = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}: ${seen.map((e) => e.type).join(', ')}`)), DEADLINE_MS);
    on = (ev) => {
      seen.push(ev);
      if (ev.type === type) resolve(ev);
    };
    service.events.on('run:event', on);
  });
  try {
    const started = await start();
    return { ...started, event: await event, seen };
  } finally {
    clearTimeout(timer);
    service.events.off('run:event', on);
  }
}

async function setup(t) {
  const { service, api } = makeService(t);
  fs.writeFileSync(path.join(service.workspace().workflows, 'paused-vars.yaml'), WORKFLOW);
  const atGate = (start) => until(service, 'approval.requested', start);
  const pause = async (runId) => {
    const { event } = await until(service, 'workflow.finished', async () => api['run:pause']({ runId }));
    assert.equal(event.status, 'paused');
  };
  // the owner approves; the prompt the last step was sent
  const workPrompt = async (runId, event) => {
    const { seen } = await until(service, 'workflow.finished', async () => api['approval:resolve']({ runId, id: event.approval_id, answer: true }));
    return seen.find((e) => e.type === 'session.message_sent' && e.step_id === 'work')?.prompt.match(/due: [^.]*/)?.[0];
  };
  const first = await atGate(() => api['run:start']({ file: 'paused-vars.yaml', inputs: {}, mock: true }));
  return { api, atGate, pause, workPrompt, first };
}

test('#1078 a paused run resumed, and paused and resumed again, keeps its variables', async (t) => {
  const { api, atGate, pause, workPrompt, first } = await setup(t);
  await pause(first.runId);
  const second = await atGate(() => api['runs:resume']({ runId: first.runId }));
  await pause(second.runId);
  const third = await atGate(() => api['runs:resume']({ runId: second.runId }));
  assert.equal(await workPrompt(third.runId, third.event), 'due: the captures');
});

test('#1078 a resume from a chosen step carries no variable', async (t) => {
  const { api, atGate, pause, workPrompt, first } = await setup(t);
  await pause(first.runId);
  const second = await atGate(() => api['runs:resume']({ runId: first.runId, step: 'approve' }));
  assert.equal(await workPrompt(second.runId, second.event), 'due: nothing');
});
