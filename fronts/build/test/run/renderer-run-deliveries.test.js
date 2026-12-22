// Deliveries reads summaries only. These checks use the real status, folder and cost-free UI helpers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox');
const { createDom, textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { esc, agentLabel } = require('@craftorio/ui-kit/test/page-pieces');

function deliveries(runDiff) {
  const { window, document, errors } = createDom();
  const $ = s => document.querySelector(s);
  document.body.innerHTML = '<div id="run-deliveries"></div><div id="run-artifact-files"></div>';
  const opened = [], requests = [], selected = [];
  const panel = { files: [], runId: 'one', root: $('#run-artifact-files'), select: item => selected.push(item.path) };
  window.Select = require('@craftorio/ui-kit/select');
  window.PrCard = require('@craftorio/shared/pr-card');
  window.DiffViewerModel = require('@craftorio/ui-kit/diff-viewer-model');
  window.DiffViewer = { open: item => opened.push(item) };
  window.RunChatModel = require('../../views/runchat/run-chat-model');
  const api = { runDiff: async (...args) => { requests.push(args); return runDiff(...args); } };
  const sandbox = withI18n({ $, document, window, api, esc, agentLabel, StatusPill: require('@craftorio/ui-kit/status-pill') });
  vm.runInNewContext(fs.readFileSync(require.resolve('../../views/run/run-deliveries.js'), 'utf8'), sandbox);
  const view = { run: { id: 'one', title: '<img>', status: 'success' }, events: [] };
  return { $, view, errors, panel, selected, opened, requests, render: () => window.RunDeliveries.render(view, panel), refresh: window.RunDeliveries.refreshSearch };
}
const finish = (step_id, output) => ({ type: 'step.finished', step_id, output });
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Deliveries uses the last suite attempt, never treats a skipped or unreported result as a pass', async () => {
  const { $, view, errors, render } = deliveries(async () => ({ files: [] }));
  view.events.push(
    finish('suite', { kind: 'suite', status: 'pass' }), finish('suite', { kind: 'suite', status: 'hang', round: 2 }),
    finish('ci', { ci_status: 'pending' }), finish('e2e', { status: 'skipped' }), finish('red_check', {}),
    finish('acceptance_tests', { tests_added: ['test/a.js', 'test/<script>.js'], e2e_files: ['test/a.js'] }),
  );
  render();
  await settle();
  assert.equal($('.rd-heading img'), null);
  assert.equal($('.rd-checks script'), null);
  assert.equal($('.rd-checks [data-status="success"]'), null);
  // #822: a pending CI reads as in Recent activity ("Waiting for CI")
  for (const state of ['failed', 'waiting_ci', 'skipped']) assert.ok($('.rd-checks [data-status="' + state + '"]'));
  assert.equal($('.rd-checks').querySelectorAll('li').length, 6);
  assert.deepEqual(errors, []);
});

test('Deliveries requests a summary, leaves folders open and links an exact path to the shared diff viewer', async () => {
  const { $, render, requests, opened, errors } = deliveries(async () => ({ files: [
    { file: 'src/a.js', added: 4, deleted: 1 }, { file: 'src/b.js', added: 1, deleted: 3 },
  ] }));
  render();
  await settle();
  const group = $('.rd-files details');
  group.open = true;
  render();
  assert.deepEqual(requests, [['one', null, null, true]]);
  assert.equal($('.rd-files details').open, true);
  assert.match(textOf($('.rd-count')), /\+5\s*−4/);
  $('[data-rd-file="src/b.js"]').click();
  assert.equal(opened[0].runId, 'one');
  assert.equal(opened[0].file, 'src/b.js');
  assert.deepEqual(errors, []);
});

test('A late diff from the previous run cannot replace reported files or invent missing line counts', async () => {
  let release;
  const late = new Promise(resolve => { release = resolve; });
  const { $, view, panel, render } = deliveries(id => id === 'one' ? late : { simulated: true, files: [] });
  render();
  view.run = { id: 'two', mock: true, status: 'running' };
  panel.runId = 'two';
  view.events.push(
    finish('develop', { files_changed: ['old-report.md'] }),
    finish('develop', { files_changed: ['folder/latest.md', { path: 'folder/path.md' }, { file: 'folder/file.md' }] }),
    finish('suite', { status: 'pass' }),
  );
  render();
  await settle();
  release({ files: [{ file: 'obsolete.md', added: 2, deleted: 0 }] });
  await settle();
  for (const file of ['latest.md', 'path.md', 'file.md']) assert.ok($('[data-rd-file="folder/' + file + '"]'));
  assert.equal($('[data-rd-file="old-report.md"]'), null);
  assert.equal($('[data-rd-file="obsolete.md"]'), null);
  assert.equal($('.rd-count'), null);
});

test('Artifact search also finds late arrivals, opens a real path, and resets on run change', async () => {
  const { $, view, panel, selected, render, refresh } = deliveries(() => ({ files: [] }));
  render();
  const input = $('.rd-search input');
  input.value = 'RESUME';
  input.oninput();
  panel.files = [{ path: 'reports/résumé.md', name: 'résumé.md' }, { path: 'process/jobs.log' }];
  refresh();
  assert.equal($('.rd-matches').querySelectorAll('button').length, 1);
  $('[data-rd-art]').click();
  assert.deepEqual(selected, ['reports/résumé.md']);
  assert.equal(input.value, '');
  input.value = 'jobs';
  render();
  assert.equal($('.rd-search input').value, 'jobs');
  view.run = { id: 'next', status: 'running' };
  render();
  await settle();
  assert.equal($('.rd-search input').value, '');
});

test('The delivery receipt uses the last developer summary and the recorded PR, issue and merged revision', async () => {
  const { $, view, render } = deliveries(() => ({ files: [] }));
  view.run.issues = [{ number: 17, url: 'https://example.org/a/b/issues/17' }, { number: 18, url: 'javascript:alert(0)' }];
  view.events.push(finish('develop', { summary: 'Previous summary' }),
    finish('develop', { summary: 'Changed <img>' }), finish('ci', { pr_url: 'https://example.org/a/b/pull/5' }),
    finish('pr_monitor', { commit: '123456789abcdef' }));
  render();
  await settle();
  const text = textOf($('.rd-heading'));
  for (const value of ['123456789', 'PR #5', 'Issue #17', 'Issue #18', 'Changed']) assert.ok(text.includes(value), text);
  assert.doesNotMatch(text, /Previous summary/);
  assert.equal($('.rd-heading img'), null);
  assert.equal($('.rd-heading').querySelectorAll('a').length, 2);
  view.prMonitor = { url: 'https://example.org/a/b/pull/5' };
  render();
  assert.doesNotMatch(textOf($('.rd-heading')), /PR #5/);
});

test('Areas combine nested folders, preserve paths with the same basename and retain unknown files', async () => {
  const paths = ['src/core/main.js', 'src/service/main.js', 'lib/views/main.js',
    'src/app.ts', 'scripts/main.js', 'other/main.js', 'README.md'];
  const { $, render, opened } = deliveries(() => ({ files: paths.map(file => ({ file, added: 2, deleted: 1 })) }));
  render();
  await settle();
  const details = $('.rd-files').querySelectorAll('details');
  assert.equal(details.length, 5);
  assert.match(textOf(details[0]), /src/);
  assert.ok([...details].some(item => textOf(item.querySelector('summary')).includes('lib')));
  assert.match(textOf(details[0].querySelector('.rd-count')), /\+6\s*−3/);
  for (const path of paths) {
    const button = $('[data-rd-file="' + path + '"]');
    assert.ok(textOf(button).includes(path));
    button.click();
    assert.equal(opened.at(-1).file, path);
  }
});
