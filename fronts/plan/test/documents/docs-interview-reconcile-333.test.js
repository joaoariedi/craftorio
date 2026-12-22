// #333 review 2: the interview kept by run id is caught up with the run's log when its document is opened again
// (docs.js drops a run's events while its document is not open). The page part of docs-interview.js (controller)
// evaluated in a vm context, with app.js's globals (t, esc, api) and the DOM it touches faked.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', '..', 'views', 'docs', 'docs-interview.js');
const QUESTIONS = [
  { id: 'pain', q: 'O que dói?', options: [{ id: 'a', label: 'A', recommended: true }, { id: 'b', label: 'B' }] },
  { id: 'where', q: 'Onde?', options: [{ id: 'a', label: 'Aqui', recommended: true }, { id: 'b', label: 'Ali' }] },
];

function page(api, localStorage) {
  const box = { hidden: true, innerHTML: '', dataset: {}, addEventListener() {}, classList: { toggle() {} } };
  const sandbox = {
    structuredClone, console, localStorage,
    esc: (s) => String(s),
    t: (k, p) => (p ? `${k} ${JSON.stringify(p)}` : k),
    api,
    document: { querySelector: (sel) => (sel === '#docs-interview-box' ? box : null) },
    DocsRun: { RUN_ENDED: ['run.finished', 'run.failed', 'run.cancelled'] },
    DocsPanels: { nextStepBar: () => '' },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), sandbox);
  return sandbox.DocsInterview;
}

const tick = () => new Promise((r) => setImmediate(r));
const doc = (extra = {}) => ({ runId: 'r1', item: 'i1', doc: 'intent', data: { source: { markdown: '# x\n' } }, events: [], messages: [], problems: [], gate: null, ...extra });

// the interview asked, then the document opened again (another object, as docs.js's openDoc builds) after `left`
async function reopened(api, left, reload = async () => {}) {
  const m = page(api);
  const docs = { open: null, projectId: 'p' };
  const c = m.controller({ docs, renderGate() {}, error() {}, reload });
  const first = doc();
  docs.open = first;
  c.event(first, { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions: QUESTIONS } });
  left(first.interview, m);
  c.clear(); // the list
  const again = doc();
  docs.open = again;
  return { m, c, again };
}

test('#333 the completed interview defers to the document when reopened after drafting', async () => {
  const events = [
    { type: 'approval.requested', step_id: 'interview_answers', approval_id: 'a1' },
    { type: 'approval.resolved', approval_id: 'a1' },
    { type: 'step.started', step_id: 'draft', ts: '2026-12-07T10:00:00.000Z' },
    { type: 'step.finished', step_id: 'draft', ts: '2026-12-07T10:01:48.000Z' },
  ];
  let reloads = 0;
  const { c, again } = await reopened(
    { runEvents: async () => events },
    (iv, m) => { iv.s = m.finish(m.confirm(iv.s)); },
    async () => { reloads++; },
  );
  c.render(again);
  await tick();
  assert.equal(again.interview, null);
  assert.equal(reloads, 1);
});

test('#333 reopened while the draft is still being written: the writing card stays', async () => {
  const events = [
    { type: 'approval.requested', step_id: 'interview_answers', approval_id: 'a1' },
    { type: 'approval.resolved', approval_id: 'a1' },
    { type: 'step.started', step_id: 'draft' },
  ];
  const { c, again } = await reopened({ runEvents: async () => events }, (iv, m) => { iv.s = m.finish(m.confirm(iv.s)); });
  c.render(again);
  await tick();
  assert.equal(again.interview.s.phase, 'writing');
});

test('#333 reopened after the correction was rewritten while left: the new understanding to confirm', async () => {
  const events = [
    { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions: QUESTIONS } },
    { type: 'approval.requested', step_id: 'interview_answers', approval_id: 'a1' },
    { type: 'approval.resolved', approval_id: 'a1' },
    { type: 'step.finished', step_id: 'interview', output: { understanding: 'U2', questions: QUESTIONS } },
    { type: 'approval.requested', step_id: 'interview_answers', approval_id: 'a2' },
  ];
  const { c, again } = await reopened({ runEvents: async () => events }, (iv, m) => { iv.s = m.adjust(iv.s, 'not this'); });
  c.render(again);
  await tick();
  assert.equal(again.interview.s.phase, 'understanding');
  assert.equal(again.interview.s.understanding, 'U2');
  const m = page({});
  const card = m.boxHtml(again.interview.s);
  assert.match(card, /docs-interview-confirm/);
  assert.match(card, /docs-interview-adjust/);
  assert.match(card, /docs.intent_up_next .*"count":2/);
  assert.doesNotMatch(card, /docs-interview-draft/);
  assert.match(m.boxHtml(null), /docs.intent_preparing/);
  assert.doesNotMatch(m.boxHtml(null), /docs-interview-draft/);
  const first = m.confirm(again.interview.s);
  const firstHtml = m.boxHtml(first);
  assert.match(firstHtml, /docs-interview-option/);
  assert.match(firstHtml, /data-recommended="true"/);
  assert.doesNotMatch(firstHtml, /docs-interview-draft-line/);
  const second = m.proceed(m.answer(first, 'a'));
  const secondHtml = m.boxHtml(second);
  assert.match(secondHtml, /docs-intent-question/);
  assert.match(secondHtml, /docs.intent_question_number .*"num":2/);
  assert.doesNotMatch(secondHtml, /docs-interview-draft/);
  assert.match(secondHtml, /data-answered="true"/);
  const writing = m.boxHtml(m.finish(second));
  assert.match(writing, /docs.intent_writing/);
  assert.doesNotMatch(writing, /docs-interview-draft|docs.interview_stop_and_back|docs-interview-idea/);
  const ready = m.boxHtml(m.ready(m.finish(second)));
  assert.match(ready, /<details class="docs-question-idea">/);
  assert.match(ready, /data-tag="answered"/);
});

test('#333 reopened after the run ended while left: the interview is gone', async () => {
  const events = [{ type: 'approval.resolved', approval_id: 'a1' }, { type: 'run.finished' }];
  const { c, again } = await reopened({ runEvents: async () => events }, (iv, m) => { iv.s = m.finish(m.confirm(iv.s)); });
  c.render(again);
  await tick();
  assert.equal(again.interview, null);
});

test('#333 reopened with new answers waiting and the edit gate waiting: they are sent, problems and chat kept', async () => {
  const calls = [];
  const api = {
    runEvents: async () => [],
    requestEdit: async (...a) => { calls.push(a); return { output: { source_text: '# y\n', reply: 'Feito.' } }; },
    applyDocRequest: async () => ({ problems: [{ line: 1, message: 'p' }] }),
  };
  const { c, again } = await reopened(api, (iv, m) => {
    iv.s = m.finish(m.confirm(iv.s));
    iv.more = { text: 'Build the answers:\n1. A', answers: '1. A' };
    iv.ui.waiting = true;
  });
  again.gate = { step_id: 'edit', approval_id: 'e1' };
  c.render(again);
  await tick(); await tick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'e1');
  assert.equal(again.problems.length, 1);
  assert.deepEqual(Array.from(again.messages, (x) => `${x.role}:${x.text}`),['user:1. A', 'agent:Feito.']);
  assert.equal(again.interview.s.phase, 'ready');
});

test('#333 a reload restores answers and position only for the same pending interview', async () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  async function loadGate(id) {
    const o = doc();
    const m = page({ runEvents: async () => [
      { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions: QUESTIONS } },
    ] }, storage);
    const c = m.controller({ docs: { open: o, projectId: 'p' }, renderGate() {}, error() {} });
    c.event(o, { type: 'approval.requested', step_id: 'interview_answers', approval_id: id });
    await tick();
    return { o, m, c };
  }
  const { o, m, c } = await loadGate('a1');
  o.interview.s = m.answer(m.confirm(o.interview.s), 'a');
  c.click(() => ({ dataset: { docsInterviewNext: 'answer-next' } }));
  const restored = await loadGate('a1');
  assert.equal(restored.o.interview.s.index, 1);
  assert.equal(restored.o.interview.s.answers.pain, 'a');
  assert.equal((await loadGate('a2')).o.interview.s.phase, 'understanding');
  c.event(o, { type: 'approval.resolved', approval_id: 'a1' });
  assert.equal(store.size, 0);
});

test('#333 the document never left: the run log is not read again', async () => {
  let reads = 0;
  const m = page({ runEvents: async () => { reads++; return []; } });
  const docs = { open: null };
  const c = m.controller({ docs, renderGate() {}, error() {} });
  const o = doc();
  docs.open = o;
  c.event(o, { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions: QUESTIONS } });
  o.interview.s = m.finish(m.confirm(o.interview.s));
  c.render(o);
  await tick();
  assert.equal(reads, 0);
  assert.equal(o.interview.s.phase, 'writing');
});

// "Answer more questions" from the ready card: the answers changed, the edit gate waiting (review 3)
function moreAnswers(m, c, o) {
  c.event(o, { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions: QUESTIONS } });
  const iv = o.interview;
  iv.s = m.answer(m.confirm(iv.s), 'a');
  iv.sent = { pain: 'a' }; // the first `write` answer sent this one
  iv.s = m.answer({ ...iv.s, index: 1 }, 'b');
  iv.after = true;
  o.gate = { step_id: 'edit', approval_id: 'e1' };
  c.click(() => ({ dataset: { docsInterviewNext: 'done' }, disabled: false }));
}

test('#333 reopened while "Answer more questions" is out: no "Draft ready" before the rewrite, then the shown document read again', async () => {
  let arrive;
  let reloads = 0;
  const events = [
    { type: 'approval.requested', step_id: 'interview_answers', approval_id: 'a1' },
    { type: 'approval.resolved', approval_id: 'a1' },
    { type: 'step.finished', step_id: 'draft' },
  ];
  const api = {
    runEvents: async () => events,
    requestEdit: () => new Promise((r) => { arrive = () => r({ output: { source_text: '# y\n', reply: 'Feito.' } }); }),
    applyDocRequest: async () => ({ problems: [] }),
  };
  const m = page(api);
  const docs = { open: null, projectId: 'p' };
  const c = m.controller({ docs, renderGate() {}, error() {}, reload: async () => { reloads++; } });
  const first = doc();
  docs.open = first;
  moreAnswers(m, c, first);
  assert.equal(first.interview.ui.sending, true);
  c.clear();
  const again = doc();
  docs.open = again;
  c.render(again);
  await tick();
  assert.notEqual(again.interview.s.phase, 'ready');
  arrive();
  await tick(); await tick(); await tick();
  assert.equal(again.interview.s.phase, 'ready');
  assert.equal(reloads, 1);
});

test('#333 "Answer more questions": the chat shows the new answers in the owner\'s words, not the writer\'s prompt', async () => {
  const api = {
    runEvents: async () => [],
    requestEdit: async () => ({ output: { source_text: '# y\n', reply: 'Feito.' } }),
    applyDocRequest: async () => ({ problems: [] }),
  };
  const m = page(api);
  const docs = { open: null, projectId: 'p' };
  const c = m.controller({ docs, renderGate() {}, error() {}, reload: async () => {} });
  const o = doc();
  docs.open = o;
  moreAnswers(m, c, o);
  await tick(); await tick();
  assert.deepEqual(Array.from(o.messages, (x) => `${x.role}:${x.text}`), ['user:Onde? Ali', 'agent:Feito.']);
});

// review 3 (test writer): the chat shown belongs to the document open; the interview's request never writes into
// another document's chat
test('#333 "Answer more questions" out while another document is open: that document\'s chat gets none of the interview\'s messages', async () => {
  let arrive;
  const shownChats = []; // [the document open, the messages set] at each chat update
  const api = {
    runEvents: async () => [],
    requestEdit: () => new Promise((r) => { arrive = () => r({ output: { source_text: '# y\n', reply: 'Feito.' } }); }),
    applyDocRequest: async () => ({ problems: [] }),
  };
  const m = page(api);
  const docs = { open: null, projectId: 'p' };
  docs.chat = { setMessages: (list) => shownChats.push([docs.open?.item, Array.from(list || [], (x) => x.text)]) };
  const c = m.controller({ docs, renderGate() {}, error() {}, reload: async () => {} });
  const first = doc();
  docs.open = first;
  moreAnswers(m, c, first);
  c.clear();
  const other = doc({ runId: 'r2', item: 'i2', messages: [{ role: 'user', text: 'mine' }] });
  docs.open = other;
  const before = shownChats.length;
  arrive();
  await tick(); await tick(); await tick();
  const intoOther = shownChats.slice(before).filter(([item]) => item === 'i2');
  assert.deepEqual(intoOther, []);
  assert.deepEqual(Array.from(other.messages, (x) => x.text), ['mine']);
});

test('#333 "Answer more questions" then "Done, go ahead and write" with no answer at all: no empty bubble in the chat', async () => {
  const api = {
    runEvents: async () => [],
    requestEdit: async () => ({ output: { source_text: '# y\n', reply: 'Feito.' } }),
    applyDocRequest: async () => ({ problems: [] }),
  };
  const m = page(api);
  const docs = { open: null, projectId: 'p' };
  const c = m.controller({ docs, renderGate() {}, error() {}, reload: async () => {} });
  const o = doc();
  docs.open = o;
  c.event(o, { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions: QUESTIONS } });
  const iv = o.interview;
  iv.s = m.resume(m.ready(m.finish(m.confirm(iv.s)))); // written with no answer, then "Answer more questions"
  iv.sent = {};
  iv.after = true;
  o.gate = { step_id: 'edit', approval_id: 'e1' };
  c.click(() => ({ dataset: { docsInterviewNext: 'done' }, disabled: false }));
  await tick(); await tick();
  const empty = (o.messages || []).filter((x) => x.role === 'user' && !String(x.text || '').trim()).length;
  assert.equal(empty, 0);
});

// the ready card's counts through the real catalogs (i18n.js picks the plural form), not a fake t
function readyCard(lang, answers) {
  const i18n = require('../../../../packages/shared/i18n.js');
  const box = { hidden: true, innerHTML: '', dataset: {}, addEventListener() {}, classList: { toggle() {} } };
  const sandbox = {
    structuredClone, console, esc: (s) => String(s), t: (k, p) => i18n.t(k, p, lang), api: {},
    document: { querySelector: (sel) => (sel === '#docs-interview-box' ? box : null) },
    DocsRun: { RUN_ENDED: [] }, DocsPanels: { nextStepBar: () => '' },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), sandbox);
  const m = sandbox.DocsInterview;
  let s = m.confirm(m.create({ idea: 'x', understanding: 'U', questions: QUESTIONS }));
  for (const a of answers) s = m.proceed(m.answer(s, a));
  if (s.phase !== 'writing') s = m.finish(s);
  return String(m.boxHtml(m.ready(s), {})).replace(/\s+/g, ' ');
}

test('#333 ready card in pt-BR, one answer and one open question: both counts singular', () => {
  const html = readyCard('pt-BR', ['a']);
  assert.match(html, /1 resposta sua já está no texto e 1 pergunta sem resposta virou decisão em aberto, com a recomendação do Escritor\./);
  assert.doesNotMatch(html, /cada uma/);
});

test('#333 ready card in pt-BR, every question answered: the plural answers and no open part', () => {
  const html = readyCard('pt-BR', ['a', 'b']);
  assert.match(html, /2 respostas suas já estão no texto\. Você pode ler cada seção e pedir mudanças/);
  assert.doesNotMatch(html, /decis(ão|ões) em aberto/);
});

test('#333 ready card in English, no answer and two open questions: the plural open decisions', () => {
  const html = readyCard('en', []);
  assert.match(html, /0 of your answers are already in the text and 2 unanswered questions became open decisions, each with the writer's recommendation\./);
});
