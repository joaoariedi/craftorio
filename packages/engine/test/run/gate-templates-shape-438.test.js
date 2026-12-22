// #438 (acceptance tests, written before the change): the bundled workflows' human gates follow the fixed
// shape. Every `type: human_approval` step of workflows/*.yaml and fragments/*.yaml (read as YAML, found at
// any depth):
//   - has a non-empty `recommend:` ("<option id>: <why>", a template is fine);
//   - a literal recommend (it does not start with a template tag) names one of the gate's options: a
//     choice id, or approve / reject for an Approve / Reject gate;
//   - in a `choices:` list, the option with id `stop` is always the last one;
//   - its `summary` and `message` templates carry no ✖ or ✔ symbols.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
// #654: the shape rules live in scripts/gate-templates.js, which the check command runs too
const rules = require('../../../../scripts/gate-templates.js');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const gates = () => rules.humanGates(ROOT);

test('#438 the bundled workflows and fragments have human gates to check', () => {
  assert.equal(gates().length >= 60, true, `${gates().length} human_approval steps found`);
});

test('#438 every human gate of the bundled workflows and fragments has a recommend:', () => {
  assert.deepEqual(rules.missingRecommend(gates()), []);
});

test('#438 a literal recommend: names one of its gate\'s options (a choice id, or approve / reject)', () => {
  assert.deepEqual(rules.wrongRecommend(gates()), []);
  const gate = (recommend, choices) => ({ where: 'w.yaml#g', step: { recommend, choices } });
  assert.deepEqual(rules.wrongRecommend([gate('approve: fine'), gate('{{ x }}'), gate('go: x', [{ id: 'go' }])]), []);
  assert.equal(rules.wrongRecommend([gate('merge: no such option')]).length, 1);
});

test('#438 in every choices: list, the stop option is the last one', () => {
  assert.deepEqual(rules.stopNotLast(gates()), []);
  assert.deepEqual(rules.stopNotLast([{ where: 'w#g', step: { choices: [{ id: 'stop' }, { id: 'retry' }] } }]), ['w#g: stop, retry']);
});

// the option that moves forward first, the corrective one next (the stuck-step gate: Continue, Retry, Stop)
test('#438 in every choices: list with continue and retry, continue comes before retry', () => {
  assert.deepEqual(rules.retryBeforeContinue(gates()), []);
  assert.equal(rules.retryBeforeContinue([{ where: 'w#g', step: { choices: [{ id: 'retry' }, { id: 'continue' }] } }]).length, 1);
});

test('#654 the check command\'s gate-templates rule finds nothing on the bundled gates', () => {
  assert.deepEqual(rules.checkGateTemplates(ROOT).map((p) => p.message), []);
});

// "a template that fails breaks a test": each bundled gate opened in pt-BR (the real requestApproval of
// run/gates.js on a run that is never started, a run's usual inputs and no step output yet) gives a shape that
// passes checkGateShape in pt-BR. A gate whose message needs its steps' outputs gets the minimal ones below
// (STEP_OUTPUTS); a gate that still does not render fails the test (none is skipped).
const STEP_OUTPUTS = {
  'workflows/backlog-refresh.yaml#no_platform_repo': { repository: { output: { findings: ['The repository has no GitHub or GitLab remote.'], message: '' } } },
  // its line 1 carries the developer's summary: agents write in the run's language (Settings › Language)
  'workflows/feature.yaml#developer_check': { develop: { output: { files_changed: ['src/cache.js'], summary: 'Adicionei o cache com validade de 5 minutos.', branch: 'feat/cache' } } },
  'workflows/revert.yaml#revert_blocked': { revert: { output: { conflicts: ['src/cache.js'], pending: [], reverted: [], branch: 'revert-cache' } } },
};

function openedInPtBr(id, step, steps = {}) {
  const I18n = require('@craftorio/shared/i18n');
  const { methods } = require('../../engine/run/gates');
  const run = {
    ...methods,
    pausing: false, nApproval: 0, inputs: {}, approvals: new Map(), orchestrator: {}, issues: [], localPreview: null,
    ctx: { inputs: { mode: 'remote', base_branch: 'main', ci: 'pr', task: 'Add a cache' }, vars: {}, steps, feedback: [] },
    abort: new AbortController(),
    emitEvent() {}, syncGateClock() {}, setStatus() {}, resolveApproval() {}, stop() {},
    displayNames: () => ({ agents: {} }),
  };
  I18n.setLanguage('pt-BR');
  try {
    // a fragment keys its steps by id: the id goes on the step, as the engine expands it
    run.requestApproval({ ...step, id, timeout: undefined }).catch(() => {});
    return { gate: JSON.parse(JSON.stringify(run.pendingGates()[0] || null)), error: null };
  } catch (e) {
    return { gate: null, error: String(e.message).split('\n').join(' ').slice(0, 120) };
  } finally {
    I18n.setLanguage('en');
  }
}

test('#438 every bundled human gate, rendered in pt-BR, passes checkGateShape in pt-BR', () => {
  const { checkGateShape } = require('../../engine/run/gate-shape.js');
  const opened = gates().map(({ where, id, step }) => ({ where, ...openedInPtBr(id, step, STEP_OUTPUTS[where]) }));
  const notRendered = opened.filter((o) => !o.gate?.shape).map((o) => `${o.where}: ${o.error || 'no gate opened'}`);
  assert.deepEqual(notRendered, []);
  const wrong = opened.filter((o) => o.gate?.shape)
    .map(({ where, gate }) => ({ where, problems: checkGateShape(gate.shape, { language: 'pt-BR' }).problems }))
    .filter((o) => o.problems.length)
    .map((o) => `${o.where}: ${o.problems.map((p) => p.rule).join(', ')}`);
  assert.deepEqual(wrong, []);
});

test('#438 no human gate\'s summary or message carries the ✖ or ✔ symbols', () => {
  assert.deepEqual(rules.symbolsInText(gates()), []);
});
