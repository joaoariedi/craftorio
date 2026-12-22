// #515: a project's page at 1366 px, the most common laptop width.
// - Summary › Recent runs: each run is one <button class="pv-sum-run"> and its title (runTitleHtml)
//   carries the rename pencil, another <button>. A browser's parser never nests buttons: the inner
//   <button> start tag closes the row, so the pencil and the run's workflow and date fall out of it
//   (the pencil on a 16 px line of its own, the date closer to the next run than to its own).
// - Runs: the run list's row (ui-kit run-list.js runListRow) is a grid with fixed 70 px Tokens and Cost
//   tracks and its .pr-meta cells are nowrap (style.css), so "81,9k tokens" runs into the "›" chevron.
// - Summary › Reports: a report's status badge ("Desatualizado · 6 commits desde") wrapped in two lines
//   beside the name and cut the name ("churn-compl…"); it now stays one line and goes under the name.
// - Quality › Git numbers › Hotspots: the table's columns need more than the 1060 px the tab has
//   at 1366 px (the issue's measure), so Complexity, Worst function and Quadrant only show with a
//   horizontal scroll; the File cell's max-width (420 px) does not hold in a table.
// - Code › City without WebGL: the legend, the "Most connected" panel and the camera's buttons were drawn
//   over the message that stands in for the scene; with no scene (data-scene="none") the camera's buttons
//   and the hint are hidden and the message takes the column between the panels.
// - Settings › Workflows › Workflow per issue type: in the Mode cell a word wider than its tile, or the
//   workflow file the row fills, ran over the next tile and the "What it proves" column.
// Seams: the whole page (packages/ui-kit/test/agent-chat-page-harness.js), ProjectSummary.show,
// runListRow, ProjectHealth.show, ProjectCity.create and WorkflowTiles.tiles with the api answers faked;
// the rendered markup measured with no browser by packages/ui-kit/test/css-layout.js (a fixed width per
// character), as #513 does.
// (Split by module, #241: Quality › Hotspots and Code › City are in
// fronts/analyser/test/city-and-quality/project-quality-city-1366-515.test.js.)
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const { parseHtml, styleSheet, layoutOf, elements, textOf, describe } = require('@craftorio/ui-kit/test/css-layout.js');

const TAB_WIDTH = 1060; // the Quality tab's content box at 1366 px, as the issue measured it
test.afterEach(() => I18n.setLanguage('en'));

async function pageIn(lang, api = {}) {
  const page = await loadPage({ api: { getSettings: async () => ({}), ...api } });
  page.sandbox.__lang = lang;
  page.run('InterfaceLanguage.apply({ language: { interface: __lang } })');
  await settle(20);
  assert.equal(page.run('I18n.getLanguage()'), lang);
  return page;
}

const RUN = {
  runId: '20261208-161700-5150515a', workflow: 'feature', file: 'feature.yaml', status: 'success', mock: true,
  task: 'Mostrar o histórico de execuções por projeto', startedAt: '2026-12-08T19:17:00.000Z', durationMs: 412000,
  tokens: { input: 70000, output: 11900, cache_read: 0, cache_write: 0, reasoning: 0, total: 81900 }, costUsd: 0.42,
};


test('#515 Summary › Recent runs: a run\'s row holds no other button (the browser would split the row at the rename pencil)', async () => {
  const page = await pageIn('pt-BR');
  page.sandbox.__pv = { id: 'p1', project: { id: 'p1', name: 'fixture', folder: 'C:/fixture', exists: true }, runs: [RUN, { ...RUN, runId: '20261208-150000-5150515b' }] };
  page.run('window.__box = document.createElement("div"); document.body.appendChild(__box); ProjectSummary.show(__pv, __box)');
  await settle(20);
  const doc = parseHtml(page.run('__box.innerHTML'));
  const rows = elements(doc).filter((e) => e.classes.has('pv-sum-run'));
  assert.equal(rows.length, 2, 'the Summary lists the two recent runs (.pv-sum-run)');
  assert.equal(rows[0].tag, 'button', 'a recent run is a button');
  const nested = rows.flatMap((r) => elements(r).filter((e) => ['button', 'a', 'input', 'select', 'textarea'].includes(e.tag)).map((e) => `${describe(r)} holds ${describe(e)}`));
  assert.deepEqual(nested, [], `a <button> inside a <button> is closed by the browser at the inner one:\n${nested.join('\n')}`);
});

test('#515 Runs: every .pr-meta of a run\'s row fits its grid track at 1366 px (pt-BR, costs in tokens)', async () => {
  const page = await pageIn('pt-BR');
  page.sandbox.__row = RUN;
  const html = String(page.run('runListRow(__row, { expanded: new Set(), msgs: new Map(), columns: new Map() })'));
  const doc = parseHtml(html);
  const sheet = styleSheet(['style.css']);
  const L = layoutOf(sheet);
  const row = elements(doc).find((e) => e.classes.has('pr-row'));
  assert.ok(row, 'the run\'s row (.pr-row)');
  const tracks = sheet.computed(row).gridTemplateColumns.replace(/minmax\([^)]*\)/g, 'flex').split(/\s+/);
  const items = row.children.filter((c) => c.tag && sheet.computed(c).display !== 'none');
  const metas = items.map((c, i) => ({ c, track: tracks[i] })).filter(({ c }) => c.classes.has('pr-meta'));
  assert.equal(metas.length, 4, 'Started, Duration, Tokens and Cost');
  assert.match(textOf(metas[3].c), /81,9k\s*tokens/, `the Cost cell reads the run's tokens: "${textOf(metas[3].c)}"`);
  // a grid item is a block whatever its display: its min-content (the nowrap value, the label above it) against its track
  const found = metas.flatMap(({ c, track }) => {
    const w = Number(/^([\d.]+)px$/.exec(track)?.[1]);
    assert.ok(w, `a .pr-meta sits in a px track: ${track}`);
    const need = L.minContent(c);
    return need > w + 0.5 ? [`${describe(c)}: needs ${Math.round(need)}px in its ${track} track`] : [];
  });
  assert.deepEqual(found, [], `wider than their track, over the next column:\n${found.join('\n')}`);
});

test('#515 Summary › Reports: a long status goes under the report\'s name on one line, instead of wrapping and cutting the name (pt-BR)', async () => {
  const page = await pageIn('pt-BR', {
    listSeeds: async () => [{ id: 's1', name: 'churn-complexity', lastRun: '2026-12-01T10:00:00Z', commitsSince: 6 }],
  });
  page.sandbox.__pv = { id: 'p1', project: { id: 'p1', name: 'fixture', folder: 'C:/fixture', exists: true }, runs: [] };
  page.run('window.__box = document.createElement("div"); document.body.appendChild(__box); ProjectSummary.show(__pv, __box)');
  await settle(20);
  const doc = parseHtml(`<div class="project-view">${page.run('__box.innerHTML')}</div>`);
  const sheet = styleSheet(['style.css', 'views/project/project.css']);
  const L = layoutOf(sheet);
  const card = elements(doc).find((e) => e.attrs['data-testid'] === 'project-summary-reports');
  assert.ok(card, 'the Reports card');
  const row = elements(card).find((e) => e.classes.has('pv-sum-row'));
  const badge = row && row.children.find((c) => c.tag && c.classes.has('badge'));
  assert.ok(badge, 'a report\'s row with its status badge');
  assert.match(textOf(badge), /6 commits/, `the status says the commits since: "${textOf(badge)}"`);
  const problems = [];
  if (sheet.computed(row).flexWrap !== 'wrap') problems.push(`the row keeps the name and the badge on one line (flex-wrap: ${sheet.computed(row).flexWrap}): the badge wraps in two lines and cuts the name`);
  if (!L.truncates(badge)) problems.push('the badge wraps its text instead of keeping one line that ends in "…" when even a line of its own is short');
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('#515 Settings › Workflow per issue type: nothing in the Mode cell runs out of its narrowest column (170 px)', async () => {
  const page = await pageIn('pt-BR');
  const tiles = page.run(`WorkflowTiles.tiles({ kind: 'feature', value: 'feature', label: 'Feature', act: 'data-ps-act="pick"', testid: 'settings-workflow-tile',
    choices: [{ value: 'feature', label: 'PR remoto · revisão_humana_obrigatória' }, { value: 'feature-local', label: 'Merge local · sem PR' }] })`);
  const fills = '<p class="muted small ps-fills" data-testid="settings-workflow-fills-feature">Preenche <b>Modo: PR remoto</b> → <span class="mono">feature_mobile_release_train.yaml</span></p>';
  const html = `<div class="ps-content"><div class="ps-type-table" role="table"><div class="ps-type-row" role="row">
    <div class="ps-type-cell ps-type-mode" role="cell" data-testid="settings-type-mode-feat"><div class="ps-kind" data-testid="settings-workflow-row-feature"><h4>Feature</h4>
    <div class="ps-kind-body">${tiles}${fills}</div></div></div></div></div></div>`;
  const doc = parseHtml(html);
  const sheet = styleSheet(['style.css', 'workflow-tiles.css', 'views/project/project-settings.css']);
  const L = layoutOf(sheet);
  const cell = elements(doc).find((e) => e.classes.has('ps-type-mode'));
  const found = L.overflows(cell, 170);
  assert.deepEqual(found, [], `wider than the Mode cell, over the next tile and "What it proves":\n${found.join('\n')}`);
});
