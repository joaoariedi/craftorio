// #660: the agents' chat (agent-chat.js) draws only the last messages of a conversation, so a long
// history (the Oracle's dock had 1,233 messages, 61% of the page's elements) does not grow the page.
// Written before the fix: the component draws every message and redraws the whole list on each one.
//
// The contract:
// - a conversation draws its last 40 messages ([data-testid="agent-chat-message"]); the history
//   itself is kept whole by the view;
// - "Show earlier" ([data-testid="agent-chat-earlier"]) draws the 40 before, as many times as asked;
// - a new message is added at the end and removes the oldest one drawn past the limit: the count of
//   drawn messages stays the same however many arrive;
// - a message is drawn once: a message already drawn keeps its element when a new one arrives;
// - Home's Oracle dock starts closed and draws none of the history until the person opens it
//   ([data-testid="oracle-dock-toggle"]); the choice is remembered (localStorage craftorio.oracleDock).
//
// Tests run agent-chat.js in a vm sandbox with test/mini-dom.js (a small real DOM); the dock's test
// loads the whole page (agent-chat-page-harness.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox.js');
const { createDom } = require('../mini-dom');
const { loadPage, settle } = require('../agent-chat-page-harness');

const RENDERER = path.join(__dirname, '..', '..');
const LIMIT = 40;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function mount() {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    esc,
    errMsg: (e) => String(e?.message || e),
    fmtCost: (n) => `$${(Number(n) || 0).toFixed(2)}`,
    markdownHtml: (s) => `<p>${esc(s)}</p>`,
  };
  const dom = createDom({ window: sandbox });
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.document = dom.document;
  Object.assign(sandbox, dom.classes);
  vm.createContext(withI18n(sandbox));
  vm.runInContext(fs.readFileSync(path.join(RENDERER, 'agent-chat.js'), 'utf8'), sandbox, { filename: 'agent-chat.js' });
  const container = dom.document.createElement('div');
  dom.document.body.appendChild(container);
  const chat = sandbox.AgentChat.create(container, { agent: 'Oracle', send: async () => ({}) });
  const drawn = () => container.querySelectorAll('[data-testid="agent-chat-message"]');
  const earlier = () => container.querySelector('[data-testid="agent-chat-earlier"]');
  return { chat, container, drawn, earlier };
}

// a conversation of n messages, the owner's and the agent's in turn, each with its number in the text
const history = (n, from = 0) => Array.from({ length: n }, (_, k) => {
  const i = from + k;
  return { role: i % 2 ? 'oracle' : 'user', text: `message ${i}`, ts: new Date(Date.UTC(2026, 9, 2) + i * 60000).toISOString() };
});
const numberOf = (el) => Number(/message (\d+)/.exec(el.textContent)?.[1]);

test('#660 a history of 1,500 messages draws only its last 40', () => {
  const { chat, drawn } = mount();
  chat.setMessages(history(1500));
  const els = drawn();
  assert.equal(els.length, LIMIT, `the chat draws ${LIMIT} messages, not the whole history (drew ${els.length})`);
  assert.equal(numberOf(els[0]), 1500 - LIMIT, 'the first message drawn is the 40th from the end');
  assert.equal(numberOf(els.at(-1)), 1499, 'the last message drawn is the newest');
});

test('#660 "Show earlier" draws the 40 messages before, as many times as asked', () => {
  const { chat, drawn, earlier } = mount();
  chat.setMessages(history(1500));
  assert.ok(earlier(), 'a long history shows "Show earlier" ([data-testid="agent-chat-earlier"])');
  earlier().click();
  assert.equal(drawn().length, 2 * LIMIT, 'one click draws 40 more');
  assert.equal(numberOf(drawn()[0]), 1500 - 2 * LIMIT);
  earlier().click();
  assert.equal(drawn().length, 3 * LIMIT, 'a second click draws 40 more again');
});

test('#660 100 new messages keep the count of messages drawn', () => {
  const { chat, drawn } = mount();
  let list = history(1500);
  chat.setMessages(list);
  for (let i = 0; i < 100; i++) {
    list = [...list, ...history(1, 1500 + i)];
    chat.setMessages(list);
  }
  assert.equal(drawn().length, LIMIT, `after 100 new messages the chat still draws ${LIMIT} (drew ${drawn().length})`);
  assert.equal(numberOf(drawn().at(-1)), 1599, 'the newest message is drawn');
});

test('#660 a message is drawn once: a new message keeps the elements of those already drawn', () => {
  const { chat, drawn } = mount();
  const list = history(10);
  chat.setMessages(list);
  const before = [...drawn()];
  chat.setMessages([...list, ...history(1, 10)]);
  const after = [...drawn()];
  assert.equal(after.length, 11);
  before.forEach((el, i) => assert.equal(after[i], el, `message ${i} keeps its element (it was drawn again)`));
});

test('#660 Home opens with the Oracle dock closed: none of a 1,500-message history is drawn until one click opens it', async () => {
  // the history arrives on the reload below, once the page has what the Oracle's markup needs
  let messages = [];
  const page = await loadPage({ api: { oracleHistory: () => messages } });
  messages = history(1500);
  // mini-dom has no TreeWalker: the Oracle's link decoration (oracle.js decorate) finds no text here
  page.run('globalThis.NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }; document.createTreeWalker = () => ({ nextNode: () => false, currentNode: null })');
  page.run("state.view = 'dashboard'");
  await page.sandbox.OracleChat.reload();
  await settle();
  const dock = page.$('#oracle-dock');
  assert.ok(dock, 'Home has the Oracle dock');
  const drawn = dock.querySelectorAll('[data-testid="agent-chat-message"]').length;
  assert.equal(drawn, 0, `the closed dock draws no message of the history (drew ${drawn})`);
  // one click on the dock's toggle opens it: the last 40 messages, and the choice is remembered
  page.$('[data-testid="oracle-dock-toggle"]').click();
  await settle();
  const opened = dock.querySelectorAll('[data-testid="agent-chat-message"]').length;
  assert.equal(opened, LIMIT, `the opened dock draws the last ${LIMIT} messages (drew ${opened})`);
  assert.equal(page.sandbox.localStorage.getItem('craftorio.oracleDock'), 'open', 'this computer remembers the dock open');
  page.$('[data-testid="oracle-dock-toggle"]').click();
  await settle();
  assert.equal(dock.querySelectorAll('[data-testid="agent-chat-message"]').length, 0, 'closed again, the dock keeps no message drawn');
  assert.equal(page.sandbox.localStorage.getItem('craftorio.oracleDock'), 'closed');
});
