// Dashboard’s AI usage metric shows dollars and tokens together, localized.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('../agent-chat-page-harness');
const { visibleText } = require('../page-pieces');

async function projectStats(lang, costs) {
  const page = await loadPage();
  const startedAt = new Date().toISOString();
  page.sandbox.__lang = lang;
  page.sandbox.__data = {
    projectId: 'p1', active: [], updatedAt: Date.now(),
    runs: costs.map((cost) => ({ projectId: 'p1', startedAt, ...cost })),
  };
  const markup = page.run('I18n.setLanguage(__lang); __data.today = TimeZone.dayKey(__data.updatedAt, TimeZone.current()); homeBlocksHtml(__data)');
  return visibleText(String(markup)).replace(/\s+/g, ' ');
}

test('Dashboard shows the localized tokens and known dollars together', async () => {
  const html = await projectStats('pt-BR', [{ costUsd: 1.5, tokens: { input: 200000, output: 91300, cache_read: 10000 } }]);
  assert.match(html, /1,50/);
  assert.match(html, /291,3k tokens/);
});

test('Dashboard leaves the dollar figure unknown when no run has known pricing', async () => {
  const html = await projectStats('en', [{ costUnknown: true, tokens: { input: 100, output: 20 } }]);
  assert.match(html, /AI usage — 120 tokens/);
});
