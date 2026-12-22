// #767 a human gate whose Oracle advice differs from the gate's default never shows two recommendations that disagree.
// The gate (the engine's own record, run/gates.js requestApproval) recommends Approve; the Oracle's ready advice
// (oracle.advice on the gate's approval_id) names Request changes. On the Run screen (views/run/run.js renderRunGates,
// run-header.js renderRunOracle), drawn on the whole page (@craftorio/ui-kit/test/agent-chat-page-harness):
// - the card's top recommendation ([data-testid="gate-recommendation"]), the pre-selected radio, the highlighted
//   answer, the Oracle's badge (.run-oracle-mark) and Confirm all name Request changes; no "Recommended" badge
//   stays on Approve;
// - whether the advice is there when the gate is drawn or arrives after it;
// - without advice the gate is as the workflow drew it (Approve recommended and pre-selected, no Oracle badge);
// - nothing is answered until the person confirms.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

const STEP = {
  id: 'review_gate', type: 'human_approval',
  summary: 'The reviewer approved the change with one note.',
  message: 'The reviewer approved the change with one note.',
  recommend: 'approve: the reviewer approved it.',
  choices: [
    { id: 'approve', label: 'Approve', help: 'the change goes to the merge.' },
    { id: 'changes', label: 'Request changes', help: 'the developer works on your request.', feedback_required: true },
    { id: 'stop', label: 'Stop', help: 'the run ends and the branch keeps the work.' },
  ],
};
const ADVICE = { state: 'ready', option: 'changes', reason: 'The note is a real bug: the login fails on an empty password.', confidence: 'high' };

// what approval.requested carries for this step (the engine's own record)
function gateRecord(step) {
  const { methods: gates } = require('@craftorio/engine/engine/run/gates');
  const events = [];
  const run = {
    ...gates, pausing: false, nApproval: 0, inputs: {}, approvals: new Map(), orchestrator: {}, issues: [], localPreview: null,
    ctx: { inputs: {}, vars: {}, steps: {}, feedback: [] },
    emitEvent: (type, payload) => events.push({ type, payload }), syncGateClock() {}, setStatus() {}, resolveApproval() {},
  };
  run.requestApproval(step).catch(() => {});
  return JSON.parse(JSON.stringify(events.find((e) => e.type === 'approval.requested').payload));
}

async function gatePage(step = STEP) {
  I18n.setLanguage('en');
  const page = await loadPage();
  page.sandbox.I18n.setLanguage('en');
  const record = gateRecord(step);
  let seq = 0;
  const fire = (ev) => { for (const fn of page.handlers.onEvent || []) fn({ run_id: 'r1', seq: ++seq, ts: '2026-12-14T10:00:00.000Z', ...ev }); };
  fire({ type: 'workflow.started', workflow: 'fixture', version: '1', mock: false, inputs: {}, steps: [{ id: record.step_id }] });
  fire({ type: 'approval.requested', ...record });
  const advise = (oracleAdvice) => fire({ type: 'oracle.advice', approval_id: record.approval_id, oracleAdvice });
  const draw = async () => {
    for (let i = 0; i < 3; i++) {
      await settle(10);
      // the Run screen's notice holds the gates (mountRunHeader), where the Oracle's column and badge mount
      page.run('state.runId = "r1"; mountRunHeader($("#run-progress-row")); renderRunGates(); renderRunOracle()');
    }
    await settle(5);
    const card = page.$('#run-gates [data-testid="run-gate"]');
    assert.equal(card === null, false, 'the Run screen draws the gate');
    return card;
  };
  return { page, advise, draw };
}

test('CI decision keeps diagnostics under Details without changing the selected answer', async () => {
  const { page, advise, draw } = await gatePage({ ...STEP, id: 'ci_failed' });
  advise(ADVICE);
  const card = await draw();
  assert.match(card.querySelector('.run-gate-head').textContent, /How would you like to continue/);
  assert.ok(card.querySelector('.gate-details [data-gate-analysis]'));
  assert.ok(card.querySelector('.run-oracle-column'));
  assert.equal(checked(card), 'changes');
  assert.deepEqual(page.callsTo('resolveApproval'), []);
});

const optionOf = (card, id) => card.querySelector(`[data-testid="run-gate-choice"][data-choice="${id}"]`).closest('.gate-option');
const checked = (card) => card.querySelector('.gate-option-radio:checked')?.closest('.gate-option').querySelector('[data-testid="run-gate-choice"]').getAttribute('data-choice') ?? null;
const highlighted = (card) => card.querySelectorAll('[data-testid="run-gate-choice"]').filter((b) => b.classList.contains('primary')).map((b) => b.getAttribute('data-choice'));
const top = (card) => card.querySelector('[data-testid="gate-recommendation"]')?.textContent || '';
const workflowBadges = (card) => card.querySelectorAll('.gate-recommended-badge').map((b) => b.closest('.gate-option').querySelector('[data-testid="run-gate-choice"]').getAttribute('data-choice'));

function assertOneRecommendation(card, page) {
  assert.match(top(card), /Request changes/, `the top says: ${top(card)}`);
  assert.doesNotMatch(top(card), /Approve/, `the top says: ${top(card)}`);
  assert.equal(checked(card), 'changes', 'the pre-selected option is the Oracle\'s');
  assert.deepEqual(highlighted(card), ['changes']);
  assert.ok(optionOf(card, 'changes').querySelector('.run-oracle-mark'), 'the Oracle\'s badge sits on Request changes');
  assert.equal(optionOf(card, 'approve').querySelector('.run-oracle-mark'), null);
  assert.deepEqual(workflowBadges(card).filter((id) => id !== 'changes'), [], 'no other option keeps a Recommended badge');
  assert.match(card.querySelector('[data-gate-confirm]').textContent, /Request changes/);
  assert.deepEqual(page.callsTo('resolveApproval'), [], 'nothing is answered before the person confirms');
}

test('#767 advice already there when the gate is drawn: one recommendation, the Oracle\'s, on top, badge and radio', async () => {
  const { page, advise, draw } = await gatePage();
  advise(ADVICE);
  assertOneRecommendation(await draw(), page);
});

test('#767 advice that arrives after the gate is drawn moves the top, the badge and the radio to the Oracle\'s choice', async () => {
  const { page, advise, draw } = await gatePage();
  const before = await draw();
  assert.match(top(before), /Approve/);
  assert.equal(checked(before), 'approve');
  advise(ADVICE);
  assertOneRecommendation(await draw(), page);
});

test('#767 without advice the gate is as the workflow drew it: Approve on top and pre-selected, no Oracle badge', async () => {
  const { page, draw } = await gatePage();
  const card = await draw();
  assert.match(top(card), /Approve/);
  assert.equal(checked(card), 'approve');
  assert.deepEqual(highlighted(card), ['approve']);
  assert.equal(card.querySelector('.run-oracle-mark'), null);
  assert.deepEqual(page.callsTo('resolveApproval'), []);
});
