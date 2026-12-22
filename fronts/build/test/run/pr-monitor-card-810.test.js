// #810 the Run screen's PR monitor card (fronts/build/views/runchat/pr-monitor-card.js renderRun): the Merge /
// Merge ignoring protection / Close buttons act on a live run only. A run stopped or ended while it waited in the
// monitor shows the card (its lines, what blocks the merge) with no button. The real pr-card.js and
// pr-monitor-card.js in a sandbox, the card read from the box's HTML.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox.js');
const { read, esc, findEl, installClock, settle, visibleText } = require('@craftorio/ui-kit/test/page-pieces');

function load({ api, gate } = {}) {
  const notice = { dataset: {} };
  const box = { parentElement: notice, contains: () => false, querySelector: () => null, dataset: {}, classList: { toggle() {} }, innerHTML: '' };
  const handlers = {};
  const gates = { scrollTop: 0, querySelector: () => gate?.card };
  const sandbox = {
    api,
    state: { view: 'run' },
    registerView() {},
    scheduleRender() {},
    requestAnimationFrame: (callback) => callback(),
    $: (selector) => selector === '#run-gates' ? gates : gate?.card,
    console,
    esc,
    TimeZone: { formatTime: (iso) => iso.slice(11, 16), current: () => 'UTC' },
    document: { querySelector: () => notice, addEventListener(type, callback) { handlers[type] = callback; }, getElementById: (id) => (id === 'run-pr-monitor' ? box : { before() {} }) },
  };
  sandbox.window = sandbox;
  vm.createContext(withI18n(sandbox));
  vm.runInContext(read('..', '..', '..', 'packages', 'shared', 'pr-card.js'), sandbox);
  vm.runInContext(read('views', 'runchat', 'pr-monitor-card.js'), sandbox);
  if (gate) vm.runInContext(read('views', 'run', 'run.js'), sandbox);
  const clock = installClock(sandbox, Date.parse('2026-11-07T10:05:00Z'));
  return { sandbox, clock, render: (v) => sandbox.window.PrMonitorCard.renderRun(v), box, click: handlers.click, gates, notice };
}

const READY = {
  seq: 7, ts: '2026-11-07T10:00:00.000Z', step_id: 'pr_monitor', url: 'https://github.com/acme/app/pull/42', number: 42, state: 'ready',
  checked_at: '2026-11-07T10:00:00.000Z', ci: { status: 'passed', passed: 2, total: 2, failed: [] }, review: { status: 'approved', by: ['bob'] },
  conflicts: { status: 'none' }, comments: { unanswered: 0 }, result: { ready: true, blockers: [] },
  merge_options: { merge: true, bypass: false, close: true, blockers: [], ignores: [] },
};
const BLOCKED = {
  ...READY, state: 'open', review: { status: 'required', by: [] }, result: { ready: false, blockers: ['approvals missing'] },
  merge_options: { merge: false, bypass: true, close: true, blockers: ['approvals_missing'], ignores: ['approvals_missing'] },
};
const actions = (html) => (html.match(/data-testid="(pr-merge|pr-merge-admin|pr-close)"/g) || []).map((s) => s.slice(13, -1));

test('#810 Run screen: a running run waiting in the monitor shows Merge and Close on its card', () => {
  const { render, box } = load();
  render({ run: { id: 'r1', status: 'running' }, prMonitor: READY });
  assert.deepEqual(actions(box.innerHTML), ['pr-merge', 'pr-close']);
});

for (const status of ['stopped', 'failed', 'done', 'paused']) {
  test(`#810 Run screen: a ${status} run shows its PR card with no Merge, bypass or Close button`, () => {
    const { render, box } = load();
    render({ run: { id: 'r1', status }, prMonitor: BLOCKED });
    assert.deepEqual([box.innerHTML.includes('data-testid="pr-monitor-card"'), actions(box.innerHTML), box.innerHTML.includes('data-pr-action')], [true, [], false]);
  });
}

test('#810 Run screen: the card redraws without its buttons when the run stops', () => {
  const { render, box } = load();
  render({ run: { id: 'r1', status: 'running' }, prMonitor: BLOCKED });
  const before = actions(box.innerHTML);
  render({ run: { id: 'r1', status: 'stopped' }, prMonitor: BLOCKED });
  assert.deepEqual([before, actions(box.innerHTML)], [['pr-merge-admin', 'pr-close'], []]);
});

test('#816 the draft CI banner follows pending, failure, retry and success before the monitor starts', async () => {
  const url = READY.url;
  const logUrl = 'https://github.com/acme/app/actions/runs/123/job/7';
  const check = { name: 'unit-tests', bucket: 'fail', url: logUrl };
  const pending = { name: 'lint', bucket: 'pending' };
  let checks = [pending];
  const { render, box } = load({
    api: {
      async listPullRequests() {
        return { projects: [{ projectId: 'p1', pulls: [{ url, draft: true, updatedAt: READY.ts,
          ci: { status: 'running', total: checks.length, failed: [], running: ['lint'] } }] }] };
      },
      async pullRequestDetail() { return { checks, threads: [] }; },
    },
  });
  const view = {
    run: { id: 'r1', projectId: 'p1', status: 'running' },
    trail: { steps: [{ step: 'ci' }] },
    events: [{ type: 'step.started', step_id: 'ci', seq: 1, ts: READY.ts }],
  };
  const probe = (state, fields) => {
    view.events.push({ type: 'step.probe', step_id: 'ci', probe: 'pr_checks', seq: view.events.length + 1,
      target: url, state, draft: true, action: 'poll', ...fields });
    render(view);
  };
  probe('pending');
  await settle();
  render(view);
  assert.match(box.innerHTML, /Draft until CI passes/);
  assert.match(box.innerHTML, /CI in progress<\/b><span>Since 10:00 · 5 min/);

  checks = [check, pending];
  probe('failed', { action: 'agent', wake: true, reason: 'woke the agent: unit-tests failed' });
  assert.match(box.innerHTML, /unit-tests/);
  await settle();
  render(view);
  assert.match(box.innerHTML, /CI failed<\/b><span>Since 10:00/);
  assert.match(box.innerHTML, /Craftorio is already retrying/);
  const collapsedBanner = box.innerHTML.split('id="rb-details"')[0];
  assert.match(collapsedBanner, /data-testid="pr-check-failure"/);
  assert.ok(collapsedBanner.includes(logUrl));
  assert.match(collapsedBanner, /View log/);

  checks = [pending];
  probe('pending');
  await settle();
  render(view);
  assert.match(box.innerHTML, /Draft until CI passes/);
  assert.match(box.innerHTML, /CI in progress<\/b><span>Since 10:00/);
  assert.doesNotMatch(box.innerHTML, /pr-check-failure/);

  probe('passed', { draft: false, action: 'output' });
  view.events.push({ type: 'step.finished', step_id: 'ci', seq: 6, ts: '2026-11-07T10:04:00Z',
    output: { pr_url: url, ci_status: 'success' } });
  await settle();
  render(view);
  assert.match(box.innerHTML, /CI passed<\/b><span>Ended at 10:04 · 4 min/);
  assert.doesNotMatch(box.innerHTML, /pr-check-failure/);
});

test('#816 the PR banner mentions unanswered comments until the merge', () => {
  const { render, box } = load();
  const prMonitor = { ...READY, comments: { unanswered: 2 } };
  const run = { id: 'r1', status: 'running' };
  const commentsButton = () => box.innerHTML.match(/<button[^>]*data-testid="pr-info-comments"[^>]*>[\s\S]*?<\/button>/)?.[0];
  render({ run, prMonitor });
  const brief = findEl(box.innerHTML, ({ attrs }) => attrs['data-testid'] === 'pr-monitor-result');
  assert.match(visibleText(brief.inner), /2 unanswered comments/);
  assert.match(commentsButton(), /rb-warn/);
  assert.match(box.innerHTML, /data-testid="pr-monitor-comments"/);

  render({ run: { ...run, status: 'success' }, prMonitor, prMerge: { merged: true } });
  assert.match(box.innerHTML, /Changes are on/);
  assert.doesNotMatch(commentsButton(), /rb-warn|>2</);
  assert.doesNotMatch(box.innerHTML, /data-testid="pr-monitor-comments"/);
});

test('#816 Decide opens the CI gate at its question even when the gate content was scrolled', () => {
  const focused = [];
  const head = { focus: (options) => focused.push(options), setAttribute() {} };
  const view = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 650 }) };
  const card = {
    closest: (selector) => ({ '.run-notice': notice, '.view': view, '.run-gates': gates })[selector],
    getBoundingClientRect: () => ({ top: 350, bottom: 750 }),
    querySelector: (selector) => selector === '.run-gate-head' ? head : null,
  };
  const { render, box, click, gates, notice } = load({ gate: { card } });
  const approval = { step_id: 'ci_failed', approval_id: 'a1' };
  render({
    run: { id: 'r1', status: 'running' },
    prMonitor: { ...READY, ci: { status: 'failed', failed: ['unit-tests'] } },
    approvals: new Map([['a1', approval]]),
  });
  assert.match(box.innerHTML, /data-pr-gate-open[^>]*>Decide<\/button>/);
  assert.equal(notice.dataset.prGate, 'closed');
  const toggle = { dataset: { openLabel: 'Decide' }, setAttribute(k, v) { this[k] = v; } };
  notice.querySelector = (s) => s === '[data-pr-gate-open]' ? toggle : null;
  gates.scrollTop = 180;
  const banner = { closest: (selector) => selector === '.run-notice' ? notice : null };
  const button = {
    closest: (selector) => selector === '.rb-card' ? banner : null,
    hasAttribute: (name) => name === 'data-pr-gate-open',
  };
  click({ target: { closest: (selector) => selector.includes('[data-pr-gate-open]') ? button : null } });
  assert.equal(notice.dataset.prGate, 'open');
  assert.equal(gates.scrollTop, 0);
  assert.equal(focused[0]?.preventScroll, true);
  assert.equal(toggle.textContent, 'Collapse');
  assert.equal(toggle['aria-expanded'], 'true');
  click({ target: { closest: () => button } });
  assert.equal(notice.dataset.prGate, 'closed');
  assert.equal(toggle.textContent, 'Decide');
  assert.equal(toggle['aria-expanded'], 'false');
  assert.equal(focused.length, 1);
});

test('#816 CI reported as failed has a failure heading and CI timing uses its real finish event', () => {
  const { render, box } = load();
  const view = {
    run: { id: 'r1', status: 'running' },
    prMonitor: { ...READY, ci: { status: 'running', total: 1, running: ['unit-tests'] } },
    events: [{ type: 'step.started', step_id: 'ci', seq: 1, ts: READY.ts }],
  };
  render(view);
  assert.match(box.innerHTML, /CI in progress<\/b><span>Since 10:00 · 5 min/);
  view.prMonitor = { ...view.prMonitor, seq: 8, ci: { status: 'failed', total: 1, failed: ['unit-tests'] } };
  view.events.push({ type: 'step.finished', step_id: 'ci', seq: 2, ts: '2026-11-07T10:04:00Z',
    output: { pr_url: READY.url, ci_status: 'failed' } });
  render(view);
  assert.match(box.innerHTML, /CI failed<\/b><span>Ended at 10:04 · 4 min/);
});

test('CI gate follows external retries without a new engine event or a gate decision', async () => {
  let calls = 0;
  let ci = { status: 'failed', total: 40, passed: 37, running: ['win', 'mac'], failed: ['ci/tested'] };
  const { render, box, clock, sandbox } = load({ api: {
    async listPullRequests() {
      calls++;
      if (!ci) throw new Error('offline');
      return { projects: [{ projectId: 'p', pulls: [{ url: READY.url, headSha: '98e16233', ci }] }] };
    },
  } });
  const view = {
    run: { id: 'r1', projectId: 'p', status: 'running' },
    events: [{ type: 'step.finished', step_id: 'ci', ts: READY.ts, output: { ci_status: 'failed', pr_url: READY.url } }],
    approvals: new Map([['a4', { step_id: 'ci_failed', approval_id: 'a4' }]]),
  };
  const refresh = async () => { render(view); await settle(); render(view); };
  let timer;
  sandbox.clearTimeout = () => {};
  sandbox.setTimeout = (cb, ms) => { timer = { cb, ms }; };
  sandbox.scheduleRender = () => render(view);
  const start = sandbox.Date.now();
  await refresh();
  assert.equal(calls, 1);
  assert.match(box.innerHTML, /CI in progress/);
  assert.match(box.innerHTML, /98e1623/);
  assert.match(box.innerHTML, /37 passed/);
  assert.match(box.innerHTML, /1 failed/);
  assert.match(box.innerHTML, /Oracle advice/);
  ci = READY.ci;
  clock(start + 30000);
  sandbox.document.hidden = true;
  await refresh();
  assert.equal(calls, 1);
  sandbox.document.hidden = false;
  assert.equal(timer.ms, 30000);
  timer.cb();
  await settle();
  assert.equal(calls, 2);
  assert.match(box.innerHTML, /CI passed/);
  assert.match(box.innerHTML, /data-pr-gate-open/);
  assert.deepEqual(actions(box.innerHTML), []);
  assert.equal(view.approvals.size, 1);
  ci = null;
  clock(start + 60000);
  await refresh();
  assert.equal(calls, 3);
  assert.match(box.innerHTML, /CI passed/);
  assert.match(box.innerHTML, /Could not refresh the checks/);
  sandbox.state.view = 'home';
  clock(start + 90000);
  timer.cb();
  assert.equal(calls, 3);
});
