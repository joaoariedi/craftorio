// #143 acceptance tests (written before the code): costs in tokens. A session's, a turn's and a run's
// tokens next to their US$ (packages/shared/session-cost.js), and the compact token figure every screen
// draws (packages/shared/i18n.js).
//
// Contract assumed (the developer implements it):
// - The token figure of a cost is input + output. Reasoning is already inside output (never added);
//   cache reads and writes are left out of the figure and counted apart as `cache`.
// - sessionTokens(s) → { input, output, cache, total }: cache = cache_read + cache_write,
//   total = input + output. `s` is a snapshot or a list view (s.tokens).
// - runCost(sessions, prices) keeps { usd, approx, unknown, partial } and adds
//   `tokens: { input, output, cache, total }` (summed over the sessions, Codex included) and
//   `byModel: [{ model, input, output, cache, total, usd }]`: one entry per model (sessions on the same
//   model merged), `usd` that model's US$ (session-cost's rule) or null when the app knows none of it.
// - turnCost(ev, prices, model) keeps { usd, approx, unknown? } and adds
//   `tokens: { input, output, cache, total }` from the turn's ev.usage.
// - I18n.formatTokens(n, lang?) → the compact figure in the language's separators: 950 → '950',
//   950000 → '950k', 1200000 → '1.2M' (en) / '1,2M' (pt-BR). Screens write it "≈ 1.2M tokens".
const test = require('node:test');
const assert = require('node:assert/strict');

// the module exists; the exports these tests read are new (#143), so it is read inside each test
const load = () => require('../session-cost');
const loadI18n = () => require('../i18n');

const tok = (input, output, cache_read = 0, cache_write = 0, reasoning = 0) => ({ input, output, cache_read, cache_write, reasoning });
// a Claude session (US$ recorded by the CLI) and a Codex session (tokens only, no price: #117 "unknown")
const CLAUDE = { id: 's-dev', agent: 'developer', provider: 'claude', model: 'claude-opus-5-5', cost_usd: 0.93, tokens: tok(700000, 200000, 3000000, 500000, 40000) };
const CODEX = { id: 's-rev', agent: 'reviewer', provider: 'codex', model: 'gpt-5-codex', cost_usd: null, tokens: tok(250000, 50000, 1000000, 0, 20000) };

test('#143 sessionTokens: input + output is the figure, reasoning not added, cache apart', () => {
  const { sessionTokens } = load();
  assert.equal(typeof sessionTokens, 'function', 'session-cost exports sessionTokens');
  assert.deepEqual({ ...sessionTokens(CLAUDE) }, { input: 700000, output: 200000, cache: 3500000, total: 900000 });
});

test('#143 runCost: the run\'s tokens are input + output of every session, Codex included, cache apart', () => {
  const r = load().runCost([CLAUDE, CODEX], {});
  assert.ok(r.tokens, 'runCost(...).tokens');
  assert.deepEqual({ ...r.tokens }, { input: 950000, output: 250000, cache: 4500000, total: 1200000 });
});

test('#143 runCost keeps its US$ next to the tokens (dollars mode reads as today)', () => {
  const r = load().runCost([CLAUDE, CODEX], {});
  assert.equal(r.usd, 0.93);
  assert.equal(r.partial, true, 'the Codex session has no known cost (#117): the US$ total is partial');
});

test('#143 runCost.byModel splits the tokens by model, sessions of one model merged, US$ beside where known', () => {
  const second = { ...CLAUDE, id: 's-dev2', cost_usd: 0.07, tokens: tok(100000, 100000, 500000, 0) };
  const r = load().runCost([CLAUDE, CODEX, second], {});
  assert.ok(Array.isArray(r.byModel), 'runCost(...).byModel is a list');
  const of = (model) => {
    const m = r.byModel.find((x) => x.model === model);
    assert.ok(m, `byModel has ${model}`);
    return { model: m.model, input: m.input, output: m.output, cache: m.cache, total: m.total, usd: m.usd == null ? null : Math.round(m.usd * 100) / 100 };
  };
  assert.equal(r.byModel.filter((x) => x.model === 'claude-opus-5-5').length, 1, 'one entry per model');
  assert.deepEqual(of('claude-opus-5-5'), { model: 'claude-opus-5-5', input: 800000, output: 300000, cache: 4000000, total: 1100000, usd: 1 });
  assert.deepEqual(of('gpt-5-codex'), { model: 'gpt-5-codex', input: 250000, output: 50000, cache: 1000000, total: 300000, usd: null });
});

test('#143 turnCost: a turn\'s tokens come from its usage, a Codex turn with no price included', () => {
  const ev = { type: 'session.message_received', cost_usd: null, usage: tok(120000, 30000, 600000, 0, 5000), session: { provider: 'codex', model: 'gpt-5-codex' } };
  const r = load().turnCost(ev, {});
  assert.ok(r.tokens, 'turnCost(...).tokens');
  assert.deepEqual({ ...r.tokens }, { input: 120000, output: 30000, cache: 600000, total: 150000 });
  assert.equal(r.unknown, true, 'its US$ stays unknown (#117)');
});

test('#143 formatTokens (en): 950, 950k, 1.2M', () => {
  const I18n = loadI18n();
  assert.equal(typeof I18n.formatTokens, 'function', 'I18n.formatTokens');
  assert.deepEqual([950, 950000, 1200000].map((n) => I18n.formatTokens(n, 'en')), ['950', '950k', '1.2M']);
});

test('#143 formatTokens (pt-BR): the decimal comma, 1,2M', () => {
  const I18n = loadI18n();
  assert.deepEqual([950, 950000, 1200000].map((n) => I18n.formatTokens(n, 'pt-BR')), ['950', '950k', '1,2M']);
});

test('#820 tokenTotal: the one total of every screen (input + output); a record with only a total shows it (#778)', () => {
  const { tokenTotal } = load();
  assert.equal(tokenTotal({ input: 113037, output: 21674, cache_read: 58945, cache_write: 17913, reasoning: 12711, total: 211569 }), 134711);
  assert.equal(tokenTotal({ input: 0, output: 0, cache_read: 500, total: 500 }), 0);
  assert.equal(tokenTotal({ total: 900 }), 900);
  assert.equal(tokenTotal(null), 0);
});
