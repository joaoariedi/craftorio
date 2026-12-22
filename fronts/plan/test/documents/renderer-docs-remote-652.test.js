// #652 the Documents screen when the documents live on the remote (fronts/plan/views/docs/docs.js, docs-list.js and the
// new docs-conflict.js). Acceptance tests written before the code: the real page in the renderer harness
// (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api, read through the markup the views produce.
// The contract (the developer renders exactly these; English asserted, the strings in packages/shared/i18n/en.json
// and pt-BR.json through t()):
// - brought before shown: opening Documents calls window.api.syncDocs(projectId) (channel docs:sync) and waits for
//   it before listDocItems; opening a document calls syncDocs before readDoc; every 3 minutes it syncs again, and a
//   conflict that arrives then over the open document shows the conflict screen (the page's setInterval, a no-op in
//   the harness, is the test runner's mocked one there: realTimers);
// - what arrived, in one line per arrival, in the screen's markup: syncDocs' { arrived: [{ author, item, doc, title }] }
//   → "Ana published the spec of Export runs" (the same line for an act's `publish.arrived`);
// - not published: a docs:list item whose document entry has `unpublished: { reason }` shows "Not published" and the
//   reason on its card (#docs-list); a document opened whose docs:read answer has `unpublished: { reason }` shows
//   "Not published" and the reason in the editor;
// - the conflict (docs-conflict.js, window.DocsConflict): opening a document asks window.api.listDocConflicts(projectId)
//   (channel docs:conflicts); a conflict of that item and document shows, inside an element with
//   data-testid="docs-conflict" (id "docs-conflict"), one section at a time: "Your version" with mine.text and
//   "<author>'s version, published <n> min ago" with theirs.text, and three buttons: "Keep mine"
//   (data-testid="docs-conflict-mine"), "Keep theirs" ("docs-conflict-theirs") and "Join both" ("docs-conflict-join"),
//   each with data-docs-conflict="mine" | "theirs" | "join", the click delegated from #docs-conflict (or the button's
//   own handler). Keep mine calls window.api.resolveDocConflict(projectId, item, doc, section, 'mine') (channel
//   docs:resolve-conflict, params projectId, item, doc, section, choice, text). Join both asks the writer for the joined
//   section and shows it for approval first (not tested here: an agent turn).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = '2026-12-01-export-runs';
const SPEC = '# Spec: Export runs\n\n## Problem\n\nPeople cannot take their runs elsewhere.\n\n## Requirements\n\n**R1. List.** The screen lists the runs.\n';
const REASON = 'Could not reach origin (no network).';
const CONFLICT = {
  item: ITEM, doc: 'spec', section: 'Requirements',
  mine: { text: '## Requirements\n\n**R1. List.** Mine: the last runs.\n' },
  theirs: { text: '## Requirements\n\n**R1. List.** Theirs: every run.\n', author: 'Bruno', at: new Date(Date.now() - 4 * 60e3 - 5e3).toISOString() },
};

// the Documents screen of p1; `order` every api call's name from the moment the screen is shown
// `resolve`: docs:resolve-conflict's answer (default: published)
const PUSHED = async () => ({ commit: 'f1aaaaaaaa', publish: { status: 'pushed' } });
const LOCATION = { mode: 'repo', repo: 'C:/docs', folder: 'intents', docsProjectId: 'docs', separate: true, push: true, source: 'settings' };
async function documents({ sync = async () => ({ arrived: [], published: [] }), unpublishedOnList = false, unpublishedOnRead = false, conflicts = [], beforeShow = () => {}, resolve = PUSHED, location = LOCATION } = {}) {
  const order = [];
  const logged = (name, fn) => async (...a) => { order.push(name); return fn(...a); };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      docsLocation: async () => ({ ...location }),
      listDocItems: logged('listDocItems', async () => [{
        item: ITEM, stage: 'spec', title: 'Export runs',
        docs: [{ doc: 'spec', file: `intents/${ITEM}/spec.md`, status: 'draft', translation: null, ...(unpublishedOnList ? { unpublished: { reason: REASON } } : {}) }],
      }]),
      readDoc: logged('readDoc', async (_p, item, d) => ({ item, doc: d, status: 'draft', source: { file: `intents/${item}/${d}.md`, markdown: SPEC }, translation: null, ...(unpublishedOnRead ? { unpublished: { reason: REASON } } : {}) })),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => [],
      syncDocs: logged('syncDocs', sync),
      listDocConflicts: logged('listDocConflicts', async () => conflicts.map((c) => ({ ...c }))),
      resolveDocConflict: logged('resolveDocConflict', resolve),
    },
  });
  await app.boot();
  beforeShow(app);
  order.length = 0;
  app.run("showView('docs')");
  await app.settle(10);
  app.order = order;
  return app;
}
async function openSpec(app) {
  app.order.length = 0;
  await app.run(`DocsActions.openDoc('${ITEM}', 'spec')`);
  await app.settle(10);
}
const shownMarkup = (app) => [...app.elements.values(), ...app.created].map((e) => `${e.innerHTML || ''} ${e.textContent || ''}`).join('\n');
const shownText = (app) => text(shownMarkup(app));
const before = (order, a, b) => order.indexOf(a) >= 0 && order.indexOf(a) < order.indexOf(b);

// the attributes of the first button whose data-testid is `id` in the shown markup, null when none
function buttonOf(app, id) {
  const html = shownMarkup(app);
  const m = new RegExp(`<button\\b[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</button>`).exec(html);
  if (!m) return null;
  const attrs = {};
  for (const a of m[0].slice(0, m[0].indexOf('>')).matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
  return { attrs, label: text(m[1]) };
}

test('#652 opening Documents brings the remote\'s documents before listing them', async () => {
  const app = await documents();
  assert.equal(before(app.order, 'syncDocs', 'listDocItems'), true, `calls: ${app.order.join(', ')}`);
  assert.deepEqual(app.callsTo('syncDocs')[0]?.[0], 'p1');
});

test('#652 opening a document brings the remote\'s documents before reading it', async () => {
  const app = await documents();
  await openSpec(app);
  assert.equal(before(app.order, 'syncDocs', 'readDoc'), true, `calls: ${app.order.join(', ')}`);
});

test('#652 what arrived is said in one line: "Ana published the spec of Export runs"', async () => {
  const app = await documents({ sync: async () => ({ arrived: [{ author: 'Ana', item: ITEM, doc: 'spec', title: 'Export runs' }], published: [] }) });
  assert.equal(shownText(app).includes('Ana published the spec of Export runs'), true, 'the one line of what arrived');
});

test('#652 an act not published is said on the list, with the reason', async () => {
  const app = await documents({ unpublishedOnList: true });
  const card = text(String(app.el('#docs-list').innerHTML || ''));
  assert.deepEqual([card.includes('Not published'), card.includes(REASON)], [true, true]);
});

test('#652 an act not published is said on the document, with the reason', async () => {
  const app = await documents({ unpublishedOnRead: true });
  const listed = text(String(app.el('#docs-list').innerHTML || ''));
  await openSpec(app);
  const shown = shownText(app);
  assert.deepEqual([listed.includes('Not published'), shown.includes('Not published'), shown.includes(REASON)], [false, true, true]);
});

test('#652 a conflict shows both versions of the section, who published the other and when, and three answers', async () => {
  const app = await documents({ conflicts: [CONFLICT] });
  await openSpec(app);
  const shown = shownText(app);
  assert.equal(shownMarkup(app).includes('data-testid="docs-conflict"'), true, 'the conflict screen is shown');
  assert.deepEqual(
    [shown.includes('Your version'), shown.includes('Mine: the last runs.'), shown.includes("Bruno's version, published 4 min ago"), shown.includes('Theirs: every run.')],
    [true, true, true, true],
  );
  assert.deepEqual(['docs-conflict-mine', 'docs-conflict-theirs', 'docs-conflict-join'].map((id) => buttonOf(app, id)?.label || null), ['Keep mine', 'Keep theirs', 'Join both']);
});

test('#652 Keep mine answers the conflict with the person\'s version', async () => {
  const app = await documents({ conflicts: [CONFLICT] });
  await openSpec(app);
  const button = buttonOf(app, 'docs-conflict-mine');
  assert.ok(button, 'no Keep mine button');
  const dataset = {};
  for (const [k, v] of Object.entries(button.attrs)) {
    if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  await app.click(button.attrs.id ? `#${button.attrs.id}` : '#t-conflict-mine', { dataset, attrs: button.attrs, within: ['#docs-conflict', '#docs-editor', '#docs-editor-area'] });
  await app.settle(20);
  assert.deepEqual(app.callsTo('resolveDocConflict').map((a) => a.slice(0, 5)), [['p1', ITEM, 'spec', 'Requirements', 'mine']]);
});

// ---- the sync every few minutes ----

const SYNC_MS = 3 * 60e3;
// the page's setInterval / clearInterval (no-ops in the harness) are the test runner's, mocked: t.mock.timers.tick moves them
function realTimers(t) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  return (app) => {
    const page = app.run('globalThis');
    page.setInterval = (fn, ms) => setInterval(fn, ms);
    page.clearInterval = (id) => clearInterval(id);
  };
}

test('#652 the screen syncs again every 3 minutes, not before', async (t) => {
  const app = await documents({ beforeShow: realTimers(t) });
  const syncs = () => app.callsTo('syncDocs').length;
  const shown = syncs();
  t.mock.timers.tick(SYNC_MS - 1);
  await app.settle(10);
  const early = syncs();
  t.mock.timers.tick(1);
  await app.settle(10);
  assert.deepEqual([shown >= 1, early - shown, syncs() - shown], [true, 0, 1]);
});

test('#652 a conflict that arrives with the sync every few minutes, over the open document, shows the conflict screen', async (t) => {
  const conflicts = [];
  let later = [];
  const app = await documents({ conflicts, beforeShow: realTimers(t), sync: async () => ({ arrived: [], published: [], ...(later.length ? { conflicts: later } : {}) }) });
  await openSpec(app);
  const before = shownMarkup(app).includes('data-testid="docs-conflict"');
  // meanwhile Bruno published the same section: the next sync finds the conflict
  conflicts.push(CONFLICT);
  later = [{ ...CONFLICT }];
  const synced = app.callsTo('syncDocs').length;
  t.mock.timers.tick(SYNC_MS);
  await app.settle(20);
  const shown = shownText(app);
  assert.deepEqual(
    [before, app.callsTo('syncDocs').length - synced, shownMarkup(app).includes('data-testid="docs-conflict"'), shown.includes('Mine: the last runs.'), shown.includes('Theirs: every run.')],
    [false, 1, true, true, true],
  );
});

// ---- a copy that does not publish: on another branch, or behind what it published ----

test('#652 a copy on another branch: the list says so, naming the branch and the documents branch', async () => {
  const app = await documents({ sync: async () => ({ arrived: [], published: [], offBranch: { branch: 'feature', base: 'main' } }) });
  const line = app.el('#docs-remote-news');
  const html = String(line.innerHTML || '');
  const said = text(html);
  assert.deepEqual(
    [line.hidden, html.includes('data-testid="docs-copy-off-branch"'), said.includes('feature'), said.includes('main'), html.includes('data-testid="docs-copy-behind"')],
    [false, true, true, true, false],
    html,
  );
});

test('#652 a copy on no branch (detached): the list says so, naming the documents branch', async () => {
  const detached = require('../../../../packages/shared/i18n/en.json')['docs.copy_detached'].replace('{base}', 'main');
  const app = await documents({ sync: async () => ({ arrived: [], published: [], offBranch: { branch: null, base: 'main' } }) });
  const line = app.el('#docs-remote-news');
  const html = String(line.innerHTML || '');
  const off = /<p\b[^>]*data-testid="docs-copy-off-branch"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  assert.deepEqual([line.hidden, off ? text(off[1]).trim() : null], [false, detached], html);
});

test('#652 a copy that could not move to what it published: the list says this copy is behind', async () => {
  const app = await documents({ sync: async () => ({ arrived: [], published: [], stuck: true, error: 'Your local changes would be overwritten by merge.' }) });
  const line = app.el('#docs-remote-news');
  const html = String(line.innerHTML || '');
  assert.deepEqual(
    [line.hidden, html.includes('data-testid="docs-copy-behind"'), text(html).includes("This computer's copy still shows an older version")],
    [false, true, true],
    html,
  );
});

// ---- two sections in conflict: an answer that is not the last one ----

const PROBLEM_CONFLICT = {
  item: ITEM, doc: 'spec', section: 'Problem',
  mine: { text: '## Problem\n\nMine: people cannot keep their runs.\n' },
  theirs: { text: '## Problem\n\nTheirs: people cannot share a run.\n', author: 'Bruno', at: new Date(Date.now() - 2 * 60e3).toISOString() },
};
const CHANGED_AGAIN = 'changed again on the remote before your answer was published'; // en.json docs.conflict_changed_again

async function keepMine(app) {
  const button = buttonOf(app, 'docs-conflict-mine');
  assert.ok(button, 'no Keep mine button');
  const dataset = {};
  for (const [k, v] of Object.entries(button.attrs)) {
    if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  }
  await app.click(button.attrs.id ? `#${button.attrs.id}` : '#t-conflict-mine', { dataset, attrs: button.attrs, within: ['#docs-conflict', '#docs-editor', '#docs-editor-area'] });
  await app.settle(20);
}
const shownSection = (app) => /data-testid="docs-conflict" data-section="([^"]*)"/.exec(shownMarkup(app))?.[1] ?? null;

test('#652 two sections in conflict: the first answered, the other section shows, with no alert', async () => {
  const conflicts = [{ ...PROBLEM_CONFLICT }, { ...CONFLICT }];
  // the answer is kept, the other section still waits: the remote's copy answers `conflict` and lists only the other one
  const resolve = async (_p, _item, _doc, section) => {
    conflicts.splice(conflicts.findIndex((c) => c.section === section), 1);
    return { commit: null, publish: { status: 'conflict', reason: 'Another section waits for an answer.' } };
  };
  const app = await documents({ conflicts, resolve });
  await openSpec(app);
  const first = shownSection(app);
  await keepMine(app);
  const shown = shownText(app);
  assert.deepEqual(
    [first, shownSection(app), shown.includes('Theirs: every run.'), shown.includes(CHANGED_AGAIN)],
    ['Problem', 'Requirements', true, false],
  );
});

test('#652 two sections in conflict: the answered section comes back (changed again on the remote), the alert says so', async () => {
  const conflicts = [{ ...PROBLEM_CONFLICT }, { ...CONFLICT }];
  // the remote changed Problem again before the answer was published: both sections still listed
  const resolve = async () => ({ commit: null, publish: { status: 'conflict', reason: 'Problem changed again.' } });
  const app = await documents({ conflicts, resolve });
  await openSpec(app);
  await keepMine(app);
  const shown = shownText(app);
  assert.deepEqual([shownSection(app), shown.includes(`Problem ${CHANGED_AGAIN}`)], ['Problem', true]);
});

// ---- #799 publishing off on a separate documents repository: the changes on this computer only ----
// docs:location's `ahead` (the documents commits origin/<base> lacks) → one warn line in #docs-remote-news,
// data-testid="docs-not-pushed", with the way to Project Settings › Documents (docs-not-pushed-settings); an act
// answering publish.status 'off' counts one more; nothing at 0, with push on, or without `ahead`.
const OFF = { ...LOCATION, push: false, pushSource: 'person' };
const notPushedLine = (app) => {
  const line = app.el('#docs-remote-news');
  const html = String(line.innerHTML || '');
  const m = /<p\b[^>]*data-testid="docs-not-pushed"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  return { hidden: line.hidden, said: m ? text(m[1]).trim() : null, link: html.includes('data-testid="docs-not-pushed-settings"') };
};

test('#799 two commits on this computer only: the line says so, with the way to Project Settings', async () => {
  const app = await documents({ location: { ...OFF, ahead: 2 } });
  const line = notPushedLine(app);
  assert.deepEqual(
    [line.hidden, line.said?.startsWith('2 changes saved on this computer only. Turn on Commit and push automatically in Project Settings'), line.link],
    [false, true, true],
    JSON.stringify(line),
  );
});

test('#799 an act with publishing off counts one more, without asking the engine again', async () => {
  const app = await documents({ location: { ...OFF, ahead: 1 } });
  assert.equal(notPushedLine(app).said?.startsWith('1 change saved on this computer only'), true);
  const asked = app.callsTo('docsLocation').length;
  await app.run("DocsActions.published({ status: 'off' })");
  await app.settle(5);
  assert.deepEqual([notPushedLine(app).said?.startsWith('2 changes saved'), app.callsTo('docsLocation').length], [true, asked]);
});

test('#799 no line at 0, with publishing on, or without `ahead` (local only, no remote)', async () => {
  const zero = notPushedLine(await documents({ location: { ...OFF, ahead: 0 } }));
  const on = notPushedLine(await documents({ location: { ...LOCATION, ahead: 3 } }));
  const local = notPushedLine(await documents({ location: { mode: 'local', repo: 'C:/ws/documents/p1', folder: 'docs/work', separate: true, push: false, source: 'settings' } }));
  assert.deepEqual([zero.said, zero.hidden, on.said, local.said, local.hidden], [null, true, null, null, true]);
});
