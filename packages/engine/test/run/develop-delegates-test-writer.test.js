// #1128: the developer's question hands a file it may not edit to the test writer. An `ask_human` step that
// declares `delegation: { test_writer, then, blocked, when }` gets the engine's reserved choice on its question's
// gate (the agent's own hand-off options dropped); the owner picking it starts the test writer's step with the
// question, the paths and the owner's text, its commit goes to `then` (the rule checks) and the developer does not
// run before. A second request in the same check round, a target that is off, or a test writer that commits
// nothing opens the impediment gate on the asking step. Ordinary answers keep #567's path. Simulated: scripted
// agent answers (sendToAgent) and rule check results (runCheckStep), no model call, no command.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun, loadWorkflow } = require('../../engine/workflow');
const { stepOutputSchema } = require('../../engine/run/outputs');
const { DELEGATE_CHOICE } = require('../../engine/run/delegation');
const root = path.join(__dirname, '..', '..', '..', '..');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = process.env.CRAFTORIO_MOCK_DELAY_SCALE || '0.05';
process.env.CRAFTORIO_SIMULATION_ONLY = '1';

function writeTmp(t, yaml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delegation-1128-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, yaml);
  return { dir, file };
}

// The feature workflow's shape around develop: the test writer first, develop, the rule checks (two returns,
// then check_failed), the review. `delegation` replaces develop's field ('' leaves it out).
function wf({ delegation = '    delegation: { test_writer: acceptance_tests, then: rule_check, blocked: check_failed, when: "inputs.tw == \'on\'" }\n', askHuman = 'ask_human: true' } = {}) {
  return `
apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-delegation }
inputs:
  tw: { type: string, default: "on" }
agents:
  developer: { provider: claude, model: m, session: ephemeral }
  test_writer: { provider: claude, model: m, session: ephemeral }
  reviewer: { provider: claude, model: m, session: ephemeral }
steps:
  - id: acceptance_tests
    agent: test_writer
    prompt: "{% if delegation %}DELEGATED from {{ delegation.from }}: {{ delegation.question }} | paths: {{ delegation.paths | join(', ') }} | owner: {{ delegation.owner }}{% else %}write the acceptance tests{% endif %}"
    output_schema:
      type: object
      required: [committed]
      properties:
        committed: { type: boolean }
        tests_added: { type: array, items: { type: string } }
        summary: { type: string }
    transitions:
      - { when: "true", goto: develop }
  - id: develop
    agent: developer
    ${askHuman}
${delegation}    prompt: "develop{% if previous_step == 'rule_check' %} (the rule checks fail){% endif %}"
    output_schema:
      type: object
      required: [committed]
      properties:
        committed: { type: boolean }
        left_out: { type: array, items: { type: string } }
    transitions:
      - { when: "output.left_out and output.left_out | length", goto: requirements_left_out }
      - { when: "output.committed", goto: rule_check }
      - { when: "true", goto: develop, max_visits: 6 }
  - id: rule_check
    type: check
    command: "npm run check"
    transitions:
      - when: "output.status == 'fail' and (vars.check_returns or 0) | int < 2"
        goto: develop
        set: { check_returns: "{{ (vars.check_returns or 0) | int + 1 }}" }
      - { when: "output.status == 'fail'", goto: check_failed }
      - when: "true"
        goto: review
        set: { check_returns: "0" }
  - id: check_failed
    type: human_approval
    message: "The rule checks still fail."
    choices:
      - { id: continue, label: Continue }
      - { id: stop, label: Stop }
    transitions:
      - { when: "choice == 'stop'", goto: end, status: failed }
      - { when: "true", goto: review }
  - id: requirements_left_out
    type: human_approval
    message: "Requirements left out."
    transitions:
      - { when: approved, goto: review }
      - { when: "true", goto: end, status: failed }
  - id: review
    agent: reviewer
    prompt: "review"
`;
}

// The question of #930 + #931 (seq 1066): a line of e2e-suites.json the screen-modules check needs, with the
// developer's own options `allow` and `test-writer`
const QUESTION = {
  question: 'The screen-modules check needs packages/ui-kit/views/settings/settings-experimental* back in the settings-agents suite of e2e-suites.json, which I may not edit. Allow me, or let the test writer add it?',
  options: [{ id: 'allow', label: 'Allow me to edit e2e-suites.json' }, { id: 'test-writer', label: 'Let the test writer add the line' }],
  default: 'test-writer',
};
const FAIL = { status: 'fail', message: 'screen-modules: e2e-suites.json settings-agents lacks packages/ui-kit/views/settings/settings-experimental*' };
const PASS = { status: 'pass', message: 'all rule checks pass' };
const FIRST_TESTS = { committed: true, tests_added: ['test/settings.test.js'], summary: 'tests first' };

// Scripted agents and rule checks; returns each agent's prompts and options, in order
function script(r, agents, checks) {
  const calls = {};
  r.sendToAgent = async (agent, prompt, opts) => {
    (calls[agent] ??= []).push({ prompt, opts });
    const queue = agents[agent] || [];
    const out = queue.length ? queue.shift() : {};
    return { text: '```json\n' + JSON.stringify(out) + '\n```' };
  };
  r.runCheckStep = async () => checks.shift() || PASS;
  return calls;
}

// Runs to the end; answer(ev) → [answer, feedback] for each gate
async function run(r, answer) {
  const events = [];
  r.on('event', (e) => {
    events.push(e);
    if (e.type === 'approval.requested') {
      const [a, fb] = answer(e, events);
      setImmediate(() => r.resolveApproval(e.approval_id, a, 'user', fb));
    }
  });
  await r.start();
  return { events, finished: events.find((e) => e.type === 'workflow.finished') };
}

function makeRun(t, yaml, opts = {}) {
  const { dir, file } = writeTmp(t, yaml);
  return new WorkflowRun({ file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs'), ...opts });
}

const transitions = (events) => events.filter((e) => e.type === 'step.transition').map((e) => `${e.from}>${e.to}`);
const starts = (events) => events.filter((e) => e.type === 'step.started').map((e) => e.step_id);
const gatesOn = (events, id) => events.filter((e) => e.type === 'approval.requested' && e.step_id === id);

// ---- the regression sequence ------------------------------------------------------------------------

test('#1128 the owner hands the question to the test writer: acceptance_tests runs, the rule checks pass on its commit, the review follows, no extra develop turn', async (t) => {
  const r = makeRun(t, wf());
  const calls = script(r, {
    test_writer: [FIRST_TESTS, { committed: true, commit: 'abc1234', summary: 'added the line to e2e-suites.json' }],
    developer: [{ committed: true }, { committed: false, needs_human: QUESTION }],
    reviewer: [{}],
  }, [FAIL, PASS]);
  const { events, finished } = await run(r, (e) => (e.step_id === 'develop' ? [DELEGATE_CHOICE, 'Add only that line.'] : [true, '']));
  assert.equal(finished.status, 'success', finished.error);

  const [gate] = gatesOn(events, 'develop');
  const ids = gate.choices.map((c) => c.id);
  assert.equal(ids[0], DELEGATE_CHOICE, 'the engine\'s own choice comes first');
  assert.ok(ids.includes('allow'), 'an ordinary option stays');
  assert.ok(!ids.includes('test-writer'), 'the agent\'s own hand-off option is dropped');
  assert.notEqual(gate.default, DELEGATE_CHOICE, 'the hand-off is never the default an auto-approve takes');

  const seq = transitions(events);
  assert.ok(seq.includes('develop>acceptance_tests'), seq.join(' '));
  assert.ok(seq.includes('acceptance_tests>rule_check'), seq.join(' '));
  assert.ok(!seq.includes('develop>develop'), 'no develop rerun');
  assert.ok(!starts(events).includes('requirements_left_out'));
  assert.ok(starts(events).includes('review'));
  // develop ran twice (its commit, its question); the test writer's delegated turn came right after the answer
  assert.equal(calls.developer.length, 2);
  const at = starts(events);
  const handoff = at.lastIndexOf('acceptance_tests');
  assert.deepEqual(at.slice(handoff), ['acceptance_tests', 'rule_check', 'review']);

  const prompt = calls.test_writer[1].prompt;
  assert.match(prompt, /DELEGATED from develop/);
  assert.match(prompt, /settings-experimental/);
  assert.match(prompt, /owner: Add only that line\./);
  assert.equal(calls.test_writer[1].opts.editsCode, false, 'the delegated turn may not edit production code');
  assert.notEqual(calls.test_writer[0].opts.editsCode, false, 'its usual turn keeps the step\'s own rule');
  // the test writer's usual output stays for the templates (tests_added: the developer's protect_files list)
  assert.deepEqual(r.ctx.steps.acceptance_tests.output.tests_added, ['test/settings.test.js']);
});

test('#1128 needs_human.delegate asks for the hand-off with no option of the agent; paths reach the test writer', async (t) => {
  const r = makeRun(t, wf());
  const q = { question: 'The check needs a line in e2e-suites.json.', delegate: 'test_writer', paths: ['e2e-suites.json', '../etc/passwd'] };
  const calls = script(r, {
    test_writer: [FIRST_TESTS, { committed: true }],
    developer: [{ committed: true }, { committed: false, needs_human: q }],
    reviewer: [{}],
  }, [FAIL, PASS]);
  const { events, finished } = await run(r, (e) => (e.step_id === 'develop' ? [DELEGATE_CHOICE, ''] : [true, '']));
  assert.equal(finished.status, 'success', finished.error);
  assert.deepEqual(gatesOn(events, 'develop')[0].choices.map((c) => c.id), [DELEGATE_CHOICE, 'answer']);
  assert.match(calls.test_writer[1].prompt, /paths: e2e-suites\.json \|/, 'a path with .. is dropped');
});

// ---- ordinary answers --------------------------------------------------------------------------------

test('#1128 an ordinary option or free text at the same gate reruns develop with human_answer, as #567', async (t) => {
  const r = makeRun(t, wf());
  const calls = script(r, {
    test_writer: [FIRST_TESTS],
    developer: [{ committed: true }, { committed: false, needs_human: QUESTION }, { committed: true }],
    reviewer: [{}],
  }, [FAIL, PASS]);
  const { events, finished } = await run(r, (e) => (e.step_id === 'develop' ? ['allow', 'test-writer'] : [true, '']));
  assert.equal(finished.status, 'success', finished.error);
  assert.ok(transitions(events).includes('develop>develop'));
  assert.equal(calls.test_writer.length, 1, 'feedback text naming the test writer never routes the run');
  assert.match(calls.developer[2].prompt, /The owner answered your question .*: allow/);
});

test('#1128 a yes answer (auto-approve) takes the agent\'s default, never the hand-off', async (t) => {
  const r = makeRun(t, wf());
  const q = { ...QUESTION, default: DELEGATE_CHOICE };
  const calls = script(r, {
    test_writer: [FIRST_TESTS],
    developer: [{ committed: true }, { committed: false, needs_human: q }, { committed: true }],
    reviewer: [{}],
  }, [FAIL, PASS]);
  const { finished } = await run(r, () => [true, '']);
  assert.equal(finished.status, 'success', finished.error);
  assert.equal(calls.test_writer.length, 1);
  assert.equal(calls.developer.length, 3);
});

test('#1128 without a declared delegation the agent\'s test-writer option is an ordinary one', async (t) => {
  const r = makeRun(t, wf({ delegation: '' }));
  const calls = script(r, {
    test_writer: [FIRST_TESTS],
    developer: [{ committed: true }, { committed: false, needs_human: QUESTION }, { committed: true }],
    reviewer: [{}],
  }, [FAIL, PASS]);
  const { events, finished } = await run(r, (e) => (e.step_id === 'develop' ? ['test-writer', ''] : [true, '']));
  assert.equal(finished.status, 'success', finished.error);
  assert.deepEqual(gatesOn(events, 'develop')[0].choices.map((c) => c.id), ['allow', 'test-writer']);
  assert.equal(calls.test_writer.length, 1);
  assert.ok(transitions(events).includes('develop>develop'));
});

// ---- the impediment -------------------------------------------------------------------------------------

test('#1128 a second hand-off request in the same check round opens the impediment gate; Show the check goes to check_failed', async (t) => {
  const r = makeRun(t, wf());
  const calls = script(r, {
    test_writer: [FIRST_TESTS, { committed: true }],
    developer: [{ committed: true }, { committed: false, needs_human: QUESTION }, { committed: false, needs_human: QUESTION }],
    reviewer: [{}],
  }, [FAIL, FAIL]);
  const { events, finished } = await run(r, (e) => {
    if (e.step_id !== 'develop') return ['continue', ''];
    return e.choices.some((c) => c.id === DELEGATE_CHOICE) ? [DELEGATE_CHOICE, ''] : ['check', ''];
  });
  assert.equal(finished.status, 'success', finished.error);
  const [first, second] = gatesOn(events, 'develop');
  assert.equal(first.choices[0].id, DELEGATE_CHOICE);
  assert.deepEqual(second.choices.map((c) => c.id), ['check', 'agent', 'stop']);
  assert.match(second.message, /already took one request in this check round/);
  assert.equal(calls.test_writer.length, 2, 'one hand-off only');
  assert.ok(transitions(events).includes('develop>check_failed'));
  assert.ok(events.some((e) => e.type === 'log' && e.kind === 'delegation_blocked'));
});

test('#1128 a pass of the rule checks ends the round: a later request may hand over again', async (t) => {
  const r = makeRun(t, wf());
  r.ctx.steps.develop.delegated = true;
  r.noteDelegationRound({ id: 'rule_check' }, FAIL);
  assert.equal(r.ctx.steps.develop.delegated, true);
  r.noteDelegationRound({ id: 'rule_check' }, PASS);
  assert.equal(r.ctx.steps.develop.delegated, false);
});

test('#1128 the test writer commits nothing: the impediment gate says why; answering the developer reruns it with the reason', async (t) => {
  const r = makeRun(t, wf());
  const calls = script(r, {
    test_writer: [FIRST_TESTS, { committed: false, summary: 'the suite budget forbids that line' }],
    developer: [{ committed: true }, { committed: false, needs_human: QUESTION }, { committed: true }],
    reviewer: [{}],
  }, [FAIL, PASS]);
  const { events, finished } = await run(r, (e) => {
    if (e.choices?.some((c) => c.id === DELEGATE_CHOICE)) return [DELEGATE_CHOICE, ''];
    return e.step_id === 'develop' ? ['agent', 'Split the suite instead.'] : [true, ''];
  });
  assert.equal(finished.status, 'success', finished.error);
  const blocked = gatesOn(events, 'develop')[1];
  assert.match(blocked.message, /made no commit/);
  assert.match(blocked.message, /suite budget forbids/);
  assert.ok(transitions(events).includes('acceptance_tests>develop'));
  assert.match(calls.developer[2].prompt, /cannot happen: .*made no commit/);
  assert.match(calls.developer[2].prompt, /Split the suite instead\./);
  assert.ok(!transitions(events).includes('acceptance_tests>rule_check'));
});

test('#1128 a target that is off in this run: the impediment gate opens without a test writer turn; Stop ends the run', async (t) => {
  const r = makeRun(t, wf(), { inputs: { tw: 'off' } });
  const calls = script(r, {
    test_writer: [FIRST_TESTS],
    developer: [{ committed: true }, { committed: false, needs_human: QUESTION }],
  }, [FAIL]);
  const { events, finished } = await run(r, (e) => (e.step_id === 'develop' ? ['stop', ''] : [true, '']));
  assert.equal(finished.status, 'failed');
  const [gate] = gatesOn(events, 'develop');
  assert.ok(!gate.choices.some((c) => c.id === DELEGATE_CHOICE));
  assert.match(gate.message, /does not run in this run/);
  assert.equal(calls.test_writer.length, 1);
});

test('#1128 the supervisor on call never picks the hand-off', async () => {
  const r = Object.create(WorkflowRun.prototype);
  const step = { id: 'develop', agent: 'developer', ask_human: true, delegation: { test_writer: 'acceptance_tests', then: 'rule_check' } };
  const st = { visits: 1, iteration: 1, asks: 0 };
  let asked = false;
  Object.assign(r, {
    emitEvent() {},
    superviseQuestion: async () => ({ question: 'q', choice: 'test-writer', label: null, feedback: '', default: 'test-writer', by: 'supervisor' }),
    askDelegation: async () => { asked = true; return 'acceptance_tests'; },
  });
  const next = await r.agentQuestion(step, st, { needs_human: QUESTION }, Date.now());
  assert.equal(next, 'develop');
  assert.equal(asked, false);
  assert.equal(st.humanAnswer.by, 'supervisor');
});

// ---- the field, the schema and the bundled workflow ------------------------------------------------------

test('#1128 loadWorkflow: delegation names an existing test-writer step, a then step and a gate, on an ask_human step', (t) => {
  assert.doesNotThrow(() => loadWorkflow(writeTmp(t, wf()).file));
  const bad = (delegation) => () => loadWorkflow(writeTmp(t, wf({ delegation: `    delegation: ${delegation}\n` })).file);
  assert.throws(bad('{ test_writer: nowhere, then: rule_check }'), /delegation\.test_writer names the step "nowhere"/);
  assert.throws(bad('{ test_writer: develop, then: rule_check }'), /another single-agent step/);
  assert.throws(bad('{ test_writer: acceptance_tests, then: nowhere }'), /delegation\.then/);
  assert.throws(bad('{ test_writer: acceptance_tests, then: rule_check, blocked: review }'), /delegation\.blocked must name a gate/);
  assert.throws(bad('{ test_writer: acceptance_tests, then: rule_check, reviewer: review }'), /unknown fields/);
  assert.throws(() => loadWorkflow(writeTmp(t, wf({ askHuman: '' })).file), /delegation needs ask_human/);
});

test('#1128 needs_human offers delegate (an enum) and paths only on a step that declares a delegation', () => {
  const base = { ask_human: true, output_schema: { type: 'object', properties: {} } };
  assert.equal(stepOutputSchema(base).properties.needs_human.properties.delegate, undefined);
  const nh = stepOutputSchema({ ...base, delegation: { test_writer: 'acceptance_tests', then: 'rule_check' } }).properties.needs_human;
  assert.deepEqual(nh.properties.delegate.enum, ['test_writer']);
  assert.equal(nh.properties.paths.type, 'array');
  assert.deepEqual(nh.required, ['question']);
});

test('#1128 the feature workflow: develop hands e2e-suites.json requests to acceptance_tests, then rule_check; the test writer\'s prompt reads the request', () => {
  const feature = loadWorkflow(path.join(root, 'workflows', 'feature.yaml'));
  const develop = feature.steps.find((s) => s.id === 'develop');
  assert.equal(develop.ask_human, true);
  assert.deepEqual({ ...develop.delegation, when: undefined }, { test_writer: 'acceptance_tests', then: 'rule_check', blocked: 'check_failed', when: undefined });
  const at = feature.steps.find((s) => s.id === 'acceptance_tests');
  assert.match(at.prompt, /\{% if delegation %\}/);
  assert.match(at.prompt, /delegation\.question/);
  assert.match(stepOutputSchema(develop).properties.needs_human.properties.delegate.description, /e2e-suites\.json/);
});
