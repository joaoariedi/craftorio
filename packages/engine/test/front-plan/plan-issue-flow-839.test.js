// #839 exercises the signed-plan channels with a real mock WorkflowRun and an isolated local backlog.
require('../../domains/run').useRunComposition();
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { declaredKeys } = require('../../engine/expected-files');
const { WorkflowRun } = require('../../engine/workflow');
const { readLocalIssues } = require('../../domains/backlog/local-backlog');
const issueFiling = require('../../domains/backlog/issue-filing');
const { readRoadmap } = require('../../domains/roadmap/roadmap');
const { preflight } = require('../../domains/usage/usage');
const { layout } = require('../../domains/workspace');
const docs = require('../../fronts/plan/channels/docs');
const signoff = require('../../fronts/plan/channels/plan-signoff');
const { BUNDLED_WORKFLOWS_DIR, gitOut } = require('../../service/common');
const { repoFromTemplate } = require('../helpers/git-fixture');

const PROJECT = 'reporting';
const ITEM = 'monthly-reports';
const onPlan = { projectId: PROJECT, item: ITEM };
const WORKFLOW = path.join(BUNDLED_WORKFLOWS_DIR, 'write-doc.yaml');

const baseIssue = (key, title, file, requirement) => ({
  key, title, complexity: 2, impact: 3, labels: ['enhancement', 'area:reports'], requirements: [requirement], depends_on: [],
  expected_files: [{ path: file, certainty: 'existing' }],
  body: `${requirement}. Report readers can inspect the monthly data.\n\n## Expected files\n\n## Tasks\n\n- [ ] Verify the report contract.`,
});

function stagedDraft() {
  const screen = baseIssue('reports-screen', 'Open the monthly report', 'src/reports.js', 'R2');
  screen.depends_on = ['reports-contract'];
  screen.expected_files = [{ path: 'src/reports.js', certainty: 'certain' }, { path: 'src/guessed-adapter.js', certainty: 'uncertain' }];
  screen.body = screen.body.replace('## Expected files', '## Expected files\n\n- `src/guessed-adapter.js`');
  screen.provisional = { dependency: 'reports-contract', creates: 'the reports API' };
  return {
    stages: [
      { phase: 'base', name: 'Report foundation', issues: [baseIssue('reports-contract', 'Plan: Define the reports API', 'src/app.js', 'R1'), baseIssue('reports-settings', 'Set a retention policy', 'src/settings.js', 'R1')] },
      { phase: 'surfaces', name: 'Reports surface', issues: [screen] },
    ],
    questions: [{ question: 'Which month opens first?', recommendation: 'Open the latest complete month.', alternatives: ['Open the current month with partial results.'], issues: ['reports-screen'], source: 'Spec R2' }],
    suggestions: ['Consider a denser layout in a later iteration.'],
  };
}

function conflictedDraft() {
  return { stages: [], questions: [], conflicts: [{
    document: 'plan', reference: 'R11', signed_text: 'Keep the existing tests intact.',
    evidence: 'tests/goals-view.test.js:55 expects exactly three routes.',
    alternative: 'Update the route count and preserve the assertions for the existing routes.',
    issues: ['Open the monthly report'],
  }] };
}

function setup(t, { answer = stagedDraft(), failAgent = false, parallel = 2, status = 'accepted' } = {}) {
  const env = { simulation: process.env.CRAFTORIO_SIMULATION_ONLY, delay: process.env.CRAFTORIO_MOCK_DELAY_SCALE };
  process.env.CRAFTORIO_SIMULATION_ONLY = '1';
  process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.01';
  t.after(() => {
    if (env.simulation === undefined) delete process.env.CRAFTORIO_SIMULATION_ONLY;
    else process.env.CRAFTORIO_SIMULATION_ONLY = env.simulation;
    if (env.delay === undefined) delete process.env.CRAFTORIO_MOCK_DELAY_SCALE;
    else process.env.CRAFTORIO_MOCK_DELAY_SCALE = env.delay;
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-issues-839-'));
  const ws = layout(root);
  const folder = repoFromTemplate(t);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of [ws.projects, ws.runs, ws.skills]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(ws.projects, `${PROJECT}.json`), JSON.stringify({ name: 'Reporting', folder, runDefaults: { base_branch: 'main' } }));
  const itemDir = path.join(folder, 'docs', 'work', ITEM);
  fs.mkdirSync(itemDir, { recursive: true });
  fs.writeFileSync(path.join(folder, 'src', 'settings.js'), 'module.exports = {};\n');
  const documents = {
    intent: ['accepted', '## Problem\n\nReaders need monthly reports.\n\n## Proposed outcome\n\nReaders can open complete monthly reports.'],
    spec: ['signed off', '## Requirements\n\n**R1. Report data.**\n\n- **R2. Report screen.**\n\n**R3. Export support.**\n\n## Design\n\nA report list.'],
    plan: [status, '## Order of work\n\n1. Add the report contract.\n2. Add the report screen.\n\n## Proof\n\n- Open the report from the dashboard.'],
  };
  for (const [doc, [state, body]] of Object.entries(documents)) {
    fs.writeFileSync(path.join(itemDir, `${doc}.md`), `---\ntitle: Monthly reports\nstatus: ${state}\n---\n\n# Monthly reports\n\n${body}\n`);
  }
  const active = new Map();
  const events = new EventEmitter();
  const starts = [];
  const trace = [];
  const ctx = {
    ws, active, events, runSlots: () => ({ max: parallel }),
    startWorkflowRun: async ({ file, inputs, mock, projectId, onFinished }) => {
      assert.equal(mock, true);
      assert.equal(projectId, PROJECT);
      starts.push({ file, inputs });
      if (failAgent) throw new Error('The configured model is unavailable.');
      // The simulated workflow validates the same schema as a model turn. Remove the intentionally
      // unsafe file marker before the turn: the domain validator is tested separately below.
      const structured = structuredClone(typeof answer === 'function' ? answer(JSON.parse(inputs.plan_issue_context)) : answer);
      for (const stage of structured?.stages || []) for (const issue of stage.issues) {
        issue.expected_files = issue.expected_files.filter((entry) => entry.certainty !== 'uncertain');
      }
      const run = new WorkflowRun({ file, inputs, mock, runsDir: ws.runs, skillsDirs: [ws.skills], projectId, mockSequences: structured ? { answers: { plan_to_issues: [structured] } } : {} });
      active.set(run.runId, run);
      run.on('event', (event) => {
        trace.push(event);
        events.emit('run:event', event);
        if (event.type === 'workflow.finished') { active.delete(run.runId); onFinished(event); }
      });
      void run.start();
      return { runId: run.runId };
    },
  };
  const channels = [...docs(ctx), ...signoff(ctx)];
  const call = (name, args = {}) => channels.find((entry) => entry.channel === name).fn({ ...onPlan, ...args });
  const start = (args = {}) => call('docs:refine-plan-issues', args);
  const progress = () => call('docs:plan-issue-progress');
  const local = () => readLocalIssues(ws.backlog, PROJECT) || [];
  const roadmap = () => readRoadmap(ws.backlog, PROJECT);
  return { start, progress, local, call, roadmap, starts, trace, ws, folder, itemDir };
}

async function afterFiling(service) {
  for (let remaining = 200; remaining > 0; remaining -= 1) {
    const state = service.progress();
    if (['done', 'fallback', 'conflict', 'error'].includes(state?.state)) return state;
    await delay(15);
  }
  assert.fail(`Issue creation did not settle: ${JSON.stringify(service.progress())}`);
}

test('#839 mock workflow files staged issues with traceable coverage, assumptions and dependencies', async (t) => {
  const service = setup(t);
  assert.equal(service.start().state, 'starting');
  assert.equal(service.start().state, 'starting');
  const done = await afterFiling(service);
  assert.equal(done.state, 'done', done.error);
  assert.equal(service.starts.length, 1);
  assert.equal(service.starts[0].file, WORKFLOW);
  const context = JSON.parse(service.starts[0].inputs.plan_issue_context);
  assert.match(context.intent, /Readers need monthly reports/);
  assert.match(context.spec, /Export support/);
  assert.match(context.plan, /Add the report contract/);
  assert.deepEqual(service.trace.filter((event) => event.type === 'step.started').map((event) => event.step_id), ['plan_to_issues']);
  assert.ok(!service.trace.some((event) => event.type === 'approval.requested'));
  const { result } = done.record;
  const [epic, contract, settings, screen] = service.local().sort((a, b) => a.number - b.number);
  assert.deepEqual(result.created.map((issue) => issue.number), [contract.number, settings.number, screen.number]);
  assert.deepEqual(result.stages.map((stage) => stage.name), ['Report foundation', 'Reports surface']);
  assert.ok([contract, settings, screen].every((issue) => issue.parent === epic.number));
  assert.equal(epic.title, 'Monthly reports');
  assert.match(epic.body, /^Readers can open complete monthly reports\./);
  assert.match(epic.body, /## How to verify\s+- Open the report from the dashboard\./);
  assert.match(epic.body, new RegExp(`2\\. Reports surface \\| L-${screen.number} Open the monthly report \\| L-${contract.number}`));
  assert.equal(contract.title, 'Define the reports API');
  assert.deepEqual(screen.labels.map((label) => label.name), ['enhancement', 'area:reports', 'complexity:2', 'impact:3', 'refine-on-pull']);
  assert.ok(!contract.labels.some((label) => label.name === 'refine-on-pull'));
  assert.match(screen.body, new RegExp(`^Technical part provisional: refine when #${contract.number} lands \\(it creates the reports API\\)\\.`));
  assert.match(screen.body, new RegExp(`## Depends on\\s+- #${contract.number}`));
  assert.match(contract.body, new RegExp(`## Blocks\\s+- #${screen.number}`));
  assert.match(screen.body, /## Assumptions[\s\S]+Open the latest complete month\. \(Spec R2\)/);
  assert.doesNotMatch(screen.body, /Which month opens first|partial results|denser layout/);
  assert.ok(!screen.body.includes('guessed-adapter.js'));
  const sha = gitOut(service.folder, ['rev-parse', 'HEAD']);
  for (const issue of [epic, contract, settings, screen]) assert.match(issue.body, new RegExp(`Refined against the code on \\d{4}-\\d{2}-\\d{2} \\(main ${sha}\\)$`));
  assert.equal(result.assumptions[0].issues[0].number, screen.number);
  assert.equal(result.assumptions[0].question, 'Which month opens first?');
  assert.deepEqual(result.assumptions[0].alternatives, ['Open the current month with partial results.']);
  assert.deepEqual(result.suggestions, ['Consider a denser layout in a later iteration.']);
  assert.deepEqual(result.coverage.map(({ requirement, issues }) => [requirement, issues.map((issue) => issue.number)]), [['R1', [contract.number, settings.number]], ['R2', [screen.number]], ['R3', []]]);
  assert.equal(service.start().state, 'done');
  assert.equal(service.local().length, 4);
  const placed = await service.call('docs:place-issues');
  assert.deepEqual(placed.result.stage.stages.map((stage) => stage.number), [1, 2]);
  assert.deepEqual(service.roadmap().stages.map((stage) => stage.items.length), [2, 1]);
  await service.call('docs:place-issues');
  assert.equal(service.roadmap().stages.length, 2);
});

test('#841 a signed plan feeds the second stage the files delivered by its prerequisite', async t => {
  const service = setup(t);
  const { folder, ws } = service;
  service.start();
  assert.equal((await afterFiling(service)).state, 'done');
  await service.call('docs:place-issues');
  const [epic, contract, , screen] = service.local().sort((a, b) => a.number - b.number);
  const roadmap = service.roadmap();
  const item = roadmap.stages[1].items[0];
  const first = roadmap.stages[0].items.find(i => i.number === contract.number);
  first.runId = 'delivered';
  fs.writeFileSync(path.join(folder, 'src', 'actual-api.js'), 'exports.monthly = () => [];\n');
  gitOut(folder, ['add', 'src/actual-api.js']);
  gitOut(folder, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Deliver monthly API']);
  const sha = gitOut(folder, ['rev-parse', 'HEAD']);
  const { createRefresh } = require('../../service/issue-refresh');
  let calls = 0;
  const done = new EventEmitter();
  const hold = createRefresh({ ws }, {
    baseCommit: async () => sha,
    runOf: () => ({ merged: true, mergedCommit: sha, pr: { number: 101 } }),
    redispatch: () => done.emit('refresh'),
    simulateLocal: async ({ dependencies }) => {
      calls++;
      assert.equal(dependencies[0].number, contract.number);
      assert.deepEqual(dependencies[0].files, ['src/actual-api.js']);
      return { technical: '## Technical part\nUse monthly().\n\n## Expected files\n\n- `src/actual-api.js`\n\n## Tasks\n\n- [ ] Test monthly reports.' };
    },
  });
  const input = { project: { folder, runDefaults: { base_branch: 'main' } }, projectId: PROJECT, item, roadmap, mock: true };
  const finished = require('node:events').once(done, 'refresh', { signal: AbortSignal.timeout(10000) });
  assert.equal(await hold({ ...input, open: [screen] }), true);
  await finished;
  const updated = service.roadmap().stages[1].items[0];
  assert.equal(updated.issueRefresh, undefined);
  const next = service.local().find(i => i.number === screen.number);
  assert.equal(updated.issues[0].body, next.body);
  assert.match(next.body, /src\/actual-api\.js/);
  assert.match(next.body, /Open the latest complete month/);
  const { parseIssueLinks } = require('@craftorio/shared/issue-links');
  assert.deepEqual(parseIssueLinks(next.body).dependsOn, [contract.number]);
  assert.equal(next.parent, epic.number);
  assert.ok(next.body.includes(sha));
  assert.doesNotMatch(next.body, /Technical part provisional/);
  assert.equal(await hold({ ...input, item: updated, open: [next] }), false);
  const { runInputs } = require('../../domains/backlog/backlog');
  const { task } = runInputs(updated, { inputs: { task: { type: 'string' } } }, folder);
  assert.ok(task.includes(next.body));
  assert.doesNotMatch(task, /Technical part provisional|guessed-adapter/);
  assert.equal(calls, 1);
});

test('#839 an interrupted filing retries the stable key from the saved draft without another workflow', async (t) => {
  const service = setup(t);
  const create = issueFiling.create;
  let failed = false;
  t.mock.method(issueFiling, 'create', async (input) => {
    const created = await create(input);
    if (!failed && input.key.endsWith('/reports-settings')) {
      failed = true;
      throw new Error('Interrupted before remembering an issue number.');
    }
    return created;
  });
  service.start();
  const broken = await afterFiling(service);
  assert.equal(broken.state, 'error');
  assert.match(broken.error, /Interrupted/);
  const before = Object.fromEntries(service.local().map((issue) => [issue.key, issue.number]));
  assert.equal(Object.keys(before).length, 3);
  assert.equal(service.start().state, 'filing');
  const done = await afterFiling(service);
  assert.equal(done.state, 'done', done.error);
  assert.equal(service.starts.length, 1);
  assert.equal(service.local().length, 4);
  for (const issue of service.local().filter((issue) => Object.hasOwn(before, issue.key))) assert.equal(issue.number, before[issue.key]);
});

const epicPresentation = {
  title: 'Plan: Read monthly reports',
  objective: 'Readers open a complete monthly report from the dashboard.',
  criteria: ['The report shows the totals for the selected month.'],
  single_pr: {
    decision: 'D1',
    chosen: 'one pull request for the contract and screen.',
    issues: ['reports-contract', 'reports-screen'],
  },
};

function withDeliveryChoice(service, choice) {
  fs.appendFileSync(path.join(service.folder, 'docs', 'work', ITEM, 'plan.md'),
    `\n## Risks\n\n**D1. Group the delivery?**\n\n**Recommended:** ${epicPresentation.single_pr.chosen}\n${choice ? `**Chosen:** ${choice}\n` : ''}`);
}

test('a new epic gets its real children and the signed shared PR after interrupted finalization', async (t) => {
  const service = setup(t, { answer: { ...stagedDraft(), epic: epicPresentation } });
  withDeliveryChoice(service, epicPresentation.single_pr.chosen);
  const replace = issueFiling.replaceBody;
  let attempts = 0;
  t.mock.method(issueFiling, 'replaceBody', async (input) => {
    if (input.issue.title === 'Read monthly reports' && ++attempts === 1) throw new Error('Epic body update interrupted.');
    return replace(input);
  });
  service.start();
  assert.match((await afterFiling(service)).error, /Epic body update interrupted/);
  const [before, contract, settings, screen] = service.local().sort((a, b) => a.number - b.number);
  assert.equal(before.title, 'Read monthly reports');
  assert.match(before.body, /^Readers open a complete monthly report/);
  assert.match(before.body, /The report shows the totals for the selected month/);
  assert.doesNotMatch(before.body, /Technical order|L-\d/);
  assert.match(contract.body, /Ships in one pull request/);
  assert.doesNotMatch(settings.body, /Ships in one pull request/);
  assert.match(screen.body, new RegExp(`^Technical part provisional: refine against #${contract.number} in the shared branch`));

  assert.equal(service.start().state, 'filing');
  assert.equal((await afterFiling(service)).state, 'done');
  assert.equal(service.starts.length, 1);
  assert.equal(attempts, 2);
  const [after] = service.local().sort((a, b) => a.number - b.number);
  assert.equal(after.number, before.number);
  assert.equal(service.local().length, 4);
  assert.match(after.body, /## Delivery\s+The marked steps ship in one pull request, per D1/);
  assert.match(after.body, new RegExp(`2\\. Reports surface \\| L-${screen.number} Open the monthly report \\| L-${contract.number} \\| Yes`));
  assert.match(after.body, /Refined against the code on /);
  assert.equal(service.start().state, 'done');
  assert.equal(attempts, 2);
});

test('a recommendation alone never adds a shared PR to a new epic or its children', async (t) => {
  const service = setup(t, { answer: { ...stagedDraft(), epic: epicPresentation } });
  withDeliveryChoice(service, null);
  service.start();
  assert.equal((await afterFiling(service)).state, 'done');
  assert.ok(service.local().every((issue) => !/in one pull request|Shared PR/.test(issue.body)));
});

test('a signed choice of one PR per step does not mark issues for joint delivery', async (t) => {
  const chosen = 'one pull request per step.';
  const epic = { ...epicPresentation, single_pr: { ...epicPresentation.single_pr, chosen } };
  const service = setup(t, { answer: { ...stagedDraft(), epic } });
  withDeliveryChoice(service, chosen);
  service.start();
  assert.equal((await afterFiling(service)).state, 'done');
  assert.ok(service.local().every((issue) => !/in one pull request|Shared PR/.test(issue.body)));
});

test('an epic chosen by the owner keeps its body while the children link to it', async (t) => {
  const service = setup(t, { answer: { ...stagedDraft(), epic: epicPresentation } });
  const existing = (await issueFiling.create({ dir: service.ws.backlog, projectId: PROJECT, remote: false,
    title: 'Owner epic', body: 'The original epic body.', labels: ['epic'] })).created;
  fs.writeFileSync(path.join(service.ws.backlog, `${PROJECT}.json`), JSON.stringify({ epics: [existing], issues: [] }));
  service.start({ epic: { isNew: false, number: existing.number, local: true } });
  assert.equal((await afterFiling(service)).state, 'done');
  const [epic, ...children] = service.local();
  assert.equal(epic.title, existing.title);
  assert.equal(epic.body, 'The original epic body.');
  assert.equal(children.length, 3);
  assert.ok(children.every((issue) => issue.parent === existing.number));
});

test('#839 a sequential project places only one issue in each stage', async (t) => {
  const service = setup(t, { parallel: 1 });
  service.start();
  const done = await afterFiling(service);
  assert.equal(done.state, 'done', done.error);
  const placed = await service.call('docs:place-issues');
  assert.deepEqual(placed.result.stage.stages.map((stage) => stage.number), [1, 2, 3]);
  assert.deepEqual(service.roadmap().stages.map((stage) => stage.items.length), [1, 1, 1]);
});

test('#839 overlapping work in the same stage is rejected before any issue is written', async (t) => {
  const answer = stagedDraft();
  answer.stages[0].issues[1].expected_files = [{ path: 'src/app.js', certainty: 'existing' }];
  const service = setup(t, { answer });
  service.start();
  const state = await afterFiling(service);
  assert.equal(state.state, 'fallback');
  assert.match(state.error, /src\/app\.js/i);
  assert.deepEqual(service.local(), []);
});

test('#1047 the translation keys of the answer reach the filed issue, for existing and new catalogs', async (t) => {
  const keys = ['reports.title', 'reports.empty'];
  const answer = stagedDraft();
  const [contract] = answer.stages[0].issues;
  contract.expected_files = [
    { path: 'src/app.js', certainty: 'existing' },
    { path: 'locales/en.json', certainty: 'existing', keys },
    { path: 'locales/pt-BR.json', certainty: 'certain', keys },
  ];
  // the same keys as the writer puts them in the body, whose section the service rebuilds
  contract.body = contract.body.replace('## Expected files', '## Expected files\n\n- `src/app.js`\n- `locales/en.json`, `locales/pt-BR.json` (new): keys `reports.title`, `reports.empty`');
  assert.deepEqual(declaredKeys(contract.body).get('locales/en.json'), keys);
  const service = setup(t, { answer });
  service.start();
  const done = await afterFiling(service);
  assert.equal(done.state, 'done', done.error);
  const filed = service.local().find((issue) => issue.title === 'Define the reports API');
  assert.deepEqual([...declaredKeys(filed.body)], [['src/app.js', null], ['locales/en.json', keys], ['locales/pt-BR.json', keys]]);
});

test('#1047 missing, empty or malformed keys, and keys of a file that is no catalog, leave only the path', async (t) => {
  const answer = stagedDraft();
  const [contract] = answer.stages[0].issues;
  const files = {
    'src/app.js': ['reports.title'],
    'locales/en.json': undefined,
    'locales/de.json': [],
    'locales/fr.json': ['reports.*'],
    'locales/es.json': ['reports.title', 'reports..empty'],
    'locales/it.json': ['the new text'],
    'locales/generated/en.json': ['reports.title'],
  };
  contract.expected_files = Object.entries(files).map(([file, keys]) => ({ path: file, certainty: 'existing', ...(keys ? { keys } : {}) }));
  contract.body = contract.body.replace('## Expected files', '## Expected files\n\n- `locales/en.json`: keys `reports.title`');
  const service = setup(t, { answer });
  service.start();
  const done = await afterFiling(service);
  assert.equal(done.state, 'done', done.error);
  const { body } = service.local().find((issue) => issue.title === 'Define the reports API');
  assert.ok(body.includes(`## Expected files\n\n${Object.keys(files).map((file) => `- \`${file}\``).join('\n')}\n\n`), body);
  assert.deepEqual([...new Set(declaredKeys(body).values())], [null]);
});

test('#839 a failed agent offers the mechanical fallback without creating an epic', async (t) => {
  const service = setup(t, { failAgent: true });
  service.start();
  const state = await afterFiling(service);
  assert.deepEqual(state, { state: 'fallback', count: 0, total: 0, error: 'The configured model is unavailable.' });
  assert.deepEqual(service.local(), []);
  const recorded = await service.call('docs:signoff-created', { created: [{ number: 2, title: 'Mechanical step' }], epic: { number: 1, title: 'Plan' } });
  assert.equal(recorded.result.unrefined, true);
  assert.equal(service.start().state, 'done');
});

test('#848 holds creation before the epic and rechecks the signed documents before proceeding', async (t) => {
  const revised = 'Exception for the route count: preserve the current route assertions and add the new route.';
  let retry = null;
  const service = setup(t, { answer: ({ plan, previous_conflicts }) => {
    assert.match(plan, /Keep the existing tests intact/);
    if (!retry) return conflictedDraft();
    assert.equal(previous_conflicts[0].id, 1);
    assert.equal(previous_conflicts[0].evidence, conflictedDraft().conflicts[0].evidence);
    return retry();
  } });
  const planPath = path.join(service.itemDir, 'plan.md');
  fs.appendFileSync(planPath, '\nR11. Keep the existing tests intact.\n');
  const documentPaths = ['intent', 'spec', 'plan'].map((doc) => path.join(service.itemDir, doc + '.md'));
  const savedDocuments = documentPaths.map((file) => fs.readFileSync(file));

  assert.equal(service.start().state, 'starting');
  const blocked = await afterFiling(service);
  assert.deepEqual(blocked, { state: 'conflict', count: 0, total: 0, error: null, conflicts: [{
    document: 'plan', reference: 'R11', signedText: 'Keep the existing tests intact.',
    evidence: 'tests/goals-view.test.js:55 expects exactly three routes.',
    alternative: 'Update the route count and preserve the assertions for the existing routes.',
    issues: ['Open the monthly report'],
  }] });
  assert.deepEqual(service.local(), []);
  await assert.rejects(service.call('docs:signoff-created', { created: [{ number: 2, title: 'Mechanical step' }] }), /Reconcile conflicts/);
  assert.equal(service.progress().state, 'conflict');

  const reconcile = (excerpt) => ({ ...stagedDraft(), reconciliations: [{
    conflict_id: 1, source: 'plan', reference: 'R11', excerpt, reason: 'The signed exception now permits the additional route.',
  }] });
  retry = stagedDraft;
  assert.equal(service.start().state, 'starting');
  assert.match((await afterFiling(service)).error, /new evidence/);
  retry = () => reconcile('Keep the existing tests intact.');
  assert.equal(service.start().state, 'starting');
  assert.equal((await afterFiling(service)).state, 'conflict');
  retry = () => { throw new Error('The configured model is unavailable.'); };
  assert.equal(service.start().state, 'starting');
  assert.deepEqual(await afterFiling(service), { ...blocked, error: 'The configured model is unavailable.' });
  assert.deepEqual(service.local(), []);
  assert.deepEqual(documentPaths.map((file) => fs.readFileSync(file)), savedDocuments);

  fs.appendFileSync(planPath, '\n' + revised + '\n');
  retry = () => reconcile('A fabricated exception.');
  assert.equal(service.start().state, 'starting');
  assert.equal((await afterFiling(service)).state, 'conflict');
  assert.deepEqual(service.local(), []);
  retry = () => reconcile(revised);
  assert.equal(service.start().state, 'starting');
  const settled = await afterFiling(service);
  assert.equal(settled.state, 'done', settled.error);
  assert.equal(service.starts.length, 6);
  assert.match(JSON.parse(service.starts[5].inputs.plan_issue_context).plan, /Exception for the route count/);
  assert.equal(service.local().length, 4);
  assert.equal(service.start().state, 'done');
  assert.equal(service.local().length, 4);
});

test('#848 an incomplete reported conflict blocks the fallback even when the issue draft is valid', async (t) => {
  const answer = { ...stagedDraft(), conflicts: conflictedDraft().conflicts };
  delete answer.conflicts[0].evidence;
  const service = setup(t, { answer });
  service.start();
  const blocked = await afterFiling(service);
  assert.equal(blocked.state, 'conflict');
  assert.match(blocked.error, /conflict without complete evidence/);
  assert.deepEqual(service.local(), []);
});

test('#848 rechecking accepts newly committed code that resolves a conflict', async (t) => {
  const revised = "assert.ok(routes.includes('goals'));";
  const service = setup(t, { answer: ({ previous_conflicts }) => previous_conflicts ? {
    ...stagedDraft(), reconciliations: [{
      conflict_id: 1, source: 'code', reference: 'tests/goals-view.test.js', excerpt: revised,
      reason: 'The updated test verifies the existing route without limiting the route count.',
    }],
  } : conflictedDraft() });
  const dir = path.join(service.folder, 'tests');
  const file = path.join(dir, 'goals-view.test.js');
  fs.mkdirSync(dir);
  fs.writeFileSync(file, 'assert.equal(routes.length, 3);\n');
  assert.notEqual(gitOut(service.folder, ['add', 'tests/goals-view.test.js']), null);
  assert.notEqual(gitOut(service.folder, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Test the route count']), null);
  service.start();
  assert.equal((await afterFiling(service)).state, 'conflict');
  fs.writeFileSync(file, revised + '\n');
  service.start();
  assert.equal((await afterFiling(service)).state, 'conflict');
  assert.deepEqual(service.local(), []);
  assert.notEqual(gitOut(service.folder, ['add', 'tests/goals-view.test.js']), null);
  assert.notEqual(gitOut(service.folder, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Allow another route']), null);
  service.start();
  const settled = await afterFiling(service);
  assert.equal(settled.state, 'done', settled.error);
  assert.equal(service.local().length, 4);
});

test('#848 default simulation does not fabricate a signed-plan conflict', async (t) => {
  const service = setup(t, { answer: null });
  service.start();
  const result = await afterFiling(service);
  assert.equal(result.state, 'fallback');
  assert.deepEqual(service.local(), []);
});

test('#839 an unsigned plan never starts refinement', (t) => {
  const service = setup(t, { status: 'draft' });
  assert.throws(service.start, /Sign off the plan/);
  assert.equal(service.starts.length, 0);
  assert.deepEqual(service.local(), []);
});

test('#839 the ordinary write-doc entry and CLI checks are preserved', (t) => {
  const service = setup(t);
  const common = { file: WORKFLOW, mock: true, runsDir: service.ws.runs, bundledWorkflow: true };
  const ordinary = new WorkflowRun({ ...common, inputs: { prompt: 'Write a plan', writers: '5' } });
  const refining = new WorkflowRun({ ...common, inputs: { refine_plan: true, writers: '5', item: ITEM, project_path: service.folder, base_branch: 'main' } });
  assert.equal(ordinary.startStepId(), 'scope');
  assert.equal(refining.startStepId(), 'plan_to_issues');
  assert.equal(ordinary.worktreeDependencies(), true);
  assert.equal(refining.worktreeDependencies(), false);
  assert.deepEqual(refining.wf.agents.issue_refiner.capabilities, { tools: ['read'], web: false });
  const installed = (command) => command === 'claude';
  assert.deepEqual(preflight(refining.wf, {}, installed, refining.inputs, { home: service.ws.root }), []);
  assert.ok(preflight(ordinary.wf, {}, installed, ordinary.inputs, { home: service.ws.root }).some((message) => /codex/i.test(message)));
  const codex = new WorkflowRun({ ...common, inputs: refining.inputs, orchestrator: 'codex' });
  assert.equal(codex.wf.agents.issue_refiner.model, 'gpt-6.2-astra');
});
