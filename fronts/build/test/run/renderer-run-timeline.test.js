// The run's recorded timeline keeps visit indices even across missing timestamps.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createDom } = require('@craftorio/ui-kit/test/mini-dom');
const fs = require('node:fs');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox.js');
const { esc, agentLabel, installClock, NOW, iso } = require('@craftorio/ui-kit/test/page-pieces.js');

function timeline() {
  const classes = new Set();
  const dialog = {
    classList: { add: v => classes.add(v), remove: v => classes.delete(v), contains: v => classes.has(v) },
    setAttribute() {}, querySelectorAll: () => [], querySelector: () => null, remove() { this.removed = true; },
  };
  const document = {
    createElement: () => dialog, body: { appendChild() {} }, getElementById: () => null,
    querySelectorAll: () => [], addEventListener() {},
  };
  const sandbox = vm.createContext(withI18n({
    window: { addEventListener() {} }, esc, agentLabel, document, timeOf: iso, fmtNum: String, fmtDur: (ms) => ms / 1000 + 's',
    RunProgress: require('@craftorio/shared/run-progress-model.js'),
  }));
  sandbox.window.RunChatModel = require('../../views/runchat/run-chat-model');
  installClock(sandbox);
  const load = path => vm.runInContext(fs.readFileSync(require.resolve(path), 'utf8'), sandbox);
  load('@craftorio/ui-kit/dialog.js');
  load('../../views/run/run-metrics.js');
  sandbox.RunMetrics = sandbox.window.RunMetrics;
  load('../../views/run/run-timeline.js');
  return { ...sandbox.window.RunTimeline, dialog, isOpen: () => sandbox.window.Dialog.isOpen(dialog) };
}

test('A missing visit is not invented; overlapping steps count once and gaps are not called pauses', () => {
  const { render } = timeline();
  const html = render({ status: 'success', startedAt: NOW, finishedAt: NOW + 10000, steps: [
    { step: 'ci', durationMs: 5000 },
    { step: 'develop', ts: iso(NOW), durationMs: 4000 },
    { step: 'test', ts: iso(NOW + 3000), durationMs: 4000 },
  ] });
  assert.match(html, /In steps<\/dt><dd>7s/);
  assert.match(html, /Between steps<\/dt><dd>3s/);
  assert.match(html, /Some step times/);
  assert.doesNotMatch(html, /NaN|Infinity|pause/i);
});

test('CI polling stays in its phase, capped at now and counted once across overlapping checks', () => {
  const { render } = timeline();
  const html = render({ status: 'running', startedAt: NOW - 10000,
    steps: [{ step: 'ci', visit: 1, ts: iso(NOW - 10000), durationMs: 1000 }],
    ciWaits: new Map([[1, [{ start: NOW - 9000, end: NOW - 4000 }, { start: NOW - 4200, end: NOW + 50000 }]]]) });
  assert.match(html, /CI \(waiting for checks\)/);
  assert.match(html, /In steps<\/dt><dd>10s/);
  assert.match(html, /Between steps<\/dt><dd>0s/);
});

test('A live human gate ends at now, and a run with no visits does not draw a fictitious bar', () => {
  const { render } = timeline();
  const run = { status: 'running', startedAt: NOW - 30000, steps: [] };
  assert.doesNotMatch(render(run), /data-pass/);
  run.steps.push({ step: 'human_review', type: 'human_approval', ts: iso(NOW - 20000), status: 'waiting', durationMs: 0 });
  const html = render(run);
  assert.match(html, /Waiting for a decision/);
  assert.match(html, /In steps<\/dt><dd>20s/);
  assert.doesNotMatch(html, /Run completed/);
  run.steps.unshift({ step: 'edit', type: 'human_edit', ts: iso(NOW - 25000), durationMs: 5000, status: 'done' });
  assert.match(render(run), /Human steps<\/dt><dd>2/);
});

test('The phase drawer opens the selected original visit after a skipped time and retry', () => {
  const { render, bind, dialog, isOpen } = timeline();
  const run = { status: 'success', steps: [
    { step: 'ci', ts: null },
    { step: 'suite', ts: iso(NOW - 4000), durationMs: 2000, visit: 1, status: 'failed' },
    { step: 'suite', ts: iso(NOW - 2000), durationMs: 2000, visit: 2, status: 'done' },
  ] };
  const html = render(run);
  assert.match(html, / failed<\/span>/);
  assert.match(html, / ran again<\/span>/);
  const phase = html.match(/data-phase="(\d+)"/)[1];
  const box = {};
  const click = (dataset) => ({ target: { closest: () => ({ dataset }) } });
  let index;
  bind({ querySelector: () => box }, run, { openStep: (i) => { index = i; } });
  box.onclick(click({ phase }));
  assert.ok(isOpen());
  assert.match(dialog.innerHTML, /data-visit="2"/);
  dialog.onclick(click({ visit: '2' }));
  assert.equal(index, 2);
  assert.equal(isOpen(), false);
});

test('The header pipeline defines visits and check grouping, even when recorded groups differ', () => {
  const { render, bind, dialog } = timeline();
  const order = ['develop', 'secret_scan', 'developer_screenshots', 'code_review'];
  const pipeline = [
    { key: 'group:Code', name: 'Code', grouped: true, steps: order.slice(0, 3) },
    { key: 'group:Review', name: 'Review', grouped: true, steps: order.slice(3) },
  ];
  const groups = [{ name: 'Original', steps: order }];
  const steps = order.concat(order).map((step, i) => ({
    step, visit: i < order.length ? 1 : 2, durationMs: 200, ts: iso(NOW + i * 200), status: 'done',
  }));
  const run = { status: 'success', startedAt: NOW, finishedAt: NOW + 5400, steps, pipeline, groups };
  const html = render(run);
  assert.equal(html.match(/<span class="text-prose">Back to Code<\/span>/g)?.length, 1);
  assert.match(html, /<span>2\.7s<\/span>/);
  const box = {};
  bind({ querySelector: () => box }, run, { openStep: () => {} });
  box.onclick({ target: { closest: () => ({ dataset: { point: '0' } }) } });
  assert.match(dialog.innerHTML, /data-visit="4"/);
  assert.match(dialog.innerHTML, /visit 2/);
  assert.equal(html.match(/data-phase=/g).length, 2);
  assert.equal(html.match(/data-pass=/g).length, 4);
  assert.doesNotMatch(html, /Original/);

  // A validation gate between two visits to the same group must start another round.
  const gate = { key: 'gate:developer_check', name: 'developer_check', gate: true, steps: ['developer_check'] };
  const loop = ['develop', 'developer_check', 'develop'].map((step, i) => ({
    step, visit: i === 2 ? 2 : 1, durationMs: 200, ts: iso(NOW + i * 200), status: 'done',
  }));
  const gated = render({ ...run, steps: loop, pipeline: [pipeline[0], gate] });
  assert.match(gated, /Your check/);
  assert.match(gated, /Back to Code/);
});

test('Recorded custom groups keep their names and changing runs dismisses the shared sheet', () => {
  const { render, bind, dialog, isOpen } = timeline();
  const run = {
    id: 'one', status: 'running', groups: [{ name: 'Read & map', steps: ['foo', 'bar'] }],
    steps: ['foo', 'loose', 'bar'].map((step, i) => ({ step, ts: iso(NOW - 3000 + i * 1000), durationMs: 500 })),
  };
  const html = render(run);
  assert.match(html, /Read &amp; map/);
  assert.doesNotMatch(html, /pass 2|Back to/);
  const box = {};
  bind({ querySelector: () => box }, run, { openStep: () => {} });
  box.onclick({ target: { closest: () => ({ dataset: { phase: '0' } }) } });
  assert.ok(isOpen());
  assert.match(dialog.innerHTML, /data-visit="2"/);
  render(run);
  assert.ok(isOpen());
  render({ ...run, id: 'two' });
  assert.equal(isOpen(), false);
  assert.ok(dialog.removed);
});

test('Failure and immediate retry keep their own markers and original visits at the same instant', () => {
  const { render, bind, dialog, close } = timeline();
  const { document } = createDom();
  const run = { status: 'running', startedAt: NOW - 30000, steps: [
    { step: 'develop', ts: iso(NOW - 30000), durationMs: 26000, visit: 1, status: 'failed' },
    { step: 'develop', ts: iso(NOW - 4000), visit: 2, status: 'running' },
  ] };
  const box = document.body;
  const draw = () => {
    box.innerHTML = render(run);
    const strip = box.querySelector('.run-timeline-strip');
    strip.clientWidth = 320;
    const marks = [...strip.querySelectorAll('.run-timeline-mark')];
    // The mini DOM stores inline CSS as a raw attribute.
    for (const mark of marks) mark.style.setProperty('--at', mark.getAttribute('style').split('--at:')[1]);
    bind(box, run, { openStep() {} });
    return marks;
  };
  const marks = draw();
  assert.equal(marks.length, 2);
  assert.match(marks[0].getAttribute('aria-label'), /failed/);
  assert.match(marks[1].getAttribute('aria-label'), /ran again/);
  assert.equal(marks[0].style['--at'], marks[1].style['--at']);
  assert.deepEqual(marks.map(mark => mark.style['--lift']), ['32px', '0px']);
  for (const [i, mark] of marks.entries()) {
    assert.equal(mark.hidden, false);
    box.querySelector('.run-timeline').onclick({ target: mark });
    assert.ok(dialog.innerHTML.includes('data-visit="' + i + '"'));
    close();
  }
  // Repeated attempts one millisecond apart must not grow the chart indefinitely.
  for (let i = 0; i < 8; i++) run.steps.splice(-1, 0, {
    step: 'develop', ts: iso(NOW - 4000 + i), durationMs: 1, visit: i + 2, status: 'failed',
  });
  run.steps.at(-1).ts = iso(NOW - 3992);
  const burst = draw();
  assert.equal(burst.filter(m => !m.hidden).length, 3);
  const more = box.querySelector('.run-timeline-more');
  assert.equal(more.hidden, false);
  box.querySelector('.run-timeline').onclick({ target: more });
  assert.equal(box.querySelector('.run-timeline-events details').open, true);
  assert.equal(box.querySelectorAll('[data-testid="run-timeline-event"]').length, burst.length);
});
