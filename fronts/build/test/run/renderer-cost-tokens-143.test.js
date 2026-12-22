// #143 acceptance tests (written before the code): the build front's costs in tokens by default, in
// dollars with the setting: the Run screen's total and session cards, and the roadmap's estimates per
// item (its cost meter) and per stage (its head's badge).
// The data goes through the engine (runs.listRuns over a recorded run; cost-estimate.withEstimates over
// past runs) and into the renderer as the service sends it. Run screen: the whole page
// (agent-chat-page-harness.js); roadmap: roadmap-status-helpers.js. Visible text only.
//
// Contract assumed (the developer implements it):
// - settings.costUnit: 'tokens' (default, also when missing) | 'dollars', read from state.settings on
//   each draw (the roadmap's sandbox has no state.settings: the default).
// - tokens: "<figure> tokens" (I18n.formatTokens), the figure input + output, cache left out; an
//   estimate reads "≈ 1.2M tokens" from the estimate's `tokens` (cost-estimate-tokens-143.test.js).
// - a Codex session with no price reads its tokens, not "unknown"; with dollars it reads "unknown" (#117).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const H = require('../roadmap-status-helpers');

const RUN_ID = '20261201-090000-c0571431';
const FIGURE = /1[.,]2M\s*tokens/;
const tok = (input, output, cache_read = 0, cache_write = 0) => ({ input, output, cache_read, cache_write, reasoning: 0 });
const session = (id, provider, model, cost, tokens) => ({
  id, agent: id.replace(/^s-/, ''), provider, model, step_id: id.replace(/^s-/, ''), turns: 1, status: 'success', mode: 'ephemeral', tokens, cost_usd: cost, provider_session_id: `cli-${id}`,
});
const ORCHESTRATOR = { id: 'orchestrator', agent: 'orchestrator', provider: 'engine', model: 'engine', turns: 0, status: 'success', tokens: {}, cost_usd: 0 };
// Claude 900k tokens (3.5M cache) US$ 0.93; Codex 300k tokens (1M cache), no US$ → 1.2M tokens (5.7M with the cache)
const SESSIONS = [
  ORCHESTRATOR,
  session('s-developer', 'claude', 'claude-opus-5-5', 0.93, tok(700000, 200000, 3000000, 500000)),
  session('s-reviewer', 'codex', 'gpt-5-codex', null, tok(250000, 50000, 1000000, 0)),
];

// ---- the Run screen ---------------------------------------------------------------------------------

function recordedSessions(t) {
  const runs = require('@craftorio/engine/domains/run/runs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-cost-tokens-143-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = H.iso(H.NOW - 2 * H.HOUR);
  fs.mkdirSync(path.join(dir, RUN_ID));
  fs.writeFileSync(path.join(dir, RUN_ID, 'events.jsonl'), `${JSON.stringify({ seq: 1, run_id: RUN_ID, ts: at, type: 'workflow.started', workflow: 'w', file: 'w.yaml', mock: false, inputs: { task: 'Fix it' } })}\n`);
  fs.writeFileSync(path.join(dir, RUN_ID, 'summary.json'), JSON.stringify({ run_id: RUN_ID, workflow: 'w', status: 'success', mock: false, inputs: { task: 'Fix it' }, started_at: at, finished_at: H.iso(H.NOW - H.HOUR), duration_ms: H.HOUR, cost_usd: 0.93, sessions: SESSIONS }));
  return runs.listRuns(dir)[0].sessions;
}

// the Run screen of the recorded run → { total, reviewer } (the total cost metric, the Codex card's cost)
async function runScreen(t, settings) {
  const page = await loadPage({ api: { getSettings: async () => ({ ...settings }) } });
  page.sandbox.__run = { id: RUN_ID, status: 'success', workflow: 'w', inputs: {}, startedAt: H.NOW - 2 * H.HOUR, finishedAt: H.NOW - H.HOUR };
  page.sandbox.__sessions = recordedSessions(t);
  page.run(`(() => {
    const v = { ...newRunView(), run: __run, past: true, sessions: new Map(__sessions.map((s) => [s.id, s])) };
    state.view = 'run'; state.runs.set(__run.id, v); state.runId = __run.id;
    renderSessions();
  })()`);
  await settle(20);
  const label = page.run("I18n.t('run.total_cost')");
  const metrics = [...page.$('#sessions').querySelectorAll('.session-card[data-id="orchestrator"] .metric')];
  const total = metrics.map((m) => textOf(m).trim()).find((x) => x.startsWith(label));
  assert.equal(typeof total, 'string', 'the Run screen has a total cost');
  const card = page.$('.session-card[data-id="s-reviewer"] [data-testid="session-cost"]');
  assert.ok(card, 'the Codex session\'s card has its cost');
  return { total: total.replace(/[  ]/g, ' '), reviewer: textOf(card).trim() };
}

test('#143 Run screen: by default the total reads in tokens, input + output, cache left out', async (t) => {
  const { total } = await runScreen(t, {});
  assert.match(total, FIGURE);
  assert.match(total, /tokens\s*≈ \$0\.93 \(partial\)/);
  assert.doesNotMatch(total, /5[.,]7M/);
});

test('#143 Run screen: by default a Codex session with no price reads its tokens, not "unknown"', async (t) => {
  const { reviewer } = await runScreen(t, {});
  assert.match(reviewer, /300k\s*tokens/);
  assert.doesNotMatch(reviewer, /unknown/);
});

test('#143 Run screen with Dollars: the total is US$ and the Codex session reads "unknown", as today (#117)', async (t) => {
  const { total, reviewer } = await runScreen(t, { costUnit: 'dollars' });
  assert.match(total, /\$0\.93/);
  assert.doesNotMatch(total, /tokens/);
  assert.match(reviewer, /^unknown/);
});

// ---- the roadmap's estimates ------------------------------------------------------------------------

const HERO = 'software-development-local-hero.yaml';
// three past successful runs of the item's workflow (complexity 3 each): 1.2M tokens (5M cache), US$ 2.50
function history() {
  return [1, 2, 3].map((d) => {
    const startedAt = `2026-11-0${d}T10:00:00Z`;
    return {
      runId: `past-${d}`, file: HERO, status: 'success', mock: false, startedAt, finishedAt: startedAt.replace('T10', 'T11'), inputs: {}, issues: [],
      durationMs: H.HOUR, gateWaitMs: 0, progress: [{ step: 'develop', type: 'agent', durationMs: H.HOUR }],
      sessions: [{ step_id: 'develop', provider: 'claude', model: 'claude-opus-5-5', cost_usd: 2.5, tokens: tok(1000000, 200000, 5000000, 0) }], costUsd: 2.5, childrenCostUsd: 0,
    };
  });
}
function roadmapPage(settings) {
  const { withEstimates } = require('@craftorio/engine/domains/usage/cost-estimate');
  const out = H.loadRoadmap();
  if (settings) out.sandbox.state.settings = settings;
  const issues = [{ number: 1, title: 'Issue 1', labels: [] }];
  const item = H.item('a', 'planned', 1, 'Issue 1', { origin: H.iso(H.NOW - H.HOUR), mock: false, runId: null, runs: [] });
  const roadmap = withEstimates({ state: 'planned', stages: [{ id: 's1', name: '', note: '', items: [item] }] }, history(), { issues });
  return out.R.html({ roadmap, issues }, () => {}, { showAll: true, since: 'total' });
}
const costMeter = (html) => H.visibleText(H.findEl(H.itemEl(html, 'a').outer, (e) => e.attrs['data-testid'] === 'roadmap-meter-cost').inner);
function stageBadge(html) {
  const el = H.findAll(html, (e) => { const c = String(e.attrs.class || '').split(/\s+/); return c.includes('rm-estimate') && !c.includes('rm-time'); })[0];
  assert.ok(el, 'the stage\'s estimate badge (rm-estimate)');
  return H.visibleText(el.inner);
}

test('#143 roadmap: by default a planned item\'s estimate reads "≈ … tokens"', () => {
  const meter = costMeter(roadmapPage());
  assert.match(meter, /≈\s*1[.,]2M\s*tokens/);
  assert.doesNotMatch(meter, /\$/);
});

test('#143 roadmap: by default a stage\'s estimate reads in tokens', () => {
  const badge = stageBadge(roadmapPage());
  assert.match(badge, FIGURE);
  assert.doesNotMatch(badge, /\$/);
});

test('#143 roadmap with Dollars: the item\'s and the stage\'s estimates read "≈ $" as today', () => {
  const html = roadmapPage({ costUnit: 'dollars' });
  assert.match(costMeter(html), /≈ \$2\.50/);
  assert.match(stageBadge(html), /≈ \$2\.50/);
});
