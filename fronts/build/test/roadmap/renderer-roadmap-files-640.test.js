// #640 the Roadmap shows what the check after a merge found: on an item's row the files that moved and the ones to
// review; in a section of the roadmap the order built again (who waits for whom, what changed, where the order set by
// hand clashes); and what may use a free lane, or why it stays empty. Acceptance test, written before the code.
// fronts/build/views/backlog/backlog-roadmap.js is evaluated whole in a vm sandbox (test/roadmap-status-helpers.js
// loadRoadmap: a new file of the view must be loaded there too), as renderer-roadmap-wait-reason-381.test.js.
//
// Contract (the seam these tests assume):
// - item.fileMap = { files, changes: [{ kind, from, to }], review }: `roadmap-item-files-changed` (old and new paths)
//   and `roadmap-item-files-review` ("Files to review" and the paths) on the item's row, each only with something to say.
// - roadmap.fileOrder = { waits, changes, clashes }: `roadmap-order` with a `roadmap-order-wait`, `-change`, `-clash` each.
// - roadmap.freeLane = null | { offers, why }: `roadmap-free-lane` with a `roadmap-free-lane-offer` each, else `-why`.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../roadmap-status-helpers');

const planned = (fileMap) => H.item('b', 'planned', 412, 'Hide the button', { runId: null, runs: [], error: null, ...(fileMap ? { fileMap } : {}) });
function render(item, roadmap = {}) {
  const { R } = H.loadRoadmap({ runTitle: (r) => r?.runId || 'workflow' });
  return String(R.html(H.roadmapOf([{ id: 'st1', name: '', note: '', items: [item] }], roadmap), () => {}, { showAll: true, since: 'total' }));
}
const byTestId = (html, id) => H.findAll(html, (e) => e.attrs['data-testid'] === id);
// every text of the element, a path inside <code> too (visibleText drops it)
const texts = (html, id) => byTestId(html, id).map((e) => H.decode(e.inner.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim());
const row = (fileMap) => H.itemEl(render(planned(fileMap)), 'b').outer;
const hasAll = (text, ...parts) => parts.filter((p) => !String(text).includes(p)); // the parts missing: [] when all are there
const order = (extra) => ({ fileOrder: { waits: [], changes: [], clashes: [], ...extra } });

test('#640 an item\'s row shows each file that moved, the old path and the new ones; none without changes', () => {
  const html = row({
    files: ['src/new.js', 'src/ai/', 'src/build/'],
    changes: [{ kind: 'moved', from: 'src/old.js', to: ['src/new.js'] }, { kind: 'split', from: 'src/home/', to: ['src/ai/', 'src/build/'] }],
    review: [],
  });
  const same = row({ files: ['src/a.js'], changes: [], review: [] });
  assert.deepEqual([
    hasAll(texts(html, 'roadmap-item-files-changed').join(' '), 'src/old.js', 'src/new.js', 'src/home/', 'src/ai/', 'src/build/'),
    byTestId(same, 'roadmap-item-files-changed').length,
  ], [[], 0]);
});

test('#640 an item\'s row says "Files to review" with the paths; nothing when there is none to review', () => {
  const html = row({ files: [], changes: [{ kind: 'gone', from: 'src/lost.js', to: [] }], review: ['src/lost.js'] });
  const sure = row({ files: ['src/new.js'], changes: [{ kind: 'moved', from: 'src/old.js', to: ['src/new.js'] }], review: [] });
  assert.deepEqual([
    hasAll(texts(html, 'roadmap-item-files-review')[0], 'Files to review', 'src/lost.js'),
    byTestId(sure, 'roadmap-item-files-review').length,
  ], [[], 0]);
});

test('#640 the order section lists who waits for whom and why', () => {
  const html = render(planned(), order({ waits: [
    { number: 412, waitsFor: 413, files: ['src/x.js'], reason: 'waits for #413: same file x.js' },
    { number: 415, waitsFor: 414, files: [], reason: 'waits for #414' },
  ] }));
  const [section] = byTestId(html, 'roadmap-order');
  const lines = texts(section?.inner || '', 'roadmap-order-wait');
  assert.deepEqual([lines.length, hasAll(lines[0], '#412', '#413', 'same file x.js'), hasAll(lines[1], '#415', '#414')], [2, [], []]);
});

test('#640 the order section says what changed: "Now waits", "No longer waits"', () => {
  const html = render(planned(), order({ changes: [
    { number: 412, waitsFor: 413, change: 'added', reason: 'waits for #413: same file x.js' },
    { number: 415, waitsFor: 414, change: 'removed', reason: 'waits for #414: same file y.js' },
  ] }));
  const [section] = byTestId(html, 'roadmap-order');
  const lines = texts(section?.inner || '', 'roadmap-order-change');
  assert.deepEqual([lines.length, hasAll(lines[0], 'Now waits', '#412', '#413'), hasAll(lines[1], 'No longer waits', '#415', '#414')], [2, [], []]);
});

test('#640 the order section shows where the order set by hand clashes with a dependency', () => {
  const html = render(planned(), order({ clashes: [{ number: 412, waitsFor: 413, reason: 'depends on #413, listed after it' }] }));
  const [section] = byTestId(html, 'roadmap-order');
  const lines = texts(section?.inner || '', 'roadmap-order-clash');
  assert.deepEqual([lines.length, hasAll(lines[0], '#412', '#413', 'listed after it')], [1, []]);
});

test('#640 no order section without a wait, a change or a clash', () => {
  const some = order({ waits: [{ number: 412, waitsFor: 413, files: [], reason: 'waits for #413' }] });
  assert.deepEqual([some, order(), {}].map((r) => byTestId(render(planned(), r), 'roadmap-order').length), [1, 0, 0]);
});

test('#640 a free lane offers each small issue by number and title, without a reason to stay empty', () => {
  const html = render(planned(), { freeLane: { offers: [{ number: 501, title: 'Tidy the labels', files: ['src/l.js'] }, { number: 502, title: 'Drop a flag', files: ['src/f.js'] }], why: '' } });
  const [lane] = byTestId(html, 'roadmap-free-lane');
  const offers = texts(lane?.inner || '', 'roadmap-free-lane-offer');
  assert.deepEqual([offers.length, hasAll(offers[0], '#501', 'Tidy the labels'), hasAll(offers[1], '#502', 'Drop a flag'), byTestId(html, 'roadmap-free-lane-why').length], [2, [], [], 0]);
});

test('#640 a free lane with no offer says why it stays empty; no lane section when none is free', () => {
  const why = 'Every small issue touches a file #413 is changing.';
  const empty = render(planned(), { freeLane: { offers: [], why } });
  const none = render(planned(), { freeLane: null });
  assert.deepEqual([
    hasAll(texts(empty, 'roadmap-free-lane-why')[0], why), byTestId(empty, 'roadmap-free-lane-offer').length, byTestId(none, 'roadmap-free-lane').length,
  ], [[], 0, 0]);
});

test('#640 paths, reasons and titles are shown as text, never as markup', () => {
  const bad = (n) => `<img src=x${n}>`;
  const html = render(planned({ files: [bad(1)], changes: [{ kind: 'moved', from: bad(2), to: [bad(1)] }], review: [bad(3)] }), {
    ...order({
      waits: [{ number: 1, waitsFor: 2, files: [bad(4)], reason: bad(4) }],
      changes: [{ number: 1, waitsFor: 2, change: 'added', reason: bad(5) }],
      clashes: [{ number: 1, waitsFor: 2, reason: bad(6) }],
    }),
    freeLane: { offers: [{ number: 501, title: bad(7), files: [] }], why: '' },
  });
  const empty = render(planned(), { freeLane: { offers: [], why: bad(8) } });
  const shown = (id, n, page = html) => texts(page, id).join(' ').includes(bad(n));
  assert.deepEqual([
    shown('roadmap-item-files-changed', 1), shown('roadmap-item-files-changed', 2), shown('roadmap-item-files-review', 3),
    shown('roadmap-order-wait', 4), shown('roadmap-order-clash', 6), shown('roadmap-free-lane-offer', 7), shown('roadmap-free-lane-why', 8, empty),
    /<img src=x/.test(html + empty),
  ], [true, true, true, true, true, true, true, false]);
});

test('#618 the order section shows the folder of each file wait beside its reason, the full paths on hover; a dependency has none', () => {
  const files = ['packages/shared/i18n/en.json', 'packages/shared/i18n/pt-BR.json', 'README.md', 'src/home/', '*.json'];
  const html = render(planned(), order({ waits: [
    { number: 412, waitsFor: 413, files, reason: 'waits for #413: same files en.json, pt-BR.json, README.md, home, *.json' },
    { number: 415, waitsFor: 414, files: [], reason: 'waits for #414' },
  ] }));
  const [shared, dependency] = byTestId(html, 'roadmap-order-wait');
  assert.deepEqual([texts(shared.inner, 'roadmap-order-folder'), H.decode(shared.attrs.title), shared.inner.includes('same files en.json'), byTestId(dependency.outer, 'roadmap-order-folder').length], [
    ['packages/shared/i18n/', './', 'src/home/'], files.join('\n'), true, 0,
  ]);
});

test('#618 a folder in the order is shown as text, never as markup', () => {
  const html = render(planned(), order({ waits: [{ number: 1, waitsFor: 2, files: ['<img src=x>/a.js'], reason: 'same' }] }));
  assert.deepEqual([texts(html, 'roadmap-order-folder'), html.includes('<img src=x>')], [['<img src=x>/'], false]);
});
