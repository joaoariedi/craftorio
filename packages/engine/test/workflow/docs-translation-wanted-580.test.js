// #580: a person who reads documents in Português (Brasil) (Settings › Language › Documents) still gets the pt-BR
// translation in a project that declares none: the Documents screen passes it as write-doc's `docs_translation` input,
// read by work-item.js docsTranslation (`wanted`) and the `doc_translation` filter of the writer's prompts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
require('../../domains/run').useRunComposition();
const { loadWorkflow, render } = require('../../engine/workflow');
const { docsTranslation } = require('../../engine/work-item');

const ROOT = path.join(__dirname, '..', '..', '..', '..');

function project(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-wanted-580-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries({ 'README.md': '# Notes\n', ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

function draftPrompt(dir, inputs = {}) {
  const wf = loadWorkflow(path.join(ROOT, 'workflows', 'write-doc.yaml'));
  const defaults = Object.fromEntries(Object.entries(wf.inputs || {}).filter(([, d]) => d?.default !== undefined).map(([k, d]) => [k, d.default]));
  const ctx = {
    inputs: { ...defaults, project_path: dir, item: '2026-12-11-search', document: 'intent', ...inputs },
    steps: { scope: { visits: 1, output: { summary: 'A search box.', screenshots: [] } }, review: { visits: 1 } },
    vars: {}, feedback: [], output: {}, run_id: 'r580', run_dir: dir, worktree_dir: dir,
  };
  return render(String(wf.steps.find((s) => s.id === 'draft').prompt), ctx);
}

test('#580 docsTranslation keeps pt-BR when the person reads documents in it', (t) => {
  const dir = project(t);
  assert.equal(docsTranslation({ project: dir, item: '2026-12-11-search' }), null);
  assert.equal(docsTranslation({ project: dir, item: '2026-12-11-search', wanted: 'pt-BR' }), 'pt-BR');
  assert.equal(docsTranslation({ project: dir, item: '2026-12-11-search', wanted: 'en' }), null);
});

test('#580 a project written in pt-BR keeps no translation, whatever the person reads in', (t) => {
  const dir = project(t, { '.craftorio/project.yaml': 'version: 1\nlanguage: pt-BR\n' });
  assert.equal(docsTranslation({ project: dir, item: '2026-12-11-search', wanted: 'pt-BR' }), null);
});

test('#580 write-doc asks for translation_text when the run is given docs_translation pt-BR', (t) => {
  const dir = project(t);
  assert.doesNotMatch(draftPrompt(dir), /translation_text/);
  assert.match(draftPrompt(dir, { docs_translation: 'pt-BR' }), /translation_text/);
});
