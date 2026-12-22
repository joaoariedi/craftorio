// #795 a write-doc run on a project whose `.craftorio/project.yaml` says `language: pt-BR` tells the writer and the
// reviewer ONE language for the document, Português (Brasil): never "documents in English" in the [Language] line
// (packages/shared/language.js languageLine), never "documents (their source file) in English" read from a separate
// documents repository's README (packages/engine/engine/run/sessions.js repositoryLanguageCode), never "written in
// English (string values included)" for the JSON that carries the document (Language.outputInstruction). Whole
// simulated runs of workflows/write-doc.yaml (mock provider, no worktree, no model), for interface en / pt-BR x
// documents in the project / in a separate documents repository: the prompts of the scope, draft and review steps
// and of one edit request (requestEdit at the edit gate), read from the run's session.message_sent events.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';
const { root, until } = require('../engine-helpers');

const FILE = path.join(root, 'workflows', 'write-doc.yaml');
const MANIFEST = 'version: 1\nlanguage: pt-BR\nworkflows:\n  - name: feature\n    category: feature\n';
const STEPS = ['scope', 'draft', 'automatic_review', 'automatic_apply', 'edit'];
const ENGLISH_DOCS = ['documents in English', 'documents (their source file) in English', 'string values included'];
// the document named in Português (Brasil): the [Language] line's documents, or the draft's / review's own words
const PORTUGUESE_DOC = /\bdocuments?\b[^.;\n]*\bin Português \(Brasil\)|\bwritten in Português \(Brasil\)/;

// a pt-BR project (its manifest and a README in Portuguese) and, with `docsRepo`, a separate documents repository
// with no manifest and an English README
function folders(t, docsRepo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'write-doc-795-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const project = path.join(dir, 'project');
  fs.mkdirSync(path.join(project, '.craftorio'), { recursive: true });
  fs.writeFileSync(path.join(project, '.craftorio', 'project.yaml'), MANIFEST);
  fs.writeFileSync(path.join(project, 'README.md'), '# Agenda\n\nUm aplicativo para marcar consultas com o seu médico, com lembretes e histórico.\n');
  const docs = docsRepo ? path.join(dir, 'docs') : '';
  if (docs) {
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(path.join(docs, 'README.md'), '# Documents\n\nThe product documents of the team: intents, specs and plans for every work item.\n');
  }
  return { project, docs, runsDir: path.join(dir, 'runs') };
}

// the prompt of each step (STEPS) of a simulated write-doc run, the edit one from a request at the edit gate
async function promptsOf(t, { ui, docsRepo }) {
  const { project, docs, runsDir } = folders(t, docsRepo);
  const run = new WorkflowRun({
    file: FILE,
    inputs: { project_path: project, docs_repo: docs, item: '2026-12-13-lembretes', document: 'intent', prompt: 'Lembretes de consulta' },
    mock: true,
    runsDir,
    language: () => ({ interface: ui }),
  });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  let done = false;
  const started = run.start().finally(() => { done = true; });
  t.after(async () => { if (!done) { run.stop(); await started.catch(() => {}); } });
  await until(() => done || events.some((e) => e.type === 'approval.requested' && e.step_id === 'edit'), 30000);
  const gate = events.find((e) => e.type === 'approval.requested' && e.step_id === 'edit');
  assert.ok(gate, `no edit gate: ${events.filter((e) => e.type === 'step.transition').map((e) => `${e.from}>${e.to}`).join(', ')}`);
  await run.requestEdit(gate.approval_id, 'Encurte o problema para uma frase.');
  const sent = (id) => events.filter((e) => e.type === 'session.message_sent' && e.step_id === id).map((e) => e.prompt).join('\n\n');
  return Object.fromEntries(STEPS.map((id) => [id, sent(id)]));
}

for (const ui of ['en', 'pt-BR']) {
  for (const docsRepo of [false, true]) {
    const where = docsRepo ? 'in a separate documents repository' : 'in the project';
    test(`#795 interface ${ui}, documents ${where}: no write-doc prompt tells the document English`, { timeout: 90000 }, async (t) => {
      const prompts = await promptsOf(t, { ui, docsRepo });
      for (const id of STEPS) {
        assert.ok(prompts[id], `no prompt sent for ${id}`);
        const english = ENGLISH_DOCS.filter((s) => prompts[id].includes(s));
        assert.deepEqual(english, [], `${id}: ${prompts[id].split('\n').filter((l) => ENGLISH_DOCS.some((s) => l.includes(s))).join('\n')}`);
      }
    });

    test(`#795 interface ${ui}, documents ${where}: every write-doc prompt names Português (Brasil) for the document`, { timeout: 90000 }, async (t) => {
      const prompts = await promptsOf(t, { ui, docsRepo });
      const missing = STEPS.filter((id) => !PORTUGUESE_DOC.test(prompts[id] || ''));
      assert.deepEqual(missing, [], missing.map((id) => `${id}: ${(prompts[id] || '').split('\n').find((l) => l.startsWith('[Language]')) || ''}`).join('\n'));
      assert.match(prompts.automatic_review, /written in Português \(Brasil\)/, 'the reviewer is told the document\'s language');
    });
  }
}

// #804 a document run is told by its workflow, never by an output field: a workflow that works on the project and
// answers a `source_text` (a code snippet, say) keeps the agents' language for its whole JSON
const SNIPPET_WORKFLOW = [
  'apiVersion: craftorio/v1',
  'kind: Workflow',
  'metadata: { name: fixture-snippet-804 }',
  'inputs:',
  '  repo_path: { type: string, required: true }',
  '  docs_repo: { type: string }',
  'agents:',
  '  dev: { provider: claude, model: m, session: ephemeral }',
  'steps:',
  '  - id: snippet',
  '    agent: dev',
  '    prompt: "Quote the function."',
  '    output_schema: { type: object, required: [source_text], properties: { source_text: { type: string } } }',
].join('\n');

test('#804 a workflow that writes no document is not taken for a document run by its source_text output', { timeout: 60000 }, async (t) => {
  const { project, docs, runsDir } = folders(t, true);
  const file = path.join(path.dirname(project), 'snippet.yaml');
  fs.writeFileSync(file, SNIPPET_WORKFLOW);
  const run = new WorkflowRun({ file, inputs: { repo_path: project, docs_repo: docs }, mock: true, runsDir, language: () => ({ interface: 'en' }) });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  await run.start();
  const prompt = events.find((e) => e.type === 'session.message_sent' && e.step_id === 'snippet')?.prompt || '';
  assert.match(prompt, /Your final message must end with that JSON object/);
  assert.doesNotMatch(prompt, /write the document's source text/);
});

// #806 the decision labels in each file's language, and a decision as three paragraphs: the writer's system prompt and
// the draft step's prompt (interview branch) of workflows/write-doc.yaml, rendered as the engine renders them
const yaml = require('js-yaml');
const { render } = require('../../engine/run/templates');

function drafted(t, { manifest, translation }) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'write-doc-806-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true, maxRetries: 5 }));
  fs.mkdirSync(path.join(project, '.craftorio'), { recursive: true });
  fs.writeFileSync(path.join(project, '.craftorio', 'project.yaml'), manifest);
  const wf = yaml.load(fs.readFileSync(FILE, 'utf8'));
  const scope = {
    inputs: { project_path: project, item: '2026-12-13-carrinho', document: 'intent', docs_translation: translation || '' },
    worktree_dir: project,
    steps: { compete: { output: { succeeded: [] } }, scope: { output: { summary: 'Carrinho salvo' } }, evidence: {}, interview_answers: { output: { feedback: 'D1 pulada.' } } },
  };
  return { system: render(wf.agents.writer.system_prompt, scope), draft: render(wf.steps.find((s) => s.id === 'draft').prompt, scope) };
}

test('#806 a pt-BR project: the writer is told **Recomendado:**, "- Alternativas:" and the blank lines, never the English labels', (t) => {
  const { system, draft } = drafted(t, { manifest: MANIFEST });
  for (const [name, text] of [['system prompt', system], ['draft prompt', draft]]) {
    assert.match(text, /\*\*Recomendado:\*\*/, name);
    assert.match(text, /- Alternativas:/, name);
    assert.match(text, /blank line/, name);
  }
  assert.doesNotMatch(draft, /`- Alternatives: <option>|`\*\*Recommended:\*\* <your/, draft);
});

test('#806 an English project with a pt-BR translation: English labels for source_text, Portuguese ones for translation_text', (t) => {
  const { system, draft } = drafted(t, { manifest: 'version: 1\nlanguage: en\n', translation: 'pt-BR' });
  assert.match(system, /\*\*Recommended:\*\* line \(in the translation the decision labels in Português \(Brasil\): \*\*Recomendado:\*\*, - Alternativas:/, system);
  assert.match(draft, /`- Alternatives: <option>; <option>` \(the other options, separated by `; `\) in `source_text`/, draft);
  assert.match(draft, /in `translation_text` the same decisions with `\*\*Recomendado:\*\*` and `- Alternativas: <opção>; <opção>`/, draft);
  assert.match(draft, /blank line/, draft);
});

test('#806 an English project with no translation keeps **Recommended:** and "- Alternatives:" only', (t) => {
  const { system, draft } = drafted(t, { manifest: 'version: 1\nlanguage: en\n' });
  assert.doesNotMatch(`${system}\n${draft}`, /Recomendado|Alternativas/);
  assert.match(draft, /`\*\*Recommended:\*\* <your recommended option>`, then one line `- Alternatives: <option>; <option>`/, draft);
});
