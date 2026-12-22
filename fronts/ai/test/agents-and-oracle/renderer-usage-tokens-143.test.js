// #143 acceptance tests (written before the code): Usage and the header's usage counter in tokens by
// default, in dollars with the setting, and Usage's per-model table with the tokens and the US$ beside.
// The usage is the engine's own answer (usage.computeUsage over a recorded run, budget.budgetState for
// the header's "today"), given to the whole page (agent-chat-page-harness.js) by api.getUsage, as
// renderer-usage-unknown-cost-72.test.js does. Visible text only.
//
// Contract assumed (the developer implements it):
// - settings.costUnit: 'tokens' (default, also when missing) | 'dollars', read from state.settings.
// - tokens: a cost reads "<figure> tokens" (I18n.formatTokens), the figure input + output (cache left
//   out): a provider card's month cost (data-testid="usage-month-cost"), the runs table's rows, and the
//   header's counter (#usage-widget-text, compact: "1.2M tok" is enough there, and no US$); dollars: as today.
// - the per-model table's row: the model's tokens (input + output) with its US$ beside when known.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const NOW = new Date('2026-11-25T12:00:00Z');
const RUN_ID = '20261125-070829-c0571432';
const FIGURE = /1[.,]2M\s*tokens/;
const tok = (input, output, cache_read = 0, cache_write = 0) => ({ input, output, cache_read, cache_write, reasoning: 0 });
const session = (id, provider, model, cost, tokens) => ({ id, agent: id, provider, model, turns: 1, status: 'success', cost_usd: cost, tokens, provider_session_id: `cli-${id}` });
// Claude 900k tokens (3.5M cache) US$ 0.93; Codex 300k tokens (1M cache), no US$ → 1.2M tokens
const SESSIONS = [
  session('developer', 'claude', 'claude-opus-5-5', 0.93, tok(700000, 200000, 3000000, 500000)),
  session('reviewer', 'codex', 'gpt-5-codex', null, tok(250000, 50000, 1000000, 0)),
];

// what usage:get answers for the recorded real run
function usageOf(t) {
  const usage = require('@craftorio/engine/domains/usage/usage');
  const budget = require('@craftorio/engine/domains/usage/budget');
  const runs = require('@craftorio/engine/domains/run/runs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-tokens-143-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = '2026-11-25T07:08:29.000Z';
  fs.mkdirSync(path.join(dir, RUN_ID));
  fs.writeFileSync(path.join(dir, RUN_ID, 'events.jsonl'), `${JSON.stringify({ seq: 1, run_id: RUN_ID, ts: at, type: 'workflow.started', workflow: 'w', file: 'w.yaml', mock: false, inputs: {} })}\n`);
  fs.writeFileSync(path.join(dir, RUN_ID, 'summary.json'), JSON.stringify({ run_id: RUN_ID, workflow: 'w', status: 'success', mock: false, inputs: {}, started_at: at, finished_at: at, duration_ms: 1000, cost_usd: 0.93, sessions: SESSIONS }));
  const state = budget.budgetState({ settings: { timeZone: 'UTC' }, runs: runs.listRuns(dir), now: NOW });
  return {
    ...usage.computeUsage({ runsDir: dir, now: NOW, installed: { claude: true, codex: true } }),
    spending: { ...state, caps: budget.budgetSettings({}), text: budget.meterText(state) },
  };
}

// Usage's and the header's visible texts with these settings
async function usageTexts(t, settings) {
  const u = usageOf(t);
  const page = await loadPage({ api: { getUsage: async () => u, getSettings: async () => ({ ...settings }) } });
  page.sandbox.__u = u;
  page.run("state.usageScope = 'orchestrator'; state.usage = __u; renderUsageWidget(); renderUsage();");
  await settle(20);
  const clean = (s) => String(s ?? '').replace(/[  ]/g, ' ').trim();
  const monthCost = (id) => clean(textOf(page.$(`#usage-cards [data-provider="${id}"] [data-testid="usage-month-cost"]`)));
  const model = [...page.$('#usage-cards').querySelectorAll('[data-provider="claude"] tbody tr')].map((x) => clean(textOf(x))).find((x) => x.includes('claude-opus-5-5'));
  page.sandbox.__box = page.document.createElement('div');
  page.run('__box.innerHTML = runsTableHtml(__u);');
  return {
    claude: monthCost('claude'), codex: monthCost('codex'), model,
    runRow: clean(textOf(page.sandbox.__box.querySelector('tbody tr'))),
    counter: clean(textOf(page.$('#usage-widget-text'))),
  };
}

test('#143 Usage: by default the month cost of each CLI and the run\'s row read in tokens, Codex included', async (t) => {
  const x = await usageTexts(t, {});
  assert.match(x.claude, /900k\s*tokens/);
  assert.match(x.codex, /300k\s*tokens/);
  assert.match(x.runRow, FIGURE);
  assert.match(x.runRow, /tokens\s*≈ \$0\.93/);
  for (const key of ['claude', 'codex']) assert.doesNotMatch(x[key], /\$/, key);
});

test('#143 header: by default the usage counter reads in tokens', async (t) => {
  const x = await usageTexts(t, {});
  // the counter is compact: "tok" is enough there; the figure is input + output (5.7M with the cache)
  assert.match(x.counter, /1[.,]2M\s*tok/);
  assert.doesNotMatch(x.counter, /5[.,]7M/);
  assert.doesNotMatch(x.counter, /\$/);
});

test('#143 Usage: a model\'s row has its tokens (input + output) with its US$ beside', async (t) => {
  const x = await usageTexts(t, {});
  assert.equal(typeof x.model, 'string', 'Usage lists claude-opus-5-5');
  assert.match(x.model, /900k/);
  assert.match(x.model, /\$0\.93/);
});

test('#143 Usage with Dollars: the month cost and run\'s row read in US$ while the header shows today\'s tokens', async (t) => {
  const x = await usageTexts(t, { costUnit: 'dollars' });
  assert.match(x.counter, /Today\s+1[.,]2M\s*tok.*1 run/);
  for (const key of ['claude', 'runRow']) {
    assert.match(x[key], /\$0\.93/, key);
    assert.doesNotMatch(x[key], /tokens/, key);
  }
});

// #820: the Run screen's total (input + output), in the Tokens column and in each CLI's badge
for (const costUnit of ['tokens', 'dollars']) {
  test(`#820 Usage in ${costUnit}: a recent run's row never counts the cache as its tokens`, async (t) => {
    const { runRow } = await usageTexts(t, { costUnit });
    assert.match(runRow, /1[.,]2M/);
    assert.match(runRow, /claude 900k/i);
    assert.match(runRow, /codex 300k/i);
    assert.doesNotMatch(runRow, /5[.,]7M|4[.,]4M|1[.,]3M/);
  });
}
