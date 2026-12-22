// #199 retries are grouped by the real sidebar queue: the latest attempt is the card,
// and earlier attempts remain visible in its history and open their own run.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('../renderer-app-harness');

function load() {
  const app = loadApp();
  return { app, state: app.state(), renderNavRuns: () => app.run('renderNavRuns()'),
    elements: { box: app.el('#nav-runs'), item: app.el('#nav-run-queue') } };
}

const T0 = Date.parse('2026-11-30T16:42:49Z');
const min = (n) => T0 + n * 60000;
function runView(run, { approvals = new Map(), steps = new Map() } = {}) {
  return { run, approvals, steps };
}
function makeRun(overrides = {}) {
  return { id: 'r1', status: 'failed', workflow: 'security.yaml', project: 'AI Memory', projectId: 'ai-memory', issues: [{ number: 2405 }], startedAt: min(0), ...overrides };
}

const allRuns = async (app) => {
  await app.click('#nav-run-queue');
  return app.el('.rq-list').innerHTML;
};
const cardIds = (html) => Array.from(html.matchAll(/data-rq="([^"]+)"/g), (m) => m[1]);
const earlierIds = (html) => Array.from(html.matchAll(/data-rq-earlier="([^"]+)"/g), (m) => m[1]);
const attemptChip = (html) => {
  const m = /data-testid="nav-run-attempt"[^>]*>([^<]*)</.exec(html);
  return m ? m[1].trim() : null;
};

// the evidence of the issue: #2405 failed at its push preflight, Retry started a new run
function retried(state) {
  state.runs.set('20261130-164249-67b378bf', runView(makeRun({ id: '20261130-164249-67b378bf', status: 'failed', startedAt: min(0), error: 'push preflight: the remote refused the token' })));
  state.runs.set('20261130-164607-de19b331', runView(
    makeRun({ id: '20261130-164607-de19b331', status: 'running', startedAt: min(4), retryOf: '20261130-164249-67b378bf' }),
    { steps: new Map([['try_major', { id: 'try_major', status: 'running' }]]) },
  ));
  state.runMeta.set('20261130-164249-67b378bf', { title: 'Security: upgrade dependencies' });
  state.runMeta.set('20261130-164607-de19b331', { title: 'Security: upgrade dependencies' });
}

test('#199 a roadmap Retry: one card for the item, the new run\'s state and "attempt 2"; the indicator counts only the latest run', () => {
  const { renderNavRuns, state, elements } = load();
  retried(state);
  renderNavRuns();
  const html = elements.box.innerHTML;
  assert.deepEqual(cardIds(html), ['20261130-164607-de19b331']);
  assert.match(html, /data-rq="20261130-164607-de19b331" data-kind="live"/);
  assert.match(html, /<small>[^<]*Try major<\/small>/);
  assert.equal(attemptChip(html), 'attempt 2');
  assert.match(elements.item.innerHTML, /^Running<span>1<\/span>/);
});

test('#199 the card folds the earlier attempt: its state and why it failed, nothing deleted', () => {
  const { renderNavRuns, state, elements } = load();
  retried(state);
  renderNavRuns();
  const html = elements.box.innerHTML;
  assert.deepEqual(earlierIds(html), ['20261130-164249-67b378bf']);
  const folded = /<[a-z]+\b[^>]*class="(?:[^"]*\s)?nav-run-attempt(?:\s[^"]*)?"[\s\S]*?<\/(?:button|a|li)>/.exec(html);
  assert.ok(folded, 'the earlier attempt is drawn inside the card');
  assert.match(folded[0], /Failed/);
  assert.match(folded[0], /push preflight: the remote refused the token/);
  assert.equal(state.runs.has('20261130-164249-67b378bf'), true, 'the run itself stays');
});

test('#199 a click on a folded attempt opens that run', async () => {
  const { app, renderNavRuns, state, elements } = load();
  await app.boot();
  retried(state);
  renderNavRuns();
  const id = '20261130-164249-67b378bf';
  assert.deepEqual(earlierIds(elements.box.innerHTML), [id]);
  app.run('window.showRun = (id) => { window.openedAttempt = id; }');
  await app.click('[data-testid="nav-run-earlier"]', { attrs: { 'data-rq-earlier': id }, dataset: { rqEarlier: id }, within: ['#nav-runs'] });
  assert.equal(app.run('window.openedAttempt'), id);
});

test('#199 pt-BR: the attempt chip reads "tentativa 2"', () => {
  const { app, renderNavRuns, state, elements } = load();
  app.run("I18n.setLanguage('pt-BR')");
  retried(state);
  renderNavRuns();
  assert.match(attemptChip(elements.box.innerHTML) || '', /^(tentativa 2|2ª tentativa)$/);
});

test('#199 a Retry by hand (same issues and workflow, no retryOf) is folded the same way', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('a', runView(makeRun({ id: 'a', status: 'interrupted', startedAt: min(0) })));
  state.runs.set('b', runView(makeRun({ id: 'b', status: 'running', startedAt: min(6) })));
  renderNavRuns();
  const html = elements.box.innerHTML;
  assert.deepEqual(cardIds(html), ['b']);
  assert.deepEqual(earlierIds(html), ['a']);
  assert.equal(attemptChip(html), 'attempt 2');
});

test('#199 three attempts: "attempt 3", like the roadmap card of an item with runs [a, b, c]', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('a', runView(makeRun({ id: 'a', status: 'failed', startedAt: min(0) })));
  state.runs.set('b', runView(makeRun({ id: 'b', status: 'failed', startedAt: min(3), retryOf: 'a' })));
  state.runs.set('c', runView(makeRun({ id: 'c', status: 'running', startedAt: min(7), retryOf: 'b' })));
  renderNavRuns();
  const html = elements.box.innerHTML;
  assert.deepEqual(cardIds(html), ['c']);
  assert.equal(attemptChip(html), 'attempt 3');
  assert.deepEqual(earlierIds(html), ['b', 'a'], 'newest first');
});

test('#199 unrelated runs of the same issue stay two cards, with no attempt chip', async () => {
  const { app, renderNavRuns, state } = load();
  await app.boot();
  state.runs.set('a', runView(makeRun({ id: 'a', status: 'failed', startedAt: min(0), workflow: 'security.yaml' })));
  state.runs.set('b', runView(makeRun({ id: 'b', status: 'running', startedAt: min(4), workflow: 'feature.yaml' })));
  renderNavRuns();
  const html = await allRuns(app);
  assert.deepEqual(cardIds(html), ['a', 'b']);
  assert.equal(attemptChip(html), null);
  assert.deepEqual(earlierIds(html), []);
});

test('#199 a failed run with no newer attempt stays listed as today: its own card, no attempt chip, no folded list', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('a', runView(makeRun({ id: 'a', status: 'failed' })));
  renderNavRuns();
  const html = elements.box.innerHTML;
  assert.match(html, /data-rq="a" data-kind="failure"/);
  assert.match(html, /<small>[^<]*Run failed<\/small>/);
  assert.equal(attemptChip(html), null);
  assert.deepEqual(earlierIds(html), []);
});

test('#199 a run waiting at a gate is never folded, even when a later run retries it', async () => {
  const { app, renderNavRuns, state } = load();
  await app.boot();
  state.runs.set('a', runView(
    makeRun({ id: 'a', status: 'running', startedAt: min(0) }),
    { approvals: new Map([['g1', { run_id: 'a', approval_id: 'g1', step_id: 'review' }]]) },
  ));
  state.runs.set('b', runView(makeRun({ id: 'b', status: 'running', startedAt: min(4), retryOf: 'a' })));
  renderNavRuns();
  const html = await allRuns(app);
  assert.deepEqual(cardIds(html), ['a', 'b'], 'the gate keeps its own card');
  assert.match(html, /data-rq="a" data-kind="decision"/);
  assert.deepEqual(earlierIds(html), []);
});
