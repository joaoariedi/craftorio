// Sidebar queue and its activity summary (#113, #142). Use the real renderer in a small DOM fixture
// so selection, localization and whether a redraw rewrites markup can be asserted directly.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox.js');
const RunBadges = require('../../run-badges');

// run titles, issues and PRs moved into run-meta.js: both files are searched
const src = ['dom.js', 'page-state.js', 'view-registry.js', 'app.js', 'run-meta.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8')).join('\n');

function extract(name, re) {
  const m = re.exec(src);
  assert.ok(m, `${name} not found in app.js or run-meta.js: the source moved`);
  return m[0];
}

// #nav-runs: innerHTML kept as a plain string, counting writes to prove the dataset.html guard
// skips a rewrite when the rendered markup did not change.
function fakeRunsBox() {
  let html = '';
  let writes = 0;
  const classes = new Set();
  return {
    dataset: {},
    setAttribute() {},
    classList: { toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
    get innerHTML() { return html; },
    set innerHTML(v) { html = v; writes += 1; },
    querySelectorAll: () => [],
    get writes() { return writes; },
  };
}

function load(extra = {}) {
  const body = [
    extract('$', /const \$ = \(sel\) => document\.querySelector\(sel\);/),
    extract('esc', /const esc = \(s\) => [^\n]+/),
    extract('issuesOfRun', /const issuesOfRun = [^\n]+/),
    extract('issueRefs', /const issueRefs = [^\n]+/),
    extract('runMetaOf', /const runMetaOf = [^\n]+/),
    extract('workflowName', /const workflowName = [^\n]+/),
    extract('runTitle', /const runTitle = [^\n]+/),
    extract('runPr', /const runPr = [^\n]+/),
    extract('runLabel', /const runLabel = \(r\) => \{[\s\S]*?\n\};/),
    extract('prAsked', /const prAsked = [^\n]+/),
    extract('askPrStates', /function askPrStates\(list\) \{[\s\S]*?\n\}/),
    extract('prBadge', /const prBadge = [^\n]+/),
    extract('runSessionStatus', /const runSessionStatus = [^\n]+/),
    extract('statusLabel', /const statusLabel = [^\n]+/),
    extract('pendingGates', /const pendingGates = [^\n]+/),
    extract('navRunIsDoc', /const navRunIsDoc = [^\n]+/),
    extract('navRunsList', /const navRunsList = [^\n]+/),
    extract('navRunState', /function navRunState\(list\) \{[\s\S]*?\n\}/),
    extract('renderNavRuns', /function renderNavRuns\(\) \{[\s\S]*?\n\}/),
  ].join('\n');

  const item = fakeRunsBox();
  const panel = fakeRunsBox();
  const list = fakeRunsBox();
  panel.querySelector = (selector) => selector === '.rq-list' ? list : null;
  panel.classList.toggle('hidden', true);
  const box = fakeRunsBox();
  const state = { runs: new Map(), runId: null, runMeta: new Map(), run: null, view: 'dashboard' };
  const sandbox = {
    state,
    api: {},
    RunBadges,
    StatusPill: require('../../status-pill.js'), // the real readable statuses (#266)
    agentLabel: (step) => step,
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById: (id) => ({ 'nav-run-queue': item, 'nav-runs': box, 'run-queue-panel': panel }[id] || null),
    },
  };
  Object.assign(sandbox, extra);
  sandbox.window = sandbox;
  vm.createContext(withI18n(sandbox));
  vm.runInContext(`${body}\nthis.runTitle = runTitle; this.helpers = { navRunsList, navRunState, renderNavRuns, statusLabel, runLabel };`, sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'run-queue.js'), 'utf8'), sandbox);
  return { ...sandbox.helpers, state, elements: { item, box, panel, list } };
}

// A run list item: the engine's run plus its gates/steps, as state.runs stores them.
function runView(run, { approvals = new Map(), steps = new Map() } = {}) {
  return { run, approvals, steps };
}

function makeRun(overrides = {}) {
  return { id: 'r1', status: 'running', workflow: 'software-development.yaml', project: 'demo', startedAt: Date.now(), ...overrides };
}

// ---- navRunsList (#113) ----------------------------------------------------------------------

test('navRunsList: running, failed and interrupted runs, and any run waiting at a gate, are listed; a finished run is not, even if selected', () => {
  const { navRunsList, state } = load();
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'success' })));
  state.runs.set('r2', runView(makeRun({ id: 'r2', status: 'running' })));
  state.runs.set('r3', runView(makeRun({ id: 'r3', status: 'failed' })));
  state.runs.set('r4', runView(makeRun({ id: 'r4', status: 'interrupted' })));
  state.runs.set('r5', runView(makeRun({ id: 'r5', status: 'success' }), { approvals: new Map([['a1', { step_id: 's' }]]) }));
  state.runId = 'r1'; // selected, but finished: still excluded
  assert.deepEqual(Array.from(navRunsList(), (v) => v.run.id), ['r2', 'r3', 'r4', 'r5']);
});

// ---- navRunState (#142) ----------------------------------------------------------------------

// navRunState runs inside the vm sandbox: its return value is a plain object of that realm, so
// compare its fields instead of deep-equalling the object itself (a cross-realm false mismatch).
function navStateOf(navRunState, list) {
  const { status, title } = navRunState(list);
  return { status, title };
}

test('navRunState: idle with nothing listed, a gate wins over running, which wins over failed/interrupted', () => {
  const { navRunState } = load();
  assert.deepEqual(navStateOf(navRunState, []), { status: 'idle', title: 'No run in progress' });

  const running = [runView(makeRun({ status: 'running' }))];
  assert.deepEqual(navStateOf(navRunState, running), { status: 'active', title: '1 run in progress' });

  const failed = [runView(makeRun({ status: 'failed' }))];
  assert.deepEqual(navStateOf(navRunState, failed), { status: 'failed', title: '1 run failed or interrupted: open it to resume' });

  const waiting = [runView(makeRun({ status: 'success' }), { approvals: new Map([['a1', {}]]) })];
  assert.deepEqual(navStateOf(navRunState, waiting), { status: 'waiting', title: '1 run waiting for you' });

  const mixed = [
    runView(makeRun({ id: 'r1', status: 'running' })),
    runView(makeRun({ id: 'r2', status: 'success' }), { approvals: new Map([['a1', {}]]) }),
  ];
  assert.deepEqual(navStateOf(navRunState, mixed), { status: 'waiting', title: '1 run waiting for you' }, 'a waiting gate wins even with a run also running');
});

// ---- renderNavRuns (#113 + #142) -----------------------------------------------------------

test('renderNavRuns: one running run renders one row with its title, issues, workflow label and running step; the Run item turns active', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('r1', runView(
    makeRun({ id: 'r1', status: 'running', workflow: 'software-development.yaml', issues: [{ number: 74 }, { number: 84 }] }),
    { steps: new Map([['build', { status: 'running' }]]) },
  ));
  state.runMeta.set('r1', { title: 'Fix the login bug' });

  renderNavRuns();


  assert.match(elements.box.innerHTML, /data-rq="r1" data-kind="live"/);
  assert.match(elements.box.innerHTML, /<b>Fix the login bug<\/b>/);
  assert.match(elements.box.innerHTML, /<small>#74, #84 · build<\/small>/);
  assert.match(elements.box.innerHTML, /title="Fix the login bug · software-development · #74, #84 · build"/);
  state.runMeta.set('r1', { title: '#74 Fix the login bug' });
  renderNavRuns();
  assert.match(elements.box.innerHTML, /<small>#84 · build<\/small>/);
  assert.match(elements.item.innerHTML, /^Running<span>1<\/span>/);
});

test('renderNavRuns: a failed run replayed from history names the step that failed', () => {
  const { renderNavRuns, state, elements } = load();
  const view = runView(makeRun({ status: 'failed' }), { steps: new Map([['test', { id: 'test', status: 'done' }]]) });
  view.events = [
    { type: 'step.finished', step_id: 'develop' },
    { type: 'step.finished', step_id: 'test', error: 'a failed check' },
    { type: 'workflow.finished', status: 'failed' },
  ];
  state.runs.set('r1', view);
  renderNavRuns();
  assert.match(elements.box.innerHTML, /Stopped at test/);
});

test('renderNavRuns: a running run with no step marked running yet shows "starting"', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'running' })));
  renderNavRuns();
  assert.match(elements.box.innerHTML, /<small>starting</);
});

// #444: a run waiting in pr_monitor (its step is 'waiting', none 'running') read "starting", in English
// whatever the interface language: it reads "waiting for merge", translated
test('#444 renderNavRuns: a running run waiting in pr_monitor reads "waiting for merge", translated', (t) => {
  const { renderNavRuns, state, elements } = load();
  const I18n = require('@craftorio/shared/i18n.js');
  const before = I18n.getLanguage();
  t.after(() => I18n.setLanguage(before));
  elements.panel.classList.toggle('hidden', false);
  const steps = new Map([['ci', { type: 'agent', status: 'done' }], ['pr_monitor', { type: 'pr_monitor', status: 'waiting' }]]);
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'running' }), { steps }));
  I18n.setLanguage('en');
  renderNavRuns();
  assert.match(elements.list.innerHTML, /<small>waiting for merge</);
  I18n.setLanguage('pt-BR');
  renderNavRuns();
  assert.match(elements.list.innerHTML, /<small>aguardando merge</);
  // a run with no step running or waiting yet: "starting", translated too
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'running' })));
  renderNavRuns();
  assert.match(elements.box.innerHTML, /<small>iniciando</);
});

test('#806 runLabel: a write-doc run reads "Escrita de documento" in pt-BR, never the id; English and other workflows keep theirs', (t) => {
  const { runLabel } = load();
  const I18n = require('@craftorio/shared/i18n.js');
  const before = I18n.getLanguage();
  t.after(() => I18n.setLanguage(before));
  const doc = makeRun({ workflow: 'write-doc', title: 'Carrinho salvo' });
  const untitled = makeRun({ id: 'r2', workflow: 'write-doc' });
  I18n.setLanguage('pt-BR');
  assert.equal(runLabel(doc), 'Carrinho salvo · Escrita de documento · demo');
  assert.doesNotMatch(runLabel(untitled), /write-doc/, runLabel(untitled));
  assert.equal(runLabel(makeRun({ title: 'Login' })), 'Login · software-development.yaml · demo');
  I18n.setLanguage('en');
  assert.equal(runLabel(doc), 'Carrinho salvo · write-doc · demo');
});

test('renderNavRuns: zero runs leaves only the history and no count', () => {
  const { renderNavRuns, elements } = load();
  renderNavRuns();
  assert.doesNotMatch(elements.box.innerHTML, /data-rq=/);
  assert.match(elements.box.innerHTML, /data-all>History/);
  assert.equal(elements.item.title, 'Runs');
});

test('renderNavRuns: a finished successful run is absent even when selected', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'success' })));
  state.runId = 'r1';
  renderNavRuns();
  assert.doesNotMatch(elements.box.innerHTML, /data-rq=/);
  assert.equal(elements.item.title, 'Runs');
});

test('renderNavRuns: a failed run remains under failures requiring action', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'failed' })));
  renderNavRuns();
  assert.match(elements.box.innerHTML, /data-rq="r1" data-kind="failure"/);
  assert.match(elements.box.innerHTML, /<small>Run failed</);
  assert.match(elements.item.innerHTML, /^Failures requiring action<span>1</);
});

test('renderNavRuns: a run waiting at a gate shows "Waiting for you · <step>", increments the decision count', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('r1', runView(
    makeRun({ id: 'r1', status: 'running' }),
    { approvals: new Map([['a1', { run_id: 'r1', approval_id: 'a1', step_id: 'review' }]]) },
  ));
  renderNavRuns();
  assert.match(elements.box.innerHTML, /<small>Waiting for you · review</);
  assert.match(elements.box.innerHTML, /data-rq="r1" data-kind="decision"/);
  assert.match(elements.item.innerHTML, /^Needs you<span>1</);
});

// #83 (b): the gate line goes through t(): pt-BR reads "Aguardando você · <step>", English stays "Waiting for you · <step>"
for (const [lang, want] of [['en', /<small>Waiting for you · review</], ['pt-BR', /<small>(Aguardando você|Esperando por você) · review</i]]) {
  test(`#83 renderNavRuns ${lang}: a run waiting at a gate reads ${lang === 'en' ? '"Waiting for you · review"' : '"Aguardando você · review"'}`, () => {
    const I18n = require('@craftorio/shared/i18n');
    I18n.setLanguage(lang);
    try {
      const { renderNavRuns, state, elements } = load();
      state.runs.set('r1', runView(
        makeRun({ id: 'r1', status: 'running' }),
        { approvals: new Map([['a1', { run_id: 'r1', approval_id: 'a1', step_id: 'review' }]]) },
      ));
      renderNavRuns();
      const at = (/<small>[^<]*</.exec(elements.box.innerHTML) || [''])[0];
      assert.match(at, want);
      if (lang !== 'en') assert.doesNotMatch(at, /Waiting for you/);
    } finally {
      I18n.setLanguage('en');
    }
  });
}

test('renderNavRuns: several listed states show counts, and the selected run is highlighted', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'running' })));
  state.runs.set('r2', runView(makeRun({ id: 'r2', status: 'failed' })));
  state.runId = 'r2';
  state.view = 'run';
  renderNavRuns();
  assert.match(elements.item.innerHTML, /^Failures requiring action<span>1</);
  assert.match(elements.box.innerHTML, /1 running/);
  assert.match(elements.box.innerHTML, /View 2 runs/);
  assert.match(elements.box.innerHTML, /data-rq="r2"[^>]*\s[^>]*aria-current="true"/);
  assert.equal(elements.box.innerHTML.match(/aria-current="true"/g)?.length, 1);
});

test('renderNavRuns: re-rendering unchanged content does not rewrite innerHTML (dataset.html guard)', () => {
  const { renderNavRuns, state, elements } = load();
  state.runs.set('r1', runView(makeRun({ id: 'r1', status: 'running' })));
  renderNavRuns();
  const writesAfterFirst = elements.box.writes;
  renderNavRuns();
  assert.equal(elements.box.writes, writesAfterFirst, 'the same list and gates render the same markup: no innerHTML write');

  state.runs.set('r2', runView(makeRun({ id: 'r2', status: 'failed' })));
  renderNavRuns();
  assert.equal(elements.box.writes, writesAfterFirst + 1, 'a changed list does rewrite it');
});

// ---- #142: the top-bar pill is decoupled from the sidebar dot ------------------------------

test('statusLabel: a finished run still reads as ended, "Succeeded" (#266: the top-bar pill), while the sidebar dot for the same selected run stays idle', () => {
  const { renderNavRuns, statusLabel, state, elements } = load();
  const run = makeRun({ id: 'r1', status: 'success' });
  assert.equal(statusLabel(run), 'Succeeded');

  state.runs.set('r1', runView(run));
  state.runId = 'r1';
  renderNavRuns();
  assert.doesNotMatch(elements.box.innerHTML, /data-rq=/);
  assert.equal(elements.item.title, 'Runs');
});

// #789: a paused run another run continued (its `resumed` status, workflow.resumed) is no queue entry of its
// own: the run that resumed it (resumedFrom) is the one entry, the old one folded under it as an earlier attempt
test('#789 renderNavRuns: a paused run and the run that resumed it make one queue entry; a paused run nobody resumed stays', () => {
  const { navRunsList, renderNavRuns, state, elements } = load({ RunAttempts: require('@craftorio/shared/run-attempts'), fmtRelative: () => 'just now' });
  elements.panel.classList.toggle('hidden', false); // the whole queue (the sidebar's box shows only what needs an action)
  const at = Date.now();
  state.runs.set('p1', runView(makeRun({ id: 'p1', status: 'resumed', startedAt: at - 60000, finishedAt: at - 30000 })));
  state.runs.set('p2', runView(makeRun({ id: 'p2', status: 'running', startedAt: at, resumedFrom: 'p1' }), { approvals: new Map([['a1', { step_id: 'approve' }]]) }));
  state.runs.set('q1', runView(makeRun({ id: 'q1', status: 'paused', startedAt: at - 90000, finishedAt: at - 80000 })));
  assert.deepEqual(Array.from(navRunsList(), (v) => v.run.id), ['p2', 'q1'], 'the resumed run is not waiting for the person');
  renderNavRuns();
  const entries = () => (elements.list.innerHTML.match(/data-rq="[^"]+"/g) || []).sort();
  assert.deepEqual(entries(), ['data-rq="p2"', 'data-rq="q1"']);
  assert.match(elements.list.innerHTML, /data-rq-earlier="p1"/, 'the old run is reachable from the run that continued it');

  // still paused in this window (its workflow.resumed not read yet): folded all the same, never a second entry
  state.runs.get('p1').run.status = 'paused';
  renderNavRuns();
  assert.deepEqual(entries(), ['data-rq="p2"', 'data-rq="q1"']);
});
