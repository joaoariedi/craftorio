// #121 acceptance tests (written before the code): the Oracle's activity feed stays in English in the
// Português (Brasil) interface: the routine run notices ("Run … finished success, cost $0.40."), the wake-up
// line ("Woken by 1 run event."), a delegation's meta ("Asked the Product Owner"), an action card's
// requester ("You asked for it") and an answer's meta ("simulated").
// Seam: the Oracle's own history (createOracle's wake, packages/engine/domains/oracle/oracle.js, simulated:
// no model is called; its notice from oracle-wake.js routineNotice) with the engine in pt-BR, drawn by the
// whole page (agent-chat-page-harness.js) in pt-BR in the Oracle's drawer. Whether the engine records the
// text in the interface language or the drawer composes it, what the drawer shows must be Portuguese.
// English is checked as a guard.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const RUN = '20261128-120000-0a1b2c3d';
const firstMatch = (re, text) => { const m = re.exec(text); return m === null ? '' : m[0]; };
const textOf = (el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();

test.afterEach(() => I18n.setLanguage('en'));

// the Oracle's history after a simulated wake-up with one routine notice, in `lang`
async function oracleHistory(t, lang) {
  const oracle = require('@craftorio/engine/domains/oracle/oracle');
  const { routineNotice } = require('@craftorio/engine/domains/oracle/oracle-wake');
  I18n.setLanguage(lang);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-feed-121-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const o = oracle.createOracle({
    dir: () => dir,
    tools: () => [],
    bridge: { start: async () => { throw new Error('not needed'); } },
    mcpCommand: () => { throw new Error('not needed'); },
    skillsDirs: () => [],
    resolveCommand: () => { throw new Error('not needed'); },
    refuseReal: () => { throw new Error('Simulation only: no real model in tests.'); },
    agent: () => ({ model: 'claude-opus-5-5', effort: 'high' }),
    settings: () => ({ oracle: { dailyBudgetUsd: 1 }, language: { interface: lang } }),
  });
  t.after(() => o.release());
  const notice = routineNotice({ type: 'workflow.finished', run_id: RUN, status: 'success', summary: { cost_usd: 0.4 } }, 'finished');
  await o.wake({ lines: [`12:00:00 ${RUN}: gate review waits for the owner`], runIds: [RUN], notices: [notice], mock: true });
  return JSON.parse(JSON.stringify(o.history()));
}

const EXTRA = [
  { id: 'd1', ts: '2026-11-28T12:01:00.000Z', role: 'system', kind: 'delegation', to: 'product-owner', question: 'Plan the backlog', text: 'Done.', costUsd: 0.1 },
  { id: 'a1', ts: '2026-11-28T12:02:00.000Z', role: 'oracle', kind: 'action', action: { id: 'x1', title: 'Retry the run', status: 'proposed', requestedBy: 'owner', change: 'retry', where: RUN, why: 'it failed' } },
];

async function feed(t, lang) {
  const messages = [...await oracleHistory(t, lang), ...EXTRA];
  // the history arrives once the page has loaded: the mini DOM has no tree walker, so the answers' text is
  // not turned into links here (decorate), and the page's first draw runs before this stub
  const api = { oracleHistory: async () => [] };
  const page = await loadPage({ api });
  page.sandbox.NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  page.document.createTreeWalker = () => ({ nextNode: () => false, currentNode: null });
  api.oracleHistory = async () => messages;
  page.sandbox.__lang = lang;
  page.run('I18n.setLanguage(__lang)');
  page.run("state.view = 'workflows'");
  page.sandbox.OracleChat.open();
  await settle(20);
  const drawer = page.$('#oracle-drawer');
  assert.equal(drawer === null, false, 'the Oracle\'s drawer is on the page');
  return { drawer, notice: page.$('#oracle-drawer [data-testid="oracle-run-notice"]'), all: textOf(drawer) };
}

test('#121 pt-BR: the Oracle\'s feed does not say a run "finished … cost" in English', { timeout: 60000 }, async (t) => {
  const { notice } = await feed(t, 'pt-BR');
  assert.ok(notice, 'Updates shows the run notice');
  assert.equal(firstMatch(/\bSucceeded\b|\bView run\b/, textOf(notice)), '', textOf(notice));
  assert.equal(notice.querySelector("a").getAttribute("data-oracle-open-run"), RUN);
});

test('#121 pt-BR: the Oracle\'s feed does not say "Woken by … run event"', { timeout: 60000 }, async (t) => {
  const { drawer } = await feed(t, 'pt-BR');
  // the wake-up's own line (the simulated answer under it quotes the events as the Oracle read them)
  const wake = Array.from(drawer.querySelectorAll('.oracle-wake summary')).map(textOf).join(' | ');
  assert.notEqual(wake, '', 'the feed shows the wake-up');
  assert.equal(firstMatch(/Woken by \d+ run events?/, wake), '', wake);
});

test('#121 pt-BR: the Oracle\'s feed does not say "Asked the Product Owner" nor "You asked for it"', { timeout: 60000 }, async (t) => {
  const { all } = await feed(t, 'pt-BR');
  assert.equal(firstMatch(/Asked the [A-Z]\w+|You asked for it/, all), '', all.slice(0, 600));
});

// "tokens" is also the Portuguese word (pt-BR.json uses it), so only "simulated" marks the English meta
test('#121 pt-BR: an Oracle answer\'s meta does not say "simulated"', { timeout: 60000 }, async (t) => {
  const { drawer } = await feed(t, 'pt-BR');
  const meta = Array.from(drawer.querySelectorAll('.oracle-msg .oracle-meta')).map(textOf).join(' | ');
  assert.notEqual(meta, '', 'the feed has an answer of the Oracle');
  assert.equal(firstMatch(/\bsimulated\b/, meta), '', meta);
});

test('#121 guard: in English the Oracle\'s feed says the run finished and what woke it', { timeout: 60000 }, async (t) => {
  const { notice, all } = await feed(t, 'en');
  assert.match(textOf(notice), /Succeeded.*View run/);
  assert.match(all, /Woken by 1 run event/);
  assert.match(all, /Asked the Product Owner/);
});
