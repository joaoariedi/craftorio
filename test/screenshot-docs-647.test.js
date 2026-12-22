// #647 Write doc phase 1 (docs/work/write-doc/plan.md, Proof): the screenshot seed of the Documents
// screen, `npm run screenshot -- --view docs --mode <list|editor|changes|review|sign-off>`.
// Plain Node only: no Electron window is opened here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { tempDir } = require('@craftorio/engine/test/repo-workflow-fixtures-485');

const load = () => require(path.join(__dirname, '..', 'scripts', 'screenshot', 'views', 'docs.js'));

test('#647 the docs screenshot view exports a seed function', () => {
  assert.equal(typeof load().seed, 'function');
});

// #661: the list of modes is not pinned (every new frame of the Documents screen added one); what must hold is that each
// mode the view lists has a seed behind it: the view's code does something for it, and the list has no duplicate.
test('#647 every mode of the docs screenshot view has a seed', () => {
  const view = load();
  assert.equal(Array.isArray(view.modes) && view.modes.length > 0, true);
  assert.equal(new Set(view.modes).size, view.modes.length, 'no mode twice');
  assert.equal(view.modes[0], 'list', 'the first mode is the screen as it opens');
  const code = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'screenshot', 'views', 'docs.js'), 'utf8')
    .split('\n').filter((line) => !/^\s*modes:/.test(line)).join('\n');
  const handled = (mode) => ["'", '"', '`'].some((q) => code.includes(`${q}${mode}${q}`)) || code.includes(`${mode.split('-')[0]}-\${`)
    || code.includes(`; ${mode}: `); // the default frame is described in the header comment, not branched on
  const without = view.modes.filter((mode) => !handled(mode));
  assert.deepEqual(without, [], 'modes the view lists but never handles');
});

function captureOpen(mode, { editorError = '' } = {}) {
  const clicks = [];
  const opened = [];
  const runs = [];
  const sandbox = {
    document: { querySelector: () => ({ textContent: editorError }) },
    window: { DocsActions: {
      openDoc: (item, doc) => opened.push([item, doc]),
      follow: (runId, events) => runs.push({ runId, events }),
    } },
  };
  const ready = load().open({
    args: { mode },
    click: async (selector) => { clicks.push(selector); },
    pause: async () => {},
    js: (source) => vm.runInNewContext(`(async () => { ${source} })()`, sandbox),
  });
  return { clicks, opened, runs, ready };
}

test('#829 the questions capture can select the section in English or Portuguese', async () => {
  const { clicks, opened, ready } = captureOpen('decisions');
  await ready;
  assert.deepEqual(opened, [['offline-mode', 'intent']]);
  assert.match(clicks[1], /data-docs-section="open-questions"/);
  assert.match(clicks[1], /data-docs-section="perguntas-em-aberto"/);
});

test('#829 the reviewing capture follows automatic review before any writer request', async () => {
  const { clicks, runs, ready } = captureOpen('moment-reviewing');
  await ready;
  assert.equal(clicks.length, 1);
  const [event] = runs[0].events;
  assert.deepEqual([event.type, event.step_id], ['step.started', 'automatic_review']);
});

test('#829 the ready document capture has a recorded run and the new owner gate', async (t) => {
  const appDir = path.resolve(__dirname, '..');
  const root = tempDir(t, 'screenshot-docs-829-');
  const ws = { projects: path.join(root, 'projects'), runs: path.join(root, 'runs') };
  let repo;
  load().seed({
    appDir, args: { mode: 'review' }, project: { id: 'demo' }, ws,
    projects: { updateProject: (_projects, _id, { folder }) => { repo = folder; } },
  });
  const { runs, ready } = captureOpen('review');
  await ready;
  const [{ runId, events }] = runs;
  const record = JSON.parse(fs.readFileSync(path.join(ws.runs, runId, 'events.jsonl'), 'utf8'));
  assert.equal(record.run_id, runId);
  assert.equal(record.mock, true);
  assert.equal(record.inputs.document, 'spec');
  assert.equal(events.at(-1).step_id, 'edit');
  assert.deepEqual(Array.from(events.at(-1).choices, (choice) => choice.id), ['accept', 'stop']);

  const docs = require('@craftorio/engine/fronts/plan/domains/docs');
  const { source, translation } = docs.readDoc(repo, { item: 'write-doc', doc: 'spec' });
  assert.match(source.markdown, /beside the writing tools/);
  assert.match(translation.markdown, /ao lado das ferramentas/);
  await assert.rejects(captureOpen('review', { editorError: 'Unresolved run' }).ready, /Unresolved run/);
});
