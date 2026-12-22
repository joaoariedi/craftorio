// #778: what an import spends is seen while it goes on. On the whole page (project-import-607-page.js: a real small DOM,
// the engine faked at window.api), in pt-BR:
// - the header (usage-widget.js) reads the usage again when an import's job ends with its cost (api.onOnboardingChanged),
//   so its day total shows the dollars, and money spent with no token count is said in dollars, never "0 tokens";
// - the import's end (import-summary-cost) gives its estimate in dollars next to the tokens, and says what the import
//   spent so far (import-summary-spent): the Oracle's answers and the README's turn.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./project-import-607-page');

const SLOW = { timeout: 60000 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The usage the engine answers: nothing spent, or `usd` spent today by the import's analyses (no token count told). */
const usage = (usd) => ({
  scope: 'orchestrator', month: '2026-12', providers: [],
  totals: { month: { tokens: { input: 0, output: 0, total: 0 }, costUsd: usd } },
  spending: { day: { spentUsd: usd, spentTokens: 0 } },
});

test('#778 the header counts the import\'s spending: a job that ended with its cost reads the usage again, in dollars', SLOW, async () => {
  let spent = 0;
  const page = await P.importPage({ lang: 'pt-BR', api: { getUsage: async () => usage(spent) } });
  await page.run('loadUsage()');
  await P.settle(10);
  const header = () => P.plain(page.$('#usage-widget'));
  assert.doesNotMatch(header(), /US\$/, header());
  const before = page.callsTo('getUsage').length;
  // the import's paid analysis ends: its cost is in the day's spending (the Oracle's usage, budget.js)
  spent = 7.91;
  const state = { projectId: P.PID, status: 'analyzing', jobs: { clone: { status: 'done' }, profile: { status: 'done', costUsd: 7.91 } } };
  for (const fn of page.handlers.onOnboardingChanged || []) fn(state);
  await wait(5300); // the header reads the usage at most once every 5 s
  await P.settle(10);
  assert.equal(page.callsTo('getUsage').length > before, true, 'the usage was read again');
  assert.match(header(), /US\$\s?7,91/, header());
  assert.doesNotMatch(header(), /\b0 tokens/, header());
});

test('#778 the import\'s end gives its estimate in dollars next to the tokens, and what the import spent so far', SLOW, async () => {
  const wizard = { step: 'summary', picks: { spentUsd: 0.35 }, finished: false };
  // the README's turn paid 0.12 (the docs reading's AI turn)
  const withTurn = (s) => { s.readings.docs = { status: 'done', facts: [], turn: { status: 'done', costUsd: 0.12 } }; return s; };
  let page = null;
  page = await P.importPage({
    lang: 'pt-BR', wizard,
    api: {
      onboardingStatus: async () => withTurn(page.state()),
      seedEstimate: async () => ({ costUsd: 0.4, tokens: 14700, free: false, basis: 2 }),
      architectureEstimate: async () => ({ estimate: { usd: 1.2, tokens: 22600, basis: 2 } }),
    },
  });
  await P.open(page);
  await P.settle(20);
  P.onScreen(page, 'summary');
  const cost = P.plain(P.part(page, 'import-summary-cost'));
  assert.match(cost, /tokens \(≈ US\$\s?1,60\)/, cost);
  assert.match(cost, /tokens \(≈ US\$\s?0,40\)/, cost);
  const spent = P.plain(P.part(page, 'import-summary-spent'));
  assert.match(spent, /Gasto nesta importação até agora: US\$\s?0,47/, spent);
});

test('#778 an Oracle answer on a question adds its cost to what the import spent', SLOW, async () => {
  const page = await P.importPage({ lang: 'pt-BR', api: { askOracleQuestion: async () => ({ kind: 'typed', text: 'Assim.', offer: null, costUsd: 0.25, durationMs: 1 }) } });
  await P.open(page);
  P.onScreen(page, 'understood');
  await P.press(page, 'import-confirm');
  await P.press(page, 'question-open');
  page.dom.type(P.part(page, 'question-ask-input'), 'Por quê?');
  await P.press(page, 'question-ask-send');
  await P.settle(20);
  const saved = page.callsTo('saveOnboardingWizard').map(([o]) => o?.picks?.spentUsd).filter((n) => n != null);
  for (let i = 0; i < 25 && !P.part(page, 'import-activate'); i++) await P.press(page, 'question-main');
  const spent = P.plain(P.part(page, 'import-summary-spent'));
  assert.match(spent, /US\$\s?0,25/, `${spent} (saved: ${saved.join(', ')})`);
});
