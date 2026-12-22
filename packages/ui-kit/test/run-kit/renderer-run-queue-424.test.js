// packages/ui-kit/run-queue.js (#424): the sidebar's run queue indicator texts, shared with the Runs screen's Queue
// and Waiting sections. Browser: window.RunQueue; Node: module.exports (indicatorText, reasonText, waitsText).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const load = () => require(path.join(__dirname, '..', '..', 'run-queue.js'));
const q = (queued, waiting) => ({ queued: Array(queued).fill({}), waiting: Array(waiting).fill({}) });

test('#424 indicatorText: "2 queued · 3 waiting", a part at zero left out, empty when both are zero', () => {
  const { indicatorText } = load();
  assert.equal(indicatorText(q(2, 3)), '2 queued · 3 waiting');
  assert.equal(indicatorText(q(1, 0)), '1 queued');
  assert.equal(indicatorText(q(0, 1)), '1 waiting');
  assert.equal(indicatorText(q(0, 0)), '');
  assert.equal(indicatorText(null), '');
});

test('#424 reasonText: a new run waits for a free slot; a returning run says it goes back to fix its PR', () => {
  const { reasonText } = load();
  assert.match(reasonText({ reason: 'slot' }), /free run slot/);
  assert.match(reasonText({ reason: 'returning', pr: 12 }), /PR #12/);
  assert.match(reasonText({ reason: 'returning' }), /going back to work/);
});

test("#424 waitsText: a merge or a person's answer", () => {
  const { waitsText } = load();
  assert.match(waitsText({ waits: 'merge' }), /merge/);
  assert.match(waitsText({ waits: 'gate' }), /person's answer/);
});

test('#424 the texts in pt-BR: "2 na fila", a returning run goes back to fix its PR', () => {
  const i18n = require('@craftorio/shared/i18n');
  const { indicatorText, reasonText } = load();
  i18n.setLanguage('pt-BR');
  try {
    assert.deepEqual(
      [indicatorText(q(2, 0)), reasonText({ reason: 'returning', pr: 12 })],
      ['2 na fila', 'volta para corrigir o PR #12, aguardando vaga livre'],
    );
  } finally {
    i18n.setLanguage('en');
  }
});

// Review round 2: RunQueue.openEntry (the panel's and the Runs screen's link) on a roadmap item of another project,
// with the Backlog of the app's project already read: the Roadmap shows the item's project and scrolls to its stage
// there. Seam: the real page (renderer-app-harness.js, its fake DOM); the scroll is caught on the stage's element,
// and what #bl-list shows at that moment is the roadmap the person sees scrolled.
const { loadApp } = require('../renderer-app-harness');

const PROJECTS = [
  { id: 'p1', name: 'Project One', repo: 'https://github.com/o/one' },
  { id: 'p2', name: 'Project Two', repo: 'https://github.com/o/two' },
];
const ref = (number, title) => ({ number, title, url: `https://github.com/o/r/issues/${number}` });
const roadmapItem = (id, number, title) => ({ id, status: 'planned', workflow: 'feature.yaml', workflowName: 'Feature', inputs: {}, runId: null, runs: [], issues: [ref(number, title)], number, title });
const backlogOf = (stages) => ({ platform: 'github', syncedAt: '2026-12-07T00:00:00Z', issues: [], epics: [], roadmap: { state: 'running', stages } });
const BACKLOGS = {
  p1: backlogOf([{ id: 's1', name: 'One', note: '', items: [roadmapItem('i1', 11, 'Only item of Project One')] }]),
  p2: backlogOf([
    { id: 's21', name: 'First', note: '', items: [roadmapItem('i21', 21, 'Running item of Project Two')] },
    { id: 's22', name: 'Second', note: '', items: [roadmapItem('i22', 22, 'Queued item of Project Two')] },
  ]),
};
const projectOf = (arg) => (typeof arg === 'object' && arg ? arg.projectId : arg);

test('#424 openEntry of another project\'s roadmap item: the Roadmap shows that project, scrolled to the item\'s stage', async () => {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1', 'craftorio.backlogProject': 'p1' },
    api: {
      listProjects: async () => PROJECTS,
      getSettings: async () => ({ lastProject: 'p1' }),
      getBacklog: async (arg) => BACKLOGS[projectOf(arg)] || null,
      syncBacklog: async (arg) => BACKLOGS[projectOf(arg)] || null,
      runQueue: async () => ({ queued: [], waiting: [] }),
    },
  });
  await app.boot();
  app.run("showView('backlog')");
  await app.settle(20);
  // the stage the item is in: stage 2 (index 1); what the list showed when it was scrolled to
  const scrolledWith = [];
  const stage2 = app.el('#bl-list .rm-stage[data-stage="1"]');
  stage2.scrollIntoView = () => { scrolledWith.push(String(app.el('#bl-list').innerHTML || '')); };
  app.run("window.RunQueue.openEntry({ runId: null, itemId: 'i22', projectId: 'p2', stage: 2, title: 'Queued item of Project Two', issue: 22, reason: 'slot', returning: false })");
  await app.settle(40);
  const shown = scrolledWith.at(-1) || '';  assert.deepEqual(
    [app.run('window.CurrentProject.get()'), scrolledWith.length > 0, shown.includes('Queued item of Project Two'), shown.includes('Only item of Project One')],
    ['p2', true, true, false],
  );
});

// Review round 3: the sidebar indicator on the real page. It reads runs:queue with no argument (the channel takes a
// positional projectId: an options object failed the contract and left the indicator hidden), shows the counts, and
// its panel lists the queue in order; a click on an entry closes the panel and opens the entry's run.
const QUEUE = {
  queued: [
    { position: 1, runId: 'r1', title: 'Returning run', issue: 12, reason: 'returning', returning: true, pr: 12, since: '2026-12-08T10:00:00Z' },
    { position: 2, runId: null, itemId: 'i2', projectId: 'p1', stage: 1, title: 'New roadmap item', issue: 22, reason: 'slot', returning: false, since: '2026-12-08T10:05:00Z' },
  ],
  waiting: [{ runId: 'r3', title: 'Run waiting for merge', issue: 33, waits: 'merge', pr: 7, prUrl: 'https://github.com/o/r/pull/7', since: '2026-12-08T09:00:00Z' }],
};

test('#424 the sidebar indicator reads the queue with no argument, shows "2 queued · 1 waiting" and its panel opens the entry\'s run', async () => {
  const app = loadApp({ api: { runQueue: async () => QUEUE } });
  app.el('#run-queue-panel').classList.add('hidden');
  await app.boot();
  await app.settle(10);
  const btn = app.el('#nav-run-queue');
  const reads = app.callsTo('runQueue');
  assert.deepEqual(
    [reads.length > 0, reads[0]?.length, btn.classList.contains('hidden'), btn.title],
    [true, 0, false, '2 queued · 1 waiting'],
  );
  // a click inside the button is not a click outside the panel
  btn.contains = () => true;
  await app.click('#nav-run-queue');
  const panel = app.el('#run-queue-panel');
  const html = String(app.el('.rq-list').innerHTML || '');
  assert.deepEqual(
    [panel.classList.contains('hidden'), html.indexOf('Returning run') >= 0, html.indexOf('Returning run') < html.indexOf('New roadmap item'), html.includes('Run waiting for merge'), html.includes('PR #12')],
    [false, true, true, true, true],
  );
  app.run('window.__shown = []; window.showRun = (id) => { window.__shown.push(id); }');
  await app.click('#returning-run', { dataset: { rq: 'r1' }, within: ['#run-queue-panel'] });
  assert.deepEqual([Array.from(app.run('window.__shown')), panel.classList.contains('hidden')], [['r1'], true]);
});

test('the queue keeps the issue in the title and uses the shared badge for the run PR', async () => {
  const app = loadApp({ api: { runQueue: async () => ({ queued: [], waiting: [
    { ...QUEUE.waiting[0], title: '#33 Run waiting for merge' },
    { runId: 'r4', issue: 42, title: 'Review', waits: 'gate' },
  ] }) } });
  await app.boot();
  await app.settle(10);
  app.run("state.runId = 'r3'; state.view = 'run'; state.runMeta.set('r3', { pr: { number: 7, state: 'conflict' } })");
  app.el('#run-queue-panel').classList.add('hidden');
  await app.click('#nav-run-queue');
  const html = String(app.el('.rq-list').innerHTML);
  assert.match(html, /aria-current="true"/);
  assert.match(html, />#33 Run waiting for merge</);
  assert.match(html, />#42 Review</);
  assert.doesNotMatch(html, /#(33|42) ·/);
  assert.equal(html.match(/class="run-pr /g)?.length, 1);
  assert.match(html, /run-pr-conflict/);
  assert.match(html, /run-pr-warn/);
  assert.match(html, />#7</);
});

test('#424 the sidebar offers history when nothing is queued nor waiting', async () => {
  const app = loadApp({ api: { runQueue: async () => ({ queued: [], waiting: [] }) } });
  await app.boot();
  await app.settle(10);
  assert.equal(app.el('#nav-run-queue').title, 'Runs');
  assert.doesNotMatch(app.el('#nav-runs').innerHTML, /data-testid="run-queue-sidebar-item"/);
  assert.match(app.el('#nav-runs').innerHTML, /data-all>History/);
});

test('the collapsed rail opens the empty queue in a floating panel and restores focus when closed', async () => {
  const { loadPage } = require('../agent-chat-page-harness');
  const page = await loadPage({ modules: [], api: { runQueue: async () => ({ queued: [], waiting: [] }) } });
  const toggle = page.$('[data-testid="area-menu-toggle"]');
  const rail = page.$('[data-testid="rail-queue"]');
  const panel = page.$('#run-queue-panel');
  const originalParent = panel.parentElement;
  assert.equal(rail.hidden, true);
  toggle.click();
  assert.equal(rail.hidden, false);
  assert.equal(rail.querySelector('strong').textContent, '');
  rail.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(rail.getAttribute('aria-expanded'), 'true');
  assert.equal(panel.parentElement, page.sandbox.document.body);
  assert.equal(panel.classList.contains('hidden'), false);
  rail.click();
  assert.equal(rail.getAttribute('aria-expanded'), 'false');
  assert.equal(panel.parentElement, originalParent);
  assert.equal(panel.classList.contains('hidden'), true);
  assert.equal(page.sandbox.document.activeElement, rail);
});
