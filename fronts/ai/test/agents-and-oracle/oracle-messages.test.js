// #416 acceptance tests (written before the code): the Oracle's screen.
// - The question box has an accessible "Your question" label tied to its text box, and the keyboard hint (Enter
//   sends, Shift+Enter a new line, paste a screenshot) is text below the box, not its placeholder.
// - A finished run reads as one sentence naming its issue (key and title, a link), not its run id; runs that
//   finish together are grouped ("2 runs finished"); money goes through I18n.formatCost.
// - The suggested questions are buttons at the start of a conversation, even with run notices in it.
// Seam: the whole page (agent-chat-page-harness.js) with the Oracle's drawer open, fed a history through
// api.oracleHistory, as oracle-feed-ptbr-121.test.js does.
// Assumed data shape: a run notice in the history is { role: 'system', kind: 'notice', runId, status,
// runCostUsd, text, issueKey, issueTitle } (packages/engine/domains/oracle/oracle.js posts it; issueKey and
// issueTitle are new, see packages/engine/test/oracle/oracle-wake-issue-416.test.js). `text` keeps today's
// engine wording with the run id, so the drawer composes the sentence from the fields.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const RUN_A = '20261208-100000-0a1b2c3d';
const RUN_B = '20261208-100100-4e5f6a7b';
const TS = '2026-12-08T10:05:00.000Z';
const textOf = (el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const notice = (id, runId, issueKey, issueTitle, cost) => ({
  id, ts: TS, role: 'system', kind: 'notice', runId, status: 'success', runCostUsd: cost, issueKey, issueTitle,
  text: `Run ${runId} finished Success, cost $${cost.toFixed(2)}.`,
});
const ONE = [notice('n1', RUN_A, 'L-1', 'Fix the login button', 1234.5)];
const TWO = [notice('n1', RUN_A, 'L-1', 'Fix the login button', 0.4), notice('n2', RUN_B, '#12', 'Show the price table', 0.6)];

test.afterEach(() => I18n.setLanguage('en'));

// the Oracle's drawer in English with `messages` as its history
// (`lang`: the interface language; `service`: what oracle:state answers)
async function drawer(messages, { lang = 'en', service = null } = {}) {
  const api = { oracleHistory: async () => [], ...(service ? { oracleState: async () => ({ ...service }) } : {}) };
  const page = await loadPage({ api });
  page.sandbox.NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  page.document.createTreeWalker = () => ({ nextNode: () => false, currentNode: null });
  api.oracleHistory = async () => messages;
  I18n.setLanguage(lang);
  page.run(`I18n.setLanguage('${lang}')`);
  page.run("state.view = 'workflows'");
  page.sandbox.OracleChat.open();
  await settle(20);
  const el = page.$('#oracle-drawer');
  assert.equal(el === null, false, 'the Oracle\'s drawer is on the page');
  return { page, el };
}

// ---- the question box: its label and the keyboard hint ----------------------------------------------

test('#416 the question box has an accessible <label> "Your question" bound to its text box', { timeout: 60000 }, async () => {
  const { page } = await drawer([]);
  const label = page.$('#oracle-drawer label[for="oracle-q-drawer"]');
  assert.equal(label === null, false, 'a <label for="oracle-q-drawer"> is in the drawer');
  assert.equal(textOf(label), 'Your question');
});

test('#416 the question box\'s placeholder no longer carries the keyboard hint', { timeout: 60000 }, async () => {
  const { page } = await drawer([]);
  const box = page.$('#oracle-q-drawer');
  assert.equal(box === null, false, 'the question box is in the drawer');
  const placeholder = String(box.getAttribute('placeholder') || '');
  assert.equal(placeholder.includes('Enter'), false, placeholder);
});

test('#416 the keyboard hint (Shift+Enter, paste a screenshot) is text below the question box', { timeout: 60000 }, async () => {
  const { el } = await drawer([]);
  const html = String(el.innerHTML);
  const at = html.indexOf('id="oracle-q-drawer"');
  assert.notEqual(at, -1, 'the question box is in the drawer');
  const after = html.slice(html.indexOf('</textarea>', at)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.equal(/Shift\s*\+\s*Enter/.test(after), true, 'the hint names Shift+Enter after the box');
  assert.equal(/screenshot/i.test(after), true, 'the hint names pasting a screenshot after the box');
});

// ---- run events as sentences --------------------------------------------------------------------------

test('#416 a finished run names its issue key and title as a link', { timeout: 60000 }, async () => {
  const { el } = await drawer(ONE);
  const links = Array.from(el.querySelectorAll('#oracle-events-drawer a')).map(textOf);
  assert.equal(links.some((s) => s.includes('L-1') && s.includes('Fix the login button')), true, links.join(' | '));
});

test('#416 a finished run\'s sentence does not show the raw run id', { timeout: 60000 }, async () => {
  const { el } = await drawer(ONE);
  const log = textOf(el.querySelector('#oracle-events-drawer'));
  assert.equal(log.includes('L-1'), true, log);
  assert.equal(log.includes(RUN_A), false, log);
});

test('#416 a finished run\'s cost is formatted by I18n.formatCost ("$1,234.50" in English)', { timeout: 60000 }, async () => {
  const { el } = await drawer(ONE);
  const log = textOf(el.querySelector('#oracle-events-drawer'));
  assert.equal(log.includes('$1,234.50'), true, log);
});

test('#416 two runs that finish together read as one group, "2 runs finished"', { timeout: 60000 }, async () => {
  const { el } = await drawer(TWO);
  const log = textOf(el.querySelector('#oracle-events-drawer'));
  assert.equal(/\b2 runs finished\b/.test(log), true, log);
  assert.equal(log.includes('L-1'), true, `the group names the first issue: ${log}`);
  assert.equal(log.includes('#12'), true, `the group names the second issue: ${log}`);
});

// ---- the suggested questions at the start of a conversation ------------------------------------------

test('#416 the suggested questions are buttons at the start of a conversation that only has run notices', { timeout: 60000 }, async () => {
  const { el } = await drawer(ONE);
  const buttons = Array.from(el.querySelectorAll('button[data-testid="oracle-suggestion"]')).map(textOf);
  assert.equal(buttons.length, 4, buttons.join(' | '));
  assert.equal(buttons.includes('What happened overnight?'), true, buttons.join(' | '));
});

test('#416 guard: an empty conversation shows the four suggested questions as buttons', { timeout: 60000 }, async () => {
  const { el } = await drawer([]);
  assert.equal(el.querySelectorAll('button[data-testid="oracle-suggestion"]').length, 4);
});

test('#416 a question asked ends the start of the conversation: no suggested questions', { timeout: 60000 }, async () => {
  const { el } = await drawer([...ONE, { id: 'q1', ts: TS, role: 'user', text: 'Why did it cost so much?' }]);
  assert.equal(el.querySelectorAll('button[data-testid="oracle-suggestion"]').length, 0);
});

// ---- pt-BR ------------------------------------------------------------------------------------------

test('#416 pt-BR: the label reads "Sua pergunta" and two runs that finish together read "2 execuções terminaram"', { timeout: 60000 }, async () => {
  const { page, el } = await drawer(TWO, { lang: 'pt-BR' });
  assert.equal(textOf(page.$('#oracle-drawer label[for="oracle-q-drawer"]')), 'Sua pergunta');
  const log = textOf(el.querySelector('#oracle-events-drawer'));
  assert.equal(log.includes('2 execuções terminaram'), true, log);
});

test('#416 pt-BR: a finished run reads "<issue> terminou" with no run id', { timeout: 60000 }, async () => {
  const { el } = await drawer(ONE, { lang: 'pt-BR' });
  const log = textOf(el.querySelector('#oracle-events-drawer'));
  assert.equal(/L-1 Fix the login button terminou/.test(log), true, log);
  assert.equal(log.includes(RUN_A), false, log);
});

// ---- a failed run, the read-only drawer -------------------------------------------------------------

test('#416 a failed run of an issue still shows why it failed', { timeout: 60000 }, async () => {
  const failed = {
    ...notice('n1', RUN_A, 'L-1', 'Fix the login button', 0.4), status: 'failed',
    text: `Run ${RUN_A} of L-1 Fix the login button finished Failed, cost $0.40 (npm test exited with code 1).`,
  };
  const { el } = await drawer([failed]);
  const log = textOf(el.querySelector('#oracle-events-drawer'));
  assert.equal(log.includes('L-1'), true, log);
  assert.equal(log.includes('npm test exited with code 1'), true, `the failure's reason is in the feed: ${log}`);
});

test('#416 unavailable (another app process owns the Oracle): no question label or keyboard hint without the box', { timeout: 60000 }, async () => {
  const { page } = await drawer([], { service: { owner: { self: false, pid: 4242 } } });
  const hiddenOrGone = (sel) => { const n = page.$(sel); return n === null || n.closest('.hidden') !== null; };
  assert.equal(hiddenOrGone('#oracle-q-drawer'), true, 'the question box is hidden');
  assert.equal(hiddenOrGone('#oracle-drawer label[for="oracle-q-drawer"]'), true, 'the label is hidden with the box');
  assert.equal(hiddenOrGone('#oracle-drawer [data-testid="oracle-question-hint"]'), true, 'the hint is hidden with the box');
});


test('Oracle triggers open Updates and count unread updates separately from conversation replies', async () => {
  let readAt = TS;
  const updateTime = '2026-12-08T10:06:00.000Z';
  const answerTime = '2026-12-08T10:07:00.000Z';
  let history = [];
  const page = await loadPage({ api: {
    oracleHistory: () => history,
    oracleState: () => ({ readAt }),
    markOracleRead: async ({ at }) => { readAt = at; },
  } });
  page.sandbox.NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  page.document.createTreeWalker = () => ({ nextNode: () => false, currentNode: null });
  page.run("state.view = 'workflows'");
  history = [
    { ...ONE[0], ts: updateTime },
    { id: 'answer', ts: answerTime, role: 'oracle', text: 'An unread answer' },
  ];
  await page.sandbox.OracleChat.reload();
  const sidebar = page.$('[data-testid="sidebar-oracle"]');
  const rail = page.$('[data-testid="rail-oracle"]');
  const drawer = page.$('#oracle-drawer');
  const updates = page.$('#oracle-updates-drawer');
  const events = page.$('#oracle-events-drawer');
  const conversation = page.$('#oracle-chat-drawer');
  const badge = () => textOf(page.$('#nav-oracle-count'));
  assert.equal(badge(), '2');
  assert.equal(textOf(rail.querySelector('strong')), '2');

  rail.click();
  await settle();
  assert.equal(sidebar.getAttribute('aria-expanded'), 'true');
  assert.equal(drawer.getAttribute('aria-hidden'), 'false');
  assert.equal(updates.classList.contains('hidden'), false);
  assert.match(textOf(events), /Fix the login button/);
  assert.doesNotMatch(textOf(events), /An unread answer/);
  assert.equal(conversation.classList.contains('hidden'), true);
  assert.equal(page.callsTo('markOracleRead').length, 0);

  events.querySelector('[data-read]').click();
  assert.equal(badge(), '1');
  await page.sandbox.OracleChat.reload();
  assert.equal(badge(), '1');
  assert.equal(page.callsTo('markOracleRead').length, 0);

  drawer.querySelector('[data-testid="oracle-conversation"]').click();
  assert.equal(updates.classList.contains('hidden'), true);
  assert.equal(conversation.classList.contains('hidden'), false);
  assert.match(textOf(conversation), /An unread answer/);
  assert.doesNotMatch(textOf(conversation), /Fix the login button/);
  assert.equal(readAt, answerTime);
  assert.equal(badge(), '');
  assert.equal(page.callsTo('askOracle').length, 0);

  page.$('#btn-oracle-close').click();
  assert.equal(rail.getAttribute('aria-expanded'), 'false');
  await page.sandbox.OracleChat.reload();
  assert.equal(badge(), '');

  page.run("state.view = 'dashboard'");
  sidebar.click();
  assert.equal(page.$('#oracle-dock').classList.contains('closed'), false);
  assert.equal(page.$('#oracle-dock [data-testid="oracle-activity"]').getAttribute('aria-pressed'), 'true');
  assert.equal(drawer.getAttribute('aria-hidden'), 'true');
  sidebar.click();
  assert.equal(page.$('#oracle-dock').classList.contains('closed'), true);
  assert.equal(page.sandbox.localStorage.getItem('craftorio.oracleDock'), 'closed');
});
