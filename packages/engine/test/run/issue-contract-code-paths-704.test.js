// #704: the issue contract check looked for code paths in the documents repository. An issue that names
// `packages/engine/fronts/plan/channels/docs.js` on a line about the documents repository stopped the run at a
// gate saying it was "not in the documents repository" and suggested "try again: add it to its repository",
// which could never succeed. Each path is now looked for where it lives (code in the code checkout, documents in
// the documents repository), a code path that exists is never missing, and only a missing document suggests
// trying again. Seam: issue-preconditions.js's methods on a plain run state, the gate's request recorded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { methods } = require('../../engine/run/issue-preconditions');
const { missingNamed } = require('../../engine/issue-contract');

// a product checkout with code under packages/ and a separate documents repository with its items under intents/
function repos(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-704-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'craftorio');
  const docsRepo = path.join(root, 'craftorio-docs');
  fs.mkdirSync(path.join(repo, 'packages', 'engine', 'fronts', 'plan', 'channels'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'packages', 'engine', 'fronts', 'plan', 'channels', 'docs.js'), 'module.exports = {};\n');
  fs.mkdirSync(path.join(docsRepo, 'intents', '652'), { recursive: true });
  fs.writeFileSync(path.join(docsRepo, 'intents', '652', 'design.md'), '# design\n');
  return { repo, docsRepo };
}

// the run state checkIssueContract needs; the gate's request is recorded and answered with `answer`
function runOf({ repo, docsRepo }, task, answer = 'continue') {
  const asked = [];
  const events = [];
  const run = {
    ...methods,
    issues: [],
    inputs: { task, repo_path: repo, docs_repo: docsRepo, docs_folder: 'intents' },
    ctx: {},
    wf: { orchestrator: {} },
    emitEvent: (type, data) => events.push({ type, ...data }),
    requestApproval: async (req) => { asked.push(req); return { answer }; },
  };
  return { run, asked, events };
}

const CODE_LINE = 'The contract lives in the documents repository: `packages/engine/fronts/plan/channels/docs.js` and `packages/engine/fronts/plan/`.';

test('#704 an issue naming existing code, with the documents in a separate repository, starts without a gate', async (t) => {
  const where = repos(t);
  assert.deepEqual(missingNamed({ text: CODE_LINE, ...where, docsFolder: 'intents' }), []);
  const { run, asked } = runOf(where, CODE_LINE);
  assert.equal(await run.checkIssueContract(), null);
  assert.equal(asked.length, 0, 'no gate');
});

test('#704 a missing document is still looked for in the documents repository, and "try again" is suggested', async (t) => {
  const where = repos(t);
  const task = 'The design is in `intents/652/mockup.html` of the documents repository.';
  assert.deepEqual(missingNamed({ text: task, ...where, docsFolder: 'intents' }), [{ path: 'intents/652/mockup.html', where: 'docs', kind: 'document', looked_in: where.docsRepo }]);
  const { run, asked } = runOf(where, task);
  await run.checkIssueContract();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].shape.recommend.option, 'retry');
  assert.match(asked[0].message, /not in the documents repository/);
  assert.match(asked[0].message, /Add it \(push it to its repository\)/);
});

test('#704 a missing code path is looked for in the code checkout and suggests going on, never "add it to its repository"', async (t) => {
  const where = repos(t);
  const task = 'The contract lives in the documents repository: `packages/engine/fronts/plan/channels/gone.js`.';
  assert.deepEqual(missingNamed({ text: task, ...where, docsFolder: 'intents' }), [{ path: 'packages/engine/fronts/plan/channels/gone.js', where: 'repo', kind: 'code', looked_in: where.repo }]);
  const { run, asked, events } = runOf(where, task);
  assert.equal(await run.checkIssueContract(), null, 'going on without it');
  assert.equal(asked.length, 1);
  const gate = asked[0];
  assert.equal(gate.shape.recommend.option, 'continue');
  assert.match(gate.message, /`packages\/engine\/fronts\/plan\/channels\/gone\.js`: not in the project's code \(/);
  assert.ok(gate.message.includes(where.repo), 'says where it was looked for');
  assert.doesNotMatch(gate.message, /documents repository|push it to its repository/);
  assert.match(gate.message, /fix the issue's text/);
  assert.ok(events.some((e) => e.kind === 'contract_missing'), 'going on is recorded');
});

test('#704 a document path under docs/work is a document even when the documents live in the product\'s repository', (t) => {
  const where = repos(t);
  const task = 'The design is `docs/work/652/design.md`.';
  assert.deepEqual(missingNamed({ text: task, docsRepo: '', repo: where.repo }), [{ path: 'docs/work/652/design.md', where: 'repo', kind: 'document', looked_in: where.repo }]);
});

// ---- #804 a file the issue says is new is never a precondition

// #795's shape: the file under Expected files with its mark, named again by its bare name on a task about the
// documents repository
const issue795 = (mark) => [
  '## Expected files', '', `- \`packages/engine/test/run/write-doc-language-795.test.js\` ${mark}: the prompts of a run`, '',
  '## Tasks', '', '- [ ] **Tests**: `write-doc-language-795.test.js` covers a separate documents repository.',
].join('\n');

for (const mark of ['(new)', '**(new)**', '(to create)']) {
  test(`#804 a file marked ${mark} under Expected files, named again by its bare name, starts without a gate`, async (t) => {
    const { run, asked } = runOf(repos(t), issue795(mark));
    assert.equal(await run.checkIssueContract(), null);
    assert.deepEqual(asked.map((a) => a.message), [], 'no gate');
  });
}

test('#804 a missing existing design still opens the gate, next to a file marked as new', async (t) => {
  const { run, asked } = runOf(repos(t), `The design is \`intents/652/mockup.html\` of the documents repository.\n\n${issue795('(new)')}`);
  await run.checkIssueContract();
  assert.equal(asked.length, 1);
  assert.match(asked[0].message, /intents\/652\/mockup\.html/);
  assert.doesNotMatch(asked[0].message, /write-doc-language-795/);
});
