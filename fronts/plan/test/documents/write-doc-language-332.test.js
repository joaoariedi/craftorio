// #332 (editor redesign C6): the other language follows unseen. workflows/write-doc.yaml keeps the translation
// in step after each change, in the same run: every writer turn at the edit gate (a request, a note's Apply,
// the recorded decisions) answers both languages, and the writer is told to bring the other language along in
// that same answer (or a step of the run does it right after the change, before the sign-off).
// Acceptance tests written before the change; the workflow loaded with the engine's loader and inspected.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadWorkflow } = require('@craftorio/engine/engine/workflow');
const { root } = require('@craftorio/engine/test/engine-helpers');

const load = () => loadWorkflow(path.join(root, 'workflows', 'write-doc.yaml'));
const stepOf = (wf, id) => wf.steps.find((s) => s.id === id);

// the instructions a writer turn reads at a step: its string fields (not the decisions-only prompt, not the
// choices' labels) and the descriptions of its output_schema
function instructions(step) {
  const out = [];
  for (const [k, v] of Object.entries(step || {})) {
    if (typeof v === 'string' && !['id', 'type', 'agent', 'decisions_prompt'].includes(k)) out.push(v);
  }
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.description === 'string') out.push(node.description);
    for (const v of Object.values(node)) walk(v);
  };
  walk(step?.output_schema);
  return out.join('\n');
}
// one sentence that names the other language (the translation) and keeping it in step with each change
const KEEPS_IN_STEP = (s) => /\b(translation|other language|both languages|pt-BR|Portugu[eê]s)\b/i.test(s)
  && /\b(in step|in sync|same (answer|turn|request|commit|run)|every (change|request|answer|turn)|each (change|request|answer|turn)|follows?|update[sd]?|keep)\b/i.test(s);
const sentences = (txt) => String(txt).split(/(?<=[.!?:])\s+|\n{2,}/);

// #580: translation_text stays in the schema but is optional, a project may keep no translation
test('#332 every writer turn at the edit gate answers the source, and the translation when the project keeps one', () => {
  const edit = stepOf(load(), 'edit');
  assert.equal(edit?.type, 'human_edit');
  assert.ok((edit.output_schema?.required || []).includes('source_text'));
  assert.ok(edit.output_schema?.properties?.translation_text, 'translation_text left the edit gate\'s schema');
});

test('#332 after each change the run keeps the other language in step: the edit gate tells the writer, or a step does it before the sign-off', () => {
  const wf = load();
  const edit = stepOf(wf, 'edit');
  const atTheGate = sentences(instructions(edit)).filter(KEEPS_IN_STEP);
  // or: a step the edit gate's changes lead to (any transition but the stop) that brings the translation along
  const next = (edit.transitions || []).map((t) => t.goto).filter((id) => id && id !== 'end' && id !== 'edit');
  const after = next.map((id) => stepOf(wf, id)).filter((s) => s && s.agent && !['file_issues', 'merge_blocked'].includes(s.id))
    .flatMap((s) => sentences(instructions(s)).filter(KEEPS_IN_STEP));
  assert.notDeepEqual([...atTheGate, ...after], [], 'nothing in write-doc.yaml keeps the other language in step after a change at the edit gate');
});

// a request at the edit gate asks for the replaced lines only (docs.js: "source_text with the lines that replace these
// lines, translation_text with the same lines in Português (Brasil)"): the schema must not ask for the whole document
test('#332 the edit gate\'s translation_text does not ask for the whole document, only the lines source_text changes', () => {
  const edit = stepOf(load(), 'edit');
  const props = edit.output_schema?.properties || {};
  const said = ['source_text', 'translation_text'].map((k) => `${k}: ${props[k]?.description || ''}`);
  assert.deepEqual(said.filter((s) => /\b(whole|entire|full|complete)\b/i.test(s)), [], 'the edit gate asks for the whole document');
});
