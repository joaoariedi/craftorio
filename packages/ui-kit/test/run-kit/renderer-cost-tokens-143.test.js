// #143 acceptance tests (written before the code): the UI kit's costs in tokens by default, in dollars
// with the setting: the run list's row and its sessions' total, the per-model detail, and Home's
// "Last 24 hours" cost.
// The data goes through the engine (a recorded run in a temp runs folder: runs.listRuns, sessionView)
// and into the whole page (agent-chat-page-harness.js) as the service sends it. Only strings compared.
//
// Contract assumed (the developer implements it):
// - the setting is settings.costUnit: 'tokens' (the default, also when missing) | 'dollars'; the page
//   reads it from state.settings (api.getSettings at boot, then every settings save), on each draw, so a
//   change applies at once to what is drawn next.
// - with tokens, a cost reads "<figure> tokens" (I18n.formatTokens: 950k, 1.2M / 1,2M in pt-BR), the
//   figure input + output (cache left out); with dollars it reads as today (US$, "unknown" #117, partial).
// - the run's open row has a per-model detail, data-testid="cost-by-model" (its text, or a title inside
//   it): each model with its tokens and its US$ beside when known, and the cache tokens apart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadPage } = require('../agent-chat-page-harness');
const { findEl, visibleText, decode } = require('../page-pieces');

const RUN_ID = '20261201-090000-c0571430';
const tok = (input, output, cache_read = 0, cache_write = 0) => ({ input, output, cache_read, cache_write, reasoning: 0 });
const session = (id, provider, model, cost, tokens) => ({
  id, agent: id, provider, model, step_id: id, turns: 1, status: 'success', mode: 'ephemeral', tokens, cost_usd: cost, provider_session_id: `cli-${id}`,
});
const ORCHESTRATOR = { id: 'orchestrator', agent: 'orchestrator', provider: 'engine', model: 'engine', turns: 0, status: 'success', tokens: {}, cost_usd: 0 };
// Claude: 900k tokens (3.5M of cache), US$ 0.93; Codex: 300k tokens (1M of cache), no US$ (#117)
// → the run: 1.2M tokens; 5.7M if the cache were counted
const SESSIONS = [
  ORCHESTRATOR,
  session('developer', 'claude', 'claude-opus-5-5', 0.93, tok(700000, 200000, 3000000, 500000)),
  session('reviewer', 'codex', 'gpt-5-codex', null, tok(250000, 50000, 1000000, 0)),
];
const FIGURE = /1[.,]2M\s*tokens/;
const WITH_CACHE = /5[.,]7M/;

// the recorded real run (started 2 h ago, so Home's last 24 h has it), as the service lists it
function listedRun(t) {
  const runs = require('@craftorio/engine/domains/run/runs');
  const { sessionView } = require('@craftorio/engine/service/common');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-cost-tokens-143-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = new Date(Date.now() - 2 * 3600e3).toISOString();
  const end = new Date(Date.now() - 3600e3).toISOString();
  fs.mkdirSync(path.join(dir, RUN_ID));
  fs.writeFileSync(path.join(dir, RUN_ID, 'events.jsonl'), `${JSON.stringify({ seq: 1, run_id: RUN_ID, ts: at, type: 'workflow.started', workflow: 'w', file: 'w.yaml', mock: false, inputs: { task: 'Fix it' } })}\n`);
  fs.writeFileSync(path.join(dir, RUN_ID, 'summary.json'), JSON.stringify({ run_id: RUN_ID, workflow: 'w', status: 'success', mock: false, inputs: { task: 'Fix it' }, started_at: at, finished_at: end, duration_ms: 3600e3, cost_usd: 0.93, sessions: SESSIONS }));
  const [row] = runs.listRuns(dir);
  return { ...row, sessions: row.sessions.map((s) => sessionView(s, false)) };
}

async function pageWith(settings, lang = 'en') {
  const page = await loadPage({ api: { getSettings: async () => ({ ...settings }) } });
  page.sandbox.__lang = lang;
  page.run('I18n.setLanguage(__lang)');
  return page;
}
// the run list's open row (runListRow), as HTML
function rowHtml(page, row) {
  page.sandbox.__row = row;
  return String(page.run('runListRow(__row, { expanded: new Set([__row.runId]), msgs: new Map(), columns: new Map() })'));
}
function partText(html, testid) {
  const el = findEl(html, (e) => e.attrs['data-testid'] === testid);
  assert.ok(el, `data-testid="${testid}" is drawn`);
  return visibleText(el.inner).replace(/[  ]/g, ' ');
}
// an element's text with its titles (a detail may be a tooltip), hidden parts included
function allText(html, testid) {
  const el = findEl(html, (e) => e.attrs['data-testid'] === testid);
  assert.ok(el, `data-testid="${testid}" is drawn`);
  const titles = [...el.outer.matchAll(/title="([^"]*)"/g)].map((m) => m[1]).join(' ');
  return decode(`${el.outer.replace(/<[^>]*>/g, ' ')} ${titles}`).replace(/[  ]/g, ' ').replace(/\s+/g, ' ');
}

test('#143 run list: by default a run\'s cost reads in tokens, input + output, cache left out', async (t) => {
  const page = await pageWith({});
  const html = rowHtml(page, listedRun(t));
  const cost = partText(html, 'run-list-cost');
  assert.match(cost, FIGURE);
  assert.doesNotMatch(cost, /\$/);
  assert.match(partText(html, 'run-price'), /\$0\.93/, 'known US$ sits separately from the token figure');
  assert.doesNotMatch(cost, WITH_CACHE);
  assert.match(partText(html, 'run-total-cost'), FIGURE, 'the sessions\' total too');
});

test('#143 run list (pt-BR): the token figure uses the decimal comma', async (t) => {
  const page = await pageWith({}, 'pt-BR');
  assert.match(partText(rowHtml(page, listedRun(t)), 'run-list-cost'), /1,2M\s*tokens/);
});

test('#143 run list with Dollars: the cost reads as today, US$ and no tokens', async (t) => {
  const page = await pageWith({ costUnit: 'dollars' });
  const cost = partText(rowHtml(page, listedRun(t)), 'run-list-cost');
  assert.match(cost, /\$0\.93/);
  assert.doesNotMatch(cost, /tokens/);
});

test('#143 run list: the run\'s detail splits its tokens by model, US$ beside where known, cache apart', async (t) => {
  const page = await pageWith({});
  const detail = allText(rowHtml(page, listedRun(t)), 'cost-by-model');
  assert.match(detail, /claude-opus-5-5/);
  assert.match(detail, /900k/);
  assert.match(detail, /\$0\.93/);
  assert.match(detail, /gpt-5-codex/);
  assert.match(detail, /300k/);
  assert.doesNotMatch(detail, /\$0\.00/, 'the Codex model\'s unknown US$ is never $0.00 (#117)');
  assert.match(detail, /cache/i);
});

test('#143 the setting applies at once: the next draw of the same page reads in dollars', async (t) => {
  const page = await pageWith({});
  const row = listedRun(t);
  assert.match(partText(rowHtml(page, row), 'run-list-cost'), FIGURE);
  page.run("state.settings = { ...state.settings, costUnit: 'dollars' }");
  assert.match(partText(rowHtml(page, row), 'run-list-cost'), /\$0\.93/);
});

test('#820 run list: the row\'s and its sessions\' token columns show the Run screen\'s total, the cache left out', async (t) => {
  const page = await pageWith({ costUnit: 'dollars' });
  const html = rowHtml(page, listedRun(t));
  const meta = [...html.matchAll(/<span class="pr-meta"><label>tokens<\/label>([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(meta.map((x) => /^1[.,]2M$/.test(x)), [true], `the row reads 1.2M: ${meta}`);
  const total = findEl(html, (e) => e.name === 'tr' && /pr-total/.test(e.attrs.class || ''));
  assert.match(visibleText(total.inner), /1[.,]2M/);
  assert.doesNotMatch(visibleText(html), WITH_CACHE);
});
