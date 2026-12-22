// #143: a simulated run costs nothing, in either unit: with Settings › "Show costs in" = Tokens (the
// default) the Run screen's stations row (#run-stats, fronts/build/views/run/run-header.js) and the run
// activity summary ([data-testid="runchat-cost"], fronts/build/views/runchat/runchat.js) read "0 tokens", never the tokens or
// the US$ its simulated sessions recorded; with Dollars they keep reading $0.00 (#31).
// Harnesses: the real page (renderer-app-harness, as renderer-run-header-redesign.test.js) and the
// run chat page (agent-chat-page-harness, as renderer-run-chat-simulated-cost-31.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const RUN = 'r-143-sim';
const T0 = Date.parse('2026-11-23T10:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();

// a finished simulated run whose develop step recorded $0.56 and 9.2k tokens
function events() {
  let seq = 0;
  const ev = (o) => ({ seq: ++seq, run_id: RUN, ...o });
  return [
    ev({ type: 'workflow.started', ts: at(0), workflow: 'software-development', file: 'software-development.yaml', inputs: { task: 'Fix the widget' }, mock: true }),
    ev({ type: 'session.opened', ts: at(1), session_id: 's1', session: { agent: 'developer', provider: 'mock', model: 'claude-opus-5-5', simulates: 'claude' } }),
    ev({ type: 'step.started', ts: at(1), step_id: 'develop', agent: 'developer' }),
    ev({ type: 'session.message_sent', ts: at(2), session_id: 's1', turn: 1, step_id: 'develop' }),
    ev({ type: 'session.message_received', ts: at(60), session_id: 's1', turn: 1, step_id: 'develop', text: 'Done.', cost_usd: 0.56, duration_ms: 58000, usage: { input_tokens: 8000, output_tokens: 1200, cache_read_input_tokens: 50000 } }),
    ev({ type: 'step.finished', ts: at(60), step_id: 'develop' }),
    ev({ type: 'workflow.finished', ts: at(61), status: 'success', error: '', summary: { cost_usd: 0.56, duration_ms: 61000 } }),
  ];
}

async function chatCost(settings) {
  const page = await loadPage({ api: { runEvents: async () => events() } });
  if (settings) page.sandbox.__settings = settings;
  if (settings) page.run('state.settings = { ...state.settings, ...__settings }');
  page.sandbox.openRunChat({ runId: RUN, workflow: 'software-development', running: false });
  await settle(20);
  const el = page.$('[data-testid="runchat-cost"]');
  assert.ok(el, 'the run activity summary\'s cost ([data-testid="runchat-cost"]) is in the page');
  return textOf(el);
}

async function headerStats(settings) {
  const app = loadApp({ api: { runChain: async () => null, listActiveRuns: async () => [], listRuns: async () => ({ runs: [] }) } });
  await app.boot();
  if (settings) app.sandbox.__settings = settings;
  if (settings) app.run('state.settings = { ...state.settings, ...__settings }');
  app.sandbox.__run = { id: 'r1', status: 'success', mock: true, title: 'Add a /health endpoint', startedAt: Date.now() - 90000, finishedAt: Date.now(), workflow: 'software-development', file: 'software-development.yaml', inputs: {}, costUsd: 0.56, tokens: { input: 8000, output: 1200, cache_read: 50000 } };
  app.run(`(() => {
    const v = newRunView(); v.past = true; v.run = __run; v.events = [];
    state.runs.set('r1', v); state.runId = 'r1';
  })()`);
  app.run("showView('run')");
  await app.settle();
  app.run('render()');
  await app.settle();
  const el = app.created.find((c) => c.id === 'run-stats') || app.elements.get('#run-stats') || null;
  assert.ok(el, 'the Run screen\'s stations row (#run-stats) is in the page');
  return String(el.textContent || '');
}

test('#143 Tokens (default): a simulated run\'s activity summary reads "0 tokens"', async () => {
  const text = await chatCost();
  assert.match(text, /^0 tokens$/, text);
});

test('#143 Dollars: a simulated run\'s activity summary still reads $0.00 (#31)', async () => {
  const text = await chatCost({ costUnit: 'dollars' });
  assert.equal(text, '$0.00');
});

test('#143 Tokens (default): a simulated run\'s stations row reads "0 tokens", not its recorded tokens or US$', async () => {
  const text = await headerStats();
  assert.match(text, /(^|·\s*)0 tokens\b/, text);
  assert.doesNotMatch(text, /9[.,]2k|0[.,]56|\$/, text);
});

test('#143 Dollars: a simulated run\'s stations row reads $0.00', async () => {
  const text = await headerStats({ costUnit: 'dollars' });
  assert.match(text, /\$0[.,]00/, text);
  assert.doesNotMatch(text, /tokens/, text);
});
