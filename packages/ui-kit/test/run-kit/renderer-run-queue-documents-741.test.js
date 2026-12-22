// #741 documents with pending gates count under Needs you and open in the Documents editor.
// The Waiting group lists these documents first, with their title and the reason for waiting.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadApp } = require('../renderer-app-harness');

const load = () => require(path.join(__dirname, '..', '..', 'run-queue.js'));

const CODE_WAITING = { runId: 'r3', title: 'Run waiting for merge', issue: 33, waits: 'merge', pr: 7, prUrl: 'https://github.com/o/r/pull/7', since: '2026-12-13T09:00:00Z' };
const DOCS = [
  { runId: 'd1', title: 'Resumo do mês', item: 'monthly-report', document: 'intent', waitsFor: 'interview', questions: 3, since: '2026-12-13T09:10:00Z' },
  { runId: 'd2', title: 'Painel de custos', item: 'cost-panel', document: 'spec', waitsFor: 'review', since: '2026-12-13T09:20:00Z' },
  { runId: 'd3', title: 'Plano de migração', item: 'migration', document: 'plan', waitsFor: 'sign', since: '2026-12-13T09:30:00Z' },
  { runId: 'd4', title: 'Fila de execuções', item: 'run-queue', document: 'plan', waitsFor: 'issues', since: '2026-12-13T09:40:00Z' },
];

test('#741 indicatorText: the documents on hold are not counted among the waiting runs', () => {
  const { indicatorText } = load();
  const withDocs = indicatorText({ queued: [], waiting: [CODE_WAITING], documents: DOCS });
  assert.match(withDocs, /(^|· )1 waiting\b/);
  assert.doesNotMatch(indicatorText({ queued: [], waiting: [], documents: DOCS }), /waiting/);
});

async function openPanel(queue, { language = null } = {}) {
  const app = loadApp({ api: { runQueue: async () => queue } });
  app.el('#run-queue-panel').classList.add('hidden');
  await app.boot();
  await app.settle(10);
  // after the boot: it applies the settings' interface language (the harness answers getSettings with {}: English)
  if (language) app.sandbox.I18n.setLanguage(language);
  app.el('#nav-run-queue').contains = () => true; // a click inside the button is not a click outside the panel
  await app.click('#nav-run-queue');
  return { app, html: String(app.el('.rq-list').innerHTML || '') };
}

test('#741 pt-BR: Em espera lists documents with their reasons before external waits', async () => {
  const { app, html } = await openPanel({ queued: [], waiting: [CODE_WAITING], documents: DOCS }, { language: 'pt-BR' });
  try {
    assert.deepEqual(
      [
        html.includes('data-testid="run-queue-panel-waiting"'),
        html.includes('Em espera · 5'),
        DOCS.every((d) => html.includes(d.title)),
        html.includes('3 perguntas da entrevista'),
        html.includes('documento pronto'),
        html.includes('pronto para assinar'),
        html.includes('Criar issues'),
        html.includes('write-doc'),
        html.indexOf('data-rq="d4"') < html.indexOf('data-rq="r3"'),
      ],
      [true, true, true, true, true, true, true, false, true],
    );
  } finally {
    app.sandbox.I18n.setLanguage('en');
  }
});

test('#741 the Waiting group contains both a document and an external wait, but only one needs you', async () => {
  const queued = [{ runId: 'q1', title: 'Queued code', reason: 'slot' }];
  const { app, html } = await openPanel({ queued, waiting: [CODE_WAITING], documents: [DOCS[0]] });
  const waiting = html.match(/<details\b[^>]*data-testid="run-queue-panel-waiting"[^>]*>[\s\S]*?<\/details>/)?.[0];
  assert.match(waiting, /Waiting · 2/);
  assert.deepEqual([...waiting.matchAll(/data-rq="([^"]+)"/g)].map(m => m[1]), ['d1', 'r3']);
  assert.match(html, /data-kind="slot"[\s\S]*data-rq="q1"/);
  assert.match(attention(app), /^Needs you<span>1<\/span>/);
});

test('#741 a click on a document of the queue opens it on the Documents screen, not the run screen', async () => {
  const { app } = await openPanel({ queued: [], waiting: [CODE_WAITING], documents: DOCS });
  app.run('window.__shown = []; window.showRun = (id) => { window.__shown.push(id); }');
  app.run('window.__opened = []; window.DocsActions = { openDoc: (item, doc, o) => { window.__opened.push([item, doc, (o && o.runId) || null].join("|")); } }');
  assert.match(app.el('.rq-list').innerHTML, /data-rq="d1"[^>]*data-document="intent"/);
  await app.click('[data-rq="d1"]', { attrs: { 'data-rq': 'd1' }, dataset: { rq: 'd1' }, within: ['#run-queue-panel'] });
  await app.settle(10);
  assert.deepEqual(
    [Array.from(app.run('window.__shown')), Array.from(app.run('window.__opened'))],
    [[], ['monthly-report|intent|d1']],
  );
});

const gate = (runId, approvalId, stepId) => `new Map([['${approvalId}', { run_id: '${runId}', approval_id: '${approvalId}', step_id: '${stepId}' }]])`;
const seedRun = (runId, workflow, document, approvals) => `state.runs.set('${runId}', { run: { id: '${runId}', status: 'running', workflow: '${workflow}', document: ${document}, project: 'demo', startedAt: Date.now() }, approvals: ${approvals}, steps: new Map() });`;

const attention = (app) => app.el('#nav-run-queue').innerHTML;
const cards = (app) => app.el('#nav-runs').innerHTML;
const countRow = (html, id) => html.split('data-rq="' + id + '"').length - 1;

test('#741 a document gate counts once under Needs you even if the run is already active', async () => {
  const staleWaiting = { runId: 'd1', waits: 'gate', gate: 'interview_answers:1' };
  const docs = [{ ...DOCS[0], gate: 'interview_answers:1' }];
  const app = loadApp({ api: { runQueue: async () => ({ queued: [], waiting: [staleWaiting], documents: docs }) } });
  await app.boot();
  await app.settle(10);
  app.run(seedRun('d1', 'write-doc.yaml', true, gate('d1', 'interview_answers:1', 'interview_answers')) + 'renderNavRuns();');
  assert.match(attention(app), /^Needs you<span>1<\/span>/);
  assert.equal(countRow(cards(app), 'd1'), 1);
  app.run(seedRun('c1', 'software-development.yaml', false, gate('c1', 'review:1', 'review')) + 'renderNavRuns();');
  assert.match(attention(app), /^Needs you<span>2<\/span>/);
  assert.equal(countRow(cards(app), 'd1'), 1);
  assert.equal(countRow(cards(app), 'c1'), 1);
});

test('#741 a document that is running without a gate adds nothing to Needs you', async () => {
  const app = loadApp();
  await app.boot();
  app.run(seedRun('d1', 'write-doc.yaml', true, 'new Map()') + 'renderNavRuns();');
  assert.doesNotMatch(attention(app), /Needs you/);
  assert.equal(countRow(cards(app), 'd1'), 0);
});

test('#741 a write-doc run without an item keeps its regular decision card', async () => {
  const app = loadApp();
  await app.boot();
  app.run(seedRun('w1', 'write-doc.yaml', false, gate('w1', 'approval:1', 'approval')) + 'renderNavRuns();');
  assert.match(attention(app), /^Needs you<span>1<\/span>/);
  assert.equal(countRow(cards(app), 'w1'), 1);
  assert.doesNotMatch(cards(app), /data-document=/);
});
