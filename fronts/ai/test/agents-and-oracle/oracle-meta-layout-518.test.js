// #518: an Oracle message's meta line (.oracle-meta, oracle.js messageHtml / runNoticeHtml) is one nowrap flex
// row with overflow: hidden, so in the dock (340 px, 300 px under 1150 px) and the drawer its end was cut with
// no "…": a run notice lost its run-id link, a request card its "Waiting for your click" pill and its "Open"
// link. A meta line must fit its message, wrap, or end in "…" without hiding its links.
// Seam: the whole page (agent-chat-page-harness.js) with the Oracle's drawer open, fed a history through
// api.oracleHistory (as oracle-messages.test.js does); the drawn meta lines are then cascaded with the page's
// stylesheets by @craftorio/ui-kit/test/css-layout.js (no browser; 7 px per character).
// Width: the dock's 340 px column minus .drawer-body's side paddings (36) and .sup-wmsg's (20) and border (3).
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const { parseHtml, styleSheet, layoutOf, elements, describe } = require('@craftorio/ui-kit/test/css-layout.js');

const SHEETS = ['style.css', 'views/oracle/oracle.css'];
const META_WIDTH = 340 - 36 - 20 - 3;
const TS = '2026-12-08T10:05:00.000Z';
const RUN = '20261208-100000-0a1b2c3d';

const NOTICE = { id: 'n1', ts: TS, role: 'system', kind: 'notice', runId: RUN, status: 'running', text: `Run ${RUN} is waiting at the review gate.` };
const REQUEST = {
  id: 'r1', ts: TS, role: 'system', kind: 'request', to: 'backlog', requestKind: 'enrich', pending: true, costUsd: 0.12,
  ref: 'req-1', projectId: 'p1', text: 'Enrich #42 with the acceptance criteria the owner described',
};

test.afterEach(() => I18n.setLanguage('en'));

async function updateMarkup(messages) {
  const api = { oracleHistory: async () => [] };
  const page = await loadPage({ api });
  page.sandbox.NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  page.document.createTreeWalker = () => ({ nextNode: () => false, currentNode: null });
  api.oracleHistory = async () => messages;
  page.run("state.view = 'workflows'");
  page.sandbox.OracleChat.open();
  await settle(20);
  const el = page.$('#oracle-drawer');
  assert.equal(el === null, false, 'the Oracle\'s drawer is on the page');
  return parseHtml(String(el.querySelector('#oracle-events-drawer').innerHTML));
}

for (const [name, message, link] of [
  ['a run notice', NOTICE, 'data-oracle-open-run'],
  ['a request card', REQUEST, 'data-oracle-open-request'],
]) {
  test(`#518 ${name}'s meta line fits the Oracle's dock without cutting its link`, { timeout: 60000 }, async () => {
    const markup = await updateMarkup([message]);
    const metas = elements(markup).filter((e) => e.classes.has('oracle-meta'));
    assert.equal(metas.length, 1, `one .oracle-meta line, got ${metas.length}`);
    const [meta] = metas;
    assert.equal(elements(markup).some((e) => link in e.attrs), true, `the update carries its ${link} link: ${describe(meta)}`);
    const L = layoutOf(styleSheet(SHEETS));
    const problems = L.overflows(meta, META_WIDTH);
    assert.deepEqual(problems, [], `in a ${META_WIDTH}px message the meta line is cut (overflow: hidden, no "…", its link hidden):\n${problems.join('\n')}`);
  });
}
