// #609 what an issue calls its design is a precondition, not a detail. A run of a workflow that declares
// docs_folder reads the project's documents repository from its clone on this machine:
// - the clone is brought up to date (fetched and fast-forwarded) at the run's start, so a design pushed to the
//   documents repository after the clone was made is there for the agents;
// - a design folder the issue names in the documents repository and that is not there stops the run at a gate
//   before any agent works (what is missing, where it was looked for);
// - a file the issue marks as new is not looked for: the run goes on as before;
// - "go on without it" is recorded (summary.contract_missing, result.md); a clone that cannot be fetched (no
//   network) or that holds the person's changes says from when its files are, and is never moved over them.
// Seam: the service's channels (makeService, a scratch workspace, CRAFTORIO_SIMULATION_ONLY, mock turns); git runs
// on local file:// repositories only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { makeService, watchRuns, watchTurns } = require('./helpers');
const { makeRepo } = require('../repo-workflow-fixtures-485');
const projects = require('../../domains/project/projects');
const { cloned } = require('../project/clone-wait');

// One agent turn; it reads the documents repository (docs_repo) like fix.yaml's and feature.yaml's agents.
const DOCS_WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-docs-609
inputs:
  task: { type: string, required: true }
  repo_path: { type: string, required: true }
  docs_repo: { type: string, default: "" }
  docs_folder: { type: string, default: "" }
  docs_branch: { type: string, default: "" }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "{{ inputs.task }}"
`;

const designTask = (name, extra = '') => `Build the question component.\n\nThe design is in \`assets/issues/${name}/\` of the documents repository.${extra}`;
const issueOf = (number, body) => ({ number, title: `Issue ${number}`, state: 'open', url: `https://github.com/o/r/issues/${number}`, body, labels: [], assignees: [], tasks: { done: 0, total: 0 } });

// The documents repository (its origin and the workspace's clone of it) and a product whose Settings point there.
async function docsSetup(t) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  fs.writeFileSync(path.join(ws.workflows, 'fixture-docs-609.yaml'), DOCS_WORKFLOW);
  const origin = makeRepo(t, { 'intents/README.md': '# intents\n' });
  const docs = await api['projects:create']({ name: 'craftorio-docs', repo: pathToFileURL(origin.dir).href });
  const docsProject = await cloned(projects, ws.projects, docs.id);
  assert.equal(docsProject.status, 'ready');
  const product = makeRepo(t, { 'src/app.js': 'module.exports = 1;\n' });
  const project = await api['projects:create']({ name: 'Product', folder: product.dir });
  await api['projects:update']({ id: project.id, patch: { docs: { mode: 'repo', project: docs.id, folder: 'intents' } } });
  return { service, api, origin, clone: docsProject.folder, product, project };
}

const headOf = (repo, dir) => repo.git('-C', dir, 'rev-parse', 'HEAD');

async function settled(watched, runId) {
  for (let i = 0; i < 400 && !watched.gates.has(runId) && !watched.finished.has(runId); i++) await new Promise((r) => setTimeout(r, 25));
  return { gate: watched.gates.has(runId), finished: watched.finished.get(runId) || null };
}

test('#609 a stale clone of the documents repository is fast-forwarded at the run\'s start: the design pushed since is there', async (t) => {
  const { service, api, origin, clone, product, project } = await docsSetup(t);
  // the design reaches the documents repository after the clone was made (the clone is "13 hours old")
  origin.write({ 'assets/issues/question-609/design.html': '<div class="question"></div>\n' });
  const pushed = origin.commit('design of the question component');
  assert.notEqual(headOf(origin, clone), pushed, 'precondition: the clone is behind its origin');
  const watched = watchRuns(service);
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task: designTask('question-609'), repo_path: product.dir }, mock: true, projectId: project.id, issues: [issueOf(609, designTask('question-609'))] });
  await settled(watched, runId);
  assert.equal(headOf(origin, clone), pushed, 'the clone was fast-forwarded to its origin');
  assert.ok(fs.existsSync(path.join(clone, 'assets', 'issues', 'question-609', 'design.html')), 'the design is in the clone the agents read');
});

test('#609 a design folder the issue names that is not in the documents repository stops the run at a gate before any agent works', async (t) => {
  const { service, api, product, project } = await docsSetup(t);
  const watched = watchRuns(service);
  const working = watchTurns(service);
  const task = designTask('missing-609');
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task, repo_path: product.dir }, mock: true, projectId: project.id, issues: [issueOf(610, task)] });
  const end = await settled(watched, runId);
  assert.deepEqual([end.gate, end.finished], [true, null], 'the run waits at a gate instead of going on without the design');
  assert.equal(working.has(runId), false, 'no agent worked before the gate');
});

// every run event, from now on
function watchEvents(service) {
  const events = [];
  service.events.on('run:event', (ev) => events.push(ev));
  return events;
}

test('#609 going on without the missing design is recorded in the run\'s summary and result.md', async (t) => {
  const { service, api, product, project } = await docsSetup(t);
  const watched = watchRuns(service);
  const events = watchEvents(service);
  const task = designTask('missing-609');
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task, repo_path: product.dir }, mock: true, projectId: project.id, issues: [issueOf(612, task)] });
  assert.equal((await settled(watched, runId)).gate, true);
  const gate = events.find((e) => e.run_id === runId && e.type === 'approval.requested');
  assert.equal(gate.step_id, 'issue_contract');
  assert.deepEqual(gate.choices.map((c) => c.id), ['retry', 'continue', 'stop']);
  assert.match(gate.message, /assets\/issues\/missing-609\//);
  api['approval:resolve']({ runId, id: gate.approval_id, answer: 'continue' });
  for (let i = 0; i < 400 && !watched.finished.has(runId); i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(watched.finished.get(runId), 'success');
  const finished = events.find((e) => e.run_id === runId && e.type === 'workflow.finished');
  assert.deepEqual(finished.summary.contract_missing.map((m) => [m.path, m.where]), [['assets/issues/missing-609/', 'docs']]);
  const result = fs.readFileSync(path.join(service.workspace().runs, runId, 'result.md'), 'utf8');
  assert.match(result, /## Went on without what the issue names[\s\S]*assets\/issues\/missing-609\//);
});

test('#609 a clone that cannot be fetched (no network) says from when its files are and the run goes on', async (t) => {
  const { service, api, origin, product, project } = await docsSetup(t);
  fs.renameSync(origin.dir, `${origin.dir}-offline`);
  t.after(() => fs.rmSync(`${origin.dir}-offline`, { recursive: true, force: true }));
  const watched = watchRuns(service);
  const events = watchEvents(service);
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task: 'Fix the typo in the intro.', repo_path: product.dir }, mock: true, projectId: project.id });
  assert.deepEqual(await settled(watched, runId), { gate: false, finished: 'success' });
  const said = events.find((e) => e.run_id === runId && e.type === 'log' && e.kind === 'docs_refresh');
  assert.equal(said.status, 'stale');
  assert.match(said.message, /could not be brought up to date \(fetch failed[^)]*\); its files are as of \d{4}-\d{2}-\d{2}/);
});

test('#609 a clone with the person\'s local changes is fetched, never fast-forwarded over them', async (t) => {
  const { service, api, origin, clone, product, project } = await docsSetup(t);
  origin.write({ 'intents/README.md': '# intents, upstream\n' });
  origin.commit('upstream edit');
  const before = headOf(origin, clone);
  fs.writeFileSync(path.join(clone, 'intents', 'README.md'), '# intents, my draft\n');
  const watched = watchRuns(service);
  const events = watchEvents(service);
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task: 'Fix the typo in the intro.', repo_path: product.dir }, mock: true, projectId: project.id });
  assert.deepEqual(await settled(watched, runId), { gate: false, finished: 'success' });
  assert.equal(headOf(origin, clone), before, 'the clone stays where it was');
  assert.equal(fs.readFileSync(path.join(clone, 'intents', 'README.md'), 'utf8'), '# intents, my draft\n', 'the person\'s change is untouched');
  const said = events.find((e) => e.run_id === runId && e.type === 'log' && e.kind === 'docs_refresh');
  assert.equal(said.status, 'stale');
  assert.match(said.message, /local changes/);
});

test('#609 a clone checked out on another branch is left there and says why, like the project\'s default branch', async (t) => {
  const { service, api, origin, clone, product, project } = await docsSetup(t);
  origin.write({ 'intents/README.md': '# intents, upstream\n' });
  origin.commit('upstream edit');
  origin.git('-C', clone, 'checkout', '-q', '-b', 'draft');
  const before = headOf(origin, clone);
  const watched = watchRuns(service);
  const events = watchEvents(service);
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task: 'Fix the typo in the intro.', repo_path: product.dir }, mock: true, projectId: project.id });
  assert.deepEqual(await settled(watched, runId), { gate: false, finished: 'success' });
  assert.equal(headOf(origin, clone), before, 'the clone stays where it was');
  const said = events.find((e) => e.run_id === runId && e.type === 'log' && e.kind === 'docs_refresh');
  assert.equal(said?.status, 'stale');
  assert.match(said.message, /not on its main/);
});

test('#609 two runs starting together on the same documents clone share one update', async (t) => {
  const { origin, clone } = await docsSetup(t);
  origin.write({ 'assets/issues/question-609/design.html': '<div class="question"></div>\n' });
  const pushed = origin.commit('design of the question component');
  const { refreshClone } = require('../../engine/issue-contract');
  const [a, b] = await Promise.all([refreshClone(clone), refreshClone(clone)]);
  assert.deepEqual(a, b, 'both see the same update');
  assert.equal(a.status, 'updated');
  assert.equal(a.to, pushed);
});

test('#609 a resumed run keeps the choice to go on without the design: no gate again, still in its summary', async (t) => {
  const { service, api, product, project } = await docsSetup(t);
  const watched = watchRuns(service);
  const events = watchEvents(service);
  const task = designTask('missing-609');
  const first = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task, repo_path: product.dir }, mock: true, projectId: project.id, issues: [issueOf(614, task)] });
  assert.equal((await settled(watched, first.runId)).gate, true);
  const gate = events.find((e) => e.run_id === first.runId && e.type === 'approval.requested');
  api['approval:resolve']({ runId: first.runId, id: gate.approval_id, answer: 'continue' });
  for (let i = 0; i < 400 && !watched.finished.has(first.runId); i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(watched.finished.get(first.runId), 'success');
  const { runId } = await api['runs:resume']({ runId: first.runId, step: 'work', mock: true });
  assert.deepEqual(await settled(watched, runId), { gate: false, finished: 'success' }, 'the resumed run does not ask again');
  const finished = events.find((e) => e.run_id === runId && e.type === 'workflow.finished');
  assert.deepEqual(finished.summary.contract_missing?.map((m) => m.path), ['assets/issues/missing-609/']);
});

// #652 a run that writes the documents repository itself (write-doc: its worktree is on docs_repo) never has the clone
// moved under it: a teammate's publish comes in with the act's own publish, a conflict when both changed the same lines
test('#652 a run whose worktree is the documents repository leaves the clone where it was at its start', async (t) => {
  const { service, api, origin, clone, product, project } = await docsSetup(t);
  const writes = DOCS_WORKFLOW.replace('name: fixture-docs-609', 'name: fixture-docs-652')
    .replace('agents:', 'orchestrator:\n  worktree:\n    repo: "{{ inputs.docs_repo }}"\n    base: "{{ inputs.docs_branch }}"\n    remote: false\nagents:');
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-docs-652.yaml'), writes);
  origin.write({ 'intents/README.md': '# intents, a teammate\'s publish\n' });
  origin.commit('a teammate publishes');
  const before = headOf(origin, clone);
  const watched = watchRuns(service);
  const events = watchEvents(service);
  const { runId } = await api['run:start']({ file: 'fixture-docs-652.yaml', inputs: { task: 'Fix the typo in the intro.', repo_path: product.dir }, mock: true, projectId: project.id });
  assert.deepEqual(await settled(watched, runId), { gate: false, finished: 'success' });
  assert.equal(headOf(origin, clone), before, 'the clone stays where it was');
  assert.equal(events.some((e) => e.run_id === runId && e.kind === 'docs_refresh'), false, 'no refresh said');
});

// guard: what must not change
test('#609 a design file the issue marks as new is not looked for: the run goes on to its agents', async (t) => {
  const { service, api, product, project } = await docsSetup(t);
  const watched = watchRuns(service);
  const task = 'Build the question component.\n\nCreate the new file `assets/issues/new-609/design.html` (new) in the documents repository.';
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task, repo_path: product.dir }, mock: true, projectId: project.id, issues: [issueOf(611, task)] });
  const end = await settled(watched, runId);
  assert.deepEqual([end.gate, end.finished], [false, 'success']);
});

test('#609 a project with no documents repository: a design the issue places there is not looked for', async (t) => {
  const { service, api } = makeService(t);
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-docs-609.yaml'), DOCS_WORKFLOW);
  const product = makeRepo(t, { 'src/app.js': 'module.exports = 1;\n' });
  const project = await api['projects:create']({ name: 'Product', folder: product.dir });
  const watched = watchRuns(service);
  const task = designTask('missing-609');
  const { runId } = await api['run:start']({ file: 'fixture-docs-609.yaml', inputs: { task, repo_path: product.dir }, mock: true, projectId: project.id, issues: [issueOf(613, task)] });
  assert.deepEqual(await settled(watched, runId), { gate: false, finished: 'success' });
});
