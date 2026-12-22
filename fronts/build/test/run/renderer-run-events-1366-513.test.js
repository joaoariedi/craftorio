// #513: measure the Run screen at 1366px with the real page and css-layout. Events gets
// a full row. Check the session cards and the summary in their current tabs as well.
// Within the header grid, only the actions share the first row with the run name.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const { parseHtml, styleSheet, layoutOf, elements, textOf, CH } = require('@craftorio/ui-kit/test/css-layout.js');

const RUN_ID = '20261209-164900-5130513a';
const WINDOW = 1366;
const SHEETS = ['style.css', 'views/run/run.css'];
const TITLE = 'Atualizar a tela de execuções com os novos filtros de status';
const NAME_MIN_CHARS = 16; // a readable name: "Atualizar a tela" before its "…"
test.afterEach(() => I18n.setLanguage('en'));

const ev = (seq, type, extra = {}) => ({ seq, ts: `2026-12-09T16:49:${String(seq).padStart(2, '0')}.000Z`, run_id: RUN_ID, type, ...extra });
// a finished run with the orchestrator and one agent session whose token counts are large (the issue's "794.367 / 10.82…")
const EVENTS = [
  ev(1, 'workflow.started', { workflow: 'feature', version: '1', mock: true, title: TITLE, inputs: { task: TITLE }, steps: [{ id: 'develop' }] }),
  ev(2, 'session.opened', { session_id: 'orchestrator', session: { agent: 'orchestrator', provider: 'engine', model: 'engine (deterministic)', status: 'idle' } }),
  ev(3, 'session.opened', { session_id: 's1', step_id: 'develop', session: { agent: 'developer', provider: 'claude', model: 'claude-opus-5-5', status: 'idle' } }),
  ev(4, 'step.started', { step_id: 'develop', visit: 1 }),
  ev(5, 'session.updated', { session_id: 's1', session: { turns: 3, active_ms: 95000, tokens: { input: 794367, cache_read: 0, output: 10823 } } }),
  ev(6, 'session.closed', { session_id: 's1', status: 'done', session: { status: 'done' } }),
  // files changed: the row shows "Revisar mudanças" and "Retomar da etapa…", as on the issue's run
  ev(7, 'step.finished', { step_id: 'develop', visit: 1, status: 'success', output: { files_changed: ['fronts/build/views/runs/runs.js'] } }),
  ev(8, 'session.closed', { session_id: 'orchestrator', status: 'done', session: { status: 'done' } }),
  ev(9, 'workflow.finished', { status: 'success' }),
];

async function openEvents(lang = 'pt-BR') {
  const page = await loadPage({
    api: {
      runEvents: async (id) => (id === RUN_ID ? EVENTS.map((e) => JSON.parse(JSON.stringify(e))) : []),
      listActiveRuns: async () => [],
      listRuns: async () => ({ runs: [] }),
    },
  });
  page.sandbox.__runId = RUN_ID;
  page.run('openPastRun(__runId)');
  await settle(30);
  if (lang !== 'en') {
    page.sandbox.__lang = lang;
    page.run('InterfaceLanguage.apply({ language: { interface: __lang } })');
    await settle(20);
  }
  page.$('#run-tab-events').click();
  await settle(20);
  assert.equal(page.run('I18n.getLanguage()'), lang);
  assert.match(page.$('#run-layout').getAttribute('class'), /\brun-layout-events\b/, 'the Events tab shows (#run-layout has run-layout-events)');
  assert.ok(page.$('#sessions [data-testid="run-session-card"]'), 'the run\'s session cards are drawn');
  assert.ok(page.$('[data-testid="run-event"]'), 'the run\'s events are drawn');
  return page;
}

// the Run screen's markup with the stylesheets cascaded onto it
function measured(page) {
  const doc = parseHtml(`<div class="app"><main class="main">${page.$('#view-run').outerHTML}</main></div>`);
  const all = elements(doc);
  const shell = styleSheet(['style.css'], { viewport: WINDOW });
  const width = mainWidth(shell, WINDOW);
  const sheet = styleSheet(SHEETS, { viewport: WINDOW, container: width });
  return { all, sheet, width, L: layoutOf(sheet) };
}

function px(v) {
  const s = String(v ?? '').trim();
  if (s === '0') return 0;
  let m = /^([\d.]+)px$/.exec(s);
  if (m) return Number(m[1]);
  m = /^([\d.]+)r?em$/.exec(s);
  if (m) return Number(m[1]) * 13; // css-layout's 13px UI font
  return null;
}

// a declaration as run.css / style.css write it for this exact selector (the last one wins)
function declared(sheet, selector, prop) {
  const d = sheet.rules.filter((r) => r.selector === selector).flatMap((r) => r.decls).filter((x) => x.prop === prop).pop();
  return d ? d.value : null;
}
const columnGap = (sheet, selector) => {
  const g = declared(sheet, selector, 'gap');
  assert.ok(g, `${selector} declares a gap`);
  return px(g.split(/\s+/).pop());
};

// the width of a column of the shell; a token (`var(--area-menu-width)`) is read from style.css `:root`
const shellWidth = (sheet, cls) => {
  const [el] = elements(parseHtml(`<nav class="${cls}"></nav>`));
  const { width } = sheet.computed(el);
  const token = /^var\((--[\w-]+)\)$/.exec(width);
  const w = px(token ? declared(sheet, ':root', token[1]) : width);
  assert.ok(w > 0, `style.css .${cls} width should resolve to pixels at this viewport: ${width}`);
  return w;
};
const mainWidth = (sheet, viewport) => viewport - shellWidth(sheet, 'nav-rail') - shellWidth(sheet, 'sidebar');

// grid-template-columns resolved for `width` px: px tracks, fr tracks and minmax(<px>, <fr>) tracks
function gridColumns(template, width, gap) {
  const tracks = [];
  let depth = 0;
  let cur = '';
  for (const ch of template.trim()) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && !depth) { if (cur) tracks.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) tracks.push(cur);
  const parsed = tracks.map((tr) => {
    let m = /^([\d.]+)px$/.exec(tr);
    if (m) return { fixed: Number(m[1]) };
    m = /^([\d.]+)fr$/.exec(tr);
    if (m) return { min: 0, fr: Number(m[1]) };
    m = /^minmax\(\s*([\d.]+)(?:px)?\s*,\s*([\d.]+)fr\s*\)$/.exec(tr);
    if (m) return { min: Number(m[1]), fr: Number(m[2]) };
    throw new Error(`a grid track this test cannot resolve: ${tr}`);
  });
  const out = parsed.map((p) => p.fixed ?? null);
  let free = width - gap * (parsed.length - 1) - parsed.reduce((a, p) => a + (p.fixed || 0), 0);
  let flex = parsed.map((p, i) => (p.fixed == null ? i : -1)).filter((i) => i >= 0);
  for (;;) {
    const unit = free / flex.reduce((a, i) => a + parsed[i].fr, 0);
    const frozen = flex.filter((i) => parsed[i].fr * unit < parsed[i].min);
    if (!frozen.length) { for (const i of flex) out[i] = parsed[i].fr * unit; break; }
    for (const i of frozen) { out[i] = parsed[i].min; free -= parsed[i].min; }
    flex = flex.filter((i) => !frozen.includes(i));
    if (!flex.length) break;
  }
  return out;
}

function panelColumns(all, sheet, width) {
  const layout = all.find((e) => e.attrs.id === 'run-layout');
  return { layout, cols: gridColumns(sheet.computed(layout).gridTemplateColumns, width, 1) };
}

test('#513 at 1366 px the Events, Sessions and Summary panels fit their columns (pt-BR)', async () => {
  const page = await openEvents();
  for (const [tab, names] of [['events', ['detail-panel']], ['activity', ['detail-panel']], ['summary', ['config']]]) {
    if (tab !== 'events') {
      page.$('#run-tab-' + tab).click();
      await settle(20);
    }
    if (tab === 'activity') {
      page.$('[data-activity-sessions]').click();
      await settle(20);
      const { all, L } = measured(page);
      for (const [id, width] of [['sessions', 372], ['tab-detail', 744]]) {
        const pane = all.find(e => e.attrs.id === id);
        assert.deepEqual(L.overflows(pane, width), [], id);
      }
      page.$('#run-session-close').click();
    }
    const { all, sheet, width, L } = measured(page);
    const { layout, cols } = panelColumns(all, sheet, width);
    const panels = shown(sheet, layout);
    assert.equal(cols.length, 1, tab + ' grid tracks');
    assert.equal(panels.length, names.length, tab + ' visible panels');
    for (const [i, panel] of panels.entries()) {
      assert.ok(panel.classes.has(names[i]), tab + ' shows ' + names[i]);
      const width = cols[i % cols.length];
      const found = L.overflows(panel, width);
      assert.deepEqual(found, [], `${tab} / ${names[i]} (${Math.round(width)}px):\n${found.join('\n')}`);
    }
  }
});

for (const [lang, button] of [['pt-BR', 'Ver JSON'], ['en', 'View JSON']]) {
  test(`#513 the Events table shows a row's whole time and its whole "${button}" button at 1366 px (${lang})`, async () => {
    const page = await openEvents(lang);
    const { all, sheet, width, L } = measured(page);
    const { cols } = panelColumns(all, sheet, width);
    const table = all.find((e) => e.tag === 'table' && e.classes.has('run-events-table'));
    assert.ok(table, 'the Events table');
    assert.equal(cols.length, 1, 'the table takes the whole row');
    const tableWidth = cols[0] - 32; // .detail-panel has no padding, .tab-body.run-events 16px each side
    // a header cell's width: css-layout never matches :nth-child, so its run.css rule is read by its selector
    const thWidth = (n) => {
      const v = declared(sheet, `.run-events-table th:nth-child(${n})`, 'width');
      const m = /^([\d.]+)%$/.exec(String(v));
      return m ? (Number(m[1]) / 100) * tableWidth : px(v);
    };
    const row = all.find((e) => e.attrs['data-testid'] === 'run-event');
    const cells = row.children.filter((c) => c.tag === 'td');
    const cellPad = (td) => (px(sheet.computed(td).padL) || 0) + (px(sheet.computed(td).padR) || 0);
    const problems = [];
    // the time: its text on one line (the hour's digits depend on the time zone: "1:49:01 PM", "13:49:01")
    const timeBox = thWidth(1);
    const time = textOf(cells[0]).trim();
    assert.match(time, /^\d{1,2}:\d\d:\d\d( [AP]M)?$/, 'the first cell is the event\'s time');
    const timeNeed = Math.max(time.length, lang === 'en' ? '12:00:00 PM'.length : '00:00:00'.length) * CH;
    if (timeBox === null || timeNeed > timeBox - cellPad(cells[0])) problems.push(`the time "${time}" needs ${timeNeed}px in a ${timeBox - cellPad(cells[0])}px cell: it reads "${time.slice(0, 6)}…"`);
    // the button: its min-content (text and padding)
    const jsonCell = cells[cells.length - 1];
    const btn = elements(jsonCell).find((e) => e.tag === 'button');
    assert.ok(btn && textOf(btn).includes(button), `the last cell holds the "${button}" button`);
    const jsonBox = thWidth(cells.length);
    const need = L.minContent(btn);
    if (jsonBox === null || need > jsonBox - cellPad(jsonCell)) problems.push(`the "${button}" button needs ${Math.round(need)}px in a ${jsonBox - cellPad(jsonCell)}px cell: cut at the right edge`);
    assert.deepEqual(problems, [], problems.join('\n'));
  });
}

// the room a flex item keeps once the row is short of it: all its content when it never shrinks
// (flex: none), its min-width when it may shrink below its content (a px min-width or overflow
// hidden), else its min-content
function floorOf(L, sheet, el) {
  const s = sheet.computed(el);
  if (s.flexShrink === 0) return maxContent(sheet, el);
  const min = px(s.minWidth);
  if (min !== null) return min;
  if (/^(hidden|clip|auto|scroll)$/.test(s.overflowX)) return 0;
  return L.minContent(el);
}
const shown = (sheet, el) => el.children.filter((c) => c.tag && sheet.computed(c).display !== 'none');
// a flex: none item's width: its max-content, its text on one line plus its own and its children's side
// paddings (gaps and borders left out, so it errs on the side of more room for the name)
function maxContent(sheet, el) {
  if (el.text != null) {
    const flexParent = /flex|grid/.test(sheet.computed(el.parent).display);
    const s = el.text.replace(/\s+/g, ' ');
    return flexParent && !s.trim() ? 0 : s.length * CH;
  }
  const s = sheet.computed(el);
  if (s.display === 'none') return 0;
  return (px(s.padL) || 0) + (px(s.padR) || 0) + el.children.reduce((a, c) => a + maxContent(sheet, c), 0);
}

test(`#513 at 1366 px the tab row leaves the run's name at least ${NAME_MIN_CHARS} characters (pt-BR, Events tab)`, async () => {
  const page = await openEvents();
  const { all, sheet, width, L } = measured(page);
  const row = all.find((e) => e.classes.has('run-tab-row'));
  const title = all.find((e) => e.attrs.id === 'run-screen-title');
  const crumb = all.find((e) => e.classes.has('run-breadcrumb'));
  const name = all.find((e) => e.classes.has('run-screen-name'));
  assert.ok(row && title && crumb && name, 'the tab row, its title, the breadcrumb and the run\'s name');
  assert.ok(textOf(name).includes('Atualizar a tela'), `the name is the run's title: "${textOf(name)}"`);
  // the row: every item but the title keeps its content (flex: none); the title takes what is left
  assert.equal(sheet.computed(row).display, 'grid');
  assert.equal(declared(sheet, '#view-run .run-tabs-line', 'grid-column'), '1 / -1');
  assert.equal(declared(sheet, '#view-run .run-tabs-line', 'grid-row'), '-2 / -1');
  const rowItems = shown(sheet, row).filter((item) => !item.classes.has('run-tabs-line'));
  const rowContent = width - (px(sheet.computed(row).padL) || 0) - (px(sheet.computed(row).padR) || 0);
  const others = rowItems.filter((c) => c !== title).reduce((a, c) => a + maxContent(sheet, c), 0);
  const titleBox = Math.max(rowContent - others - columnGap(sheet, '#view-run .run-tab-row') * (rowItems.length - 1), px(sheet.computed(title).minWidth) || 0);
  // the title: the breadcrumb, then its badges and marks
  const titleItems = shown(sheet, title);
  const beside = titleItems.filter((c) => c !== crumb).reduce((a, c) => a + floorOf(L, sheet, c), 0);
  const crumbBox = Math.max(titleBox - beside - columnGap(sheet, '#view-run .run-tab-row > .run-screen-title') * (titleItems.length - 1), px(sheet.computed(crumb).minWidth) || 0);
  // the breadcrumb: Runs ›, the workflow (it may vanish), ›, the name
  const crumbItems = shown(sheet, crumb);
  const lead = crumbItems.filter((c) => c !== name).reduce((a, c) => a + floorOf(L, sheet, c), 0);
  const nameBox = crumbBox - lead - columnGap(sheet, '.run-breadcrumb') * (crumbItems.length - 1);
  const need = NAME_MIN_CHARS * CH;
  const parts = (items, w) => items.map((c) => `${c.attrs.id || c.attrs.class || c.tag} "${textOf(c).replace(/\s+/g, ' ').trim().slice(0, 40)}" ${Math.round(w(c))}`).join(', ');
  assert.ok(nameBox >= need, `the run's name gets ${Math.round(nameBox)}px (about ${Math.floor(nameBox / CH)} characters), under ${need}px:\n`
    + `the row's items take ${Math.round(others)}px of ${Math.round(rowContent)}px (${parts(rowItems.filter((c) => c !== title), (c) => maxContent(sheet, c))})\n`
    + `the title's badges and marks ${Math.round(beside)}px of ${Math.round(titleBox)}px (${parts(titleItems.filter((c) => c !== crumb), (c) => floorOf(L, sheet, c))})`);
});
