// #420: a run on a repository whose `.craftorio/project.yaml` says `language: en` writes into the repository in
// English (PR body, issue, commits) while the person's interface is pt-BR: each agent turn's [Language] line
// (packages/engine/engine/run/sessions.js, Language.languageLine) names English for commit messages and PR/MR
// descriptions and Português (Brasil) for chat replies. The run's project folder is its input repo_path (a
// worktree's folder when it has one). Acceptance tests, written before the code. A tiny inline workflow with
// the mock provider, like language-engine-327.test.js.
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.05';
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');

const WORKFLOW = [
  'apiVersion: craftorio/v1',
  'kind: Workflow',
  'metadata: { name: fixture-language-420 }',
  'inputs:',
  '  repo_path: { type: string, required: true }',
  'providers:',
  '  claude: { type: claude-code, command: claude, args: ["-p"] }',
  'agents:',
  '  cld: { provider: claude, model: m, session: ephemeral }',
  'steps:',
  '  - { id: a, agent: cld, prompt: "open the pull request" }',
].join('\n');

const MANIFEST = 'version: 1\nworkflows:\n  - name: feature\n    category: feature\n';

// the [Language] line of the run's one prompt, on a repository whose manifest has `extra` appended
async function languageLineOf(t, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'language-run-420-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, '.craftorio'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.craftorio', 'project.yaml'), MANIFEST + extra);
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, WORKFLOW);
  const r = new WorkflowRun({ file, inputs: { repo_path: repo }, mock: true, runsDir: path.join(dir, 'runs'), language: () => ({ interface: 'pt-BR' }) });
  const events = [];
  r.on('event', (ev) => events.push(ev));
  await r.start();
  const finished = events.find((e) => e.type === 'workflow.finished');
  assert.equal(finished.status, 'success', finished.error);
  const prompt = events.find((e) => e.type === 'session.message_sent' && e.step_id === 'a')?.prompt || '';
  return prompt.split('\n').find((l) => l.startsWith('[Language]')) || '';
}

test('#420 a pt-BR interface on a repository with language: en asks for commit messages in English', { timeout: 60000 }, async (t) => {
  const line = await languageLineOf(t, 'language: en\n');
  assert.equal(/commit messages[^;.]*English/.test(line), true, line);
});

test('#420 a pt-BR interface on a repository with language: en asks for PR/MR descriptions and issues in English', { timeout: 60000 }, async (t) => {
  const line = await languageLineOf(t, 'language: en\n');
  assert.equal(/PR\/MR descriptions[^;.]*English/.test(line), true, line);
  assert.equal(/issues[^;.]*English/.test(line), true, line);
});

test('#420 a pt-BR interface on a repository with language: en keeps chat replies in Português (Brasil)', { timeout: 60000 }, async (t) => {
  const line = await languageLineOf(t, 'language: en\n');
  assert.equal(/chat replies[^;]*Português \(Brasil\)/.test(line), true, line);
});

test('#420 a repository without language keeps writing its PR/MR descriptions in the person\'s language', { timeout: 60000 }, async (t) => {
  const line = await languageLineOf(t, '');
  assert.equal(/PR\/MR descriptions[^;.]*Português \(Brasil\)/.test(line), true, line);
});

// #795: write-doc's worktree is a separate documents repository (inputs.docs_repo); the language is the product's
test('#795 a separate documents repository (no manifest, English README) takes the language of inputs.project_path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'language-run-795-'));
  try {
    const project = path.join(dir, 'project');
    const docs = path.join(dir, 'docs');
    fs.mkdirSync(path.join(project, '.craftorio'), { recursive: true });
    fs.writeFileSync(path.join(project, '.craftorio', 'project.yaml'), `${MANIFEST}language: pt-BR\n`);
    fs.mkdirSync(docs);
    fs.writeFileSync(path.join(docs, 'README.md'), '# Documents\n\nThe product documents of the team: intents, specs and plans for every work item.\n');
    const file = path.join(__dirname, '..', '..', '..', '..', 'workflows', 'write-doc.yaml');
    const r = new WorkflowRun({ file, inputs: { project_path: project, docs_repo: docs, item: '2026-12-13-x' }, mock: true, runsDir: path.join(dir, 'runs') });
    r.ctx.worktree_dir = docs;
    assert.equal(r.repositoryLanguageCode(), 'pt-BR');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
