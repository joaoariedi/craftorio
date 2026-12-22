// #1036 a Roadmap item whose refinement waits for the owner (failed, or a question) cannot start: it holds no file, so
// the next eligible item takes the free slot, whichever of the two is listed first. Once unblocked it is a candidate again.
// Seams: the area built from a small ctx, as roadmap-still-check-587.test.js, over real items (not simulated) of a
// project whose folder is a git repository. The platform's CLI is a stub at backlog.freshIssues' `exec`, the model turn
// at providers.runTurn and the run's start at ctx.startWorkflowRun (its run is put in ctx.active). Calls no model, no
// platform and starts no run.
const simulation = require('../../engine/simulation');
// service/issue-refresh.js takes simulationOnly as it loads: replaced first, so the refinement's hold applies
simulation.simulationOnly = () => false;
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { commit, git } = require('../worktree-helpers');
const providers = require('../../engine/providers');
const backlog = require('../../domains/backlog/backlog');
const projects = require('../../domains/project/projects');
const roadmaps = require('../../domains/roadmap/roadmap');
const { resolve } = require('../../service/issue-refresh');
const { ISSUE_WORKFLOW, makeService, roadmapIssue, roadmapProject } = require('../service/helpers');

const REPO = 'https://github.com/o/r';
const SKILLS = path.join(__dirname, '..', '..', '..', '..', 'skills');
const STOPPED = 626; // its refinement waits for the owner
const ELIGIBLE = 618;
const SHARED = 'src/shared.js'; // no translation catalog: #618's disjoint keys never release it
const BOTH = [[STOPPED, ELIGIBLE], [ELIGIBLE, STOPPED]];
const FAILED = { state: 'failed', error: 'The issue or base could not be read.' };
const QUESTION = { state: 'question', question: 'Which total?', recommendation: 'The week\'s' };
const WAITS = `waits for #${STOPPED}: same file shared.js`;

/**
 * A started Roadmap of one stage with real items `numbers`, in that order, all expecting SHARED; three free slots.
 * `refresh`: the refinement #626 is stopped at; `grouped`: the issue numbers #626's item holds too;
 * `labels`: issue number -> its labels; `base: false`: a folder that is no git repository.
 */
async function setup(t, numbers, refresh, { grouped = [], labels = {}, base = true } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  fs.writeFileSync(path.join(ws.workflows, 'fixture-issue.yaml'), ISSUE_WORKFLOW);
  const p = await roadmapProject(api, ws, t, [], 'refinement-1036');
  if (base) {
    git(p.folder, 'init', '-q');
    fs.mkdirSync(path.join(p.folder, 'src'));
    commit(p.folder, SHARED, 'shared\n');
  }
  projects.updateProject(ws.projects, p.id, { repo: REPO });

  const issues = [...numbers, ...grouped].map((n) => ({ ...roadmapIssue(n), labels: labels[n] || [], body: `## Expected files\n- \`${SHARED}\`: change it\n` }));
  fs.writeFileSync(path.join(ws.backlog, `${p.id}.json`), JSON.stringify({ projectId: p.id, platform: 'github', repo: REPO, issues }));
  const issuesOf = (number) => (number === STOPPED ? [number, ...grouped] : [number]);
  roadmaps.saveStages(ws.backlog, p.id, [
    { items: numbers.map((number) => ({ workflow: 'fixture-issue.yaml', issues: issuesOf(number), mock: false, inputs: { mode: 'local' } })) },
  ], { issues });
  roadmaps.setState(ws.backlog, p.id, 'running', { simulated: false, stage: null });
  const stored = (number) => roadmaps.readRoadmap(ws.backlog, p.id).stages[0].items.find((x) => x.number === number);
  const change = (number, fields) => roadmaps.updateRoadmap(ws.backlog, p.id, (r) => {
    Object.assign(roadmaps.findItem(r, stored(number).id), fields);
    return r;
  });
  change(STOPPED, { issueRefresh: { key: 'checked', issueKey: STOPPED, ...refresh } });

  const closed = new Set(); // the issues closed on the platform since the sync
  const exec = async (cli, args) => {
    const found = issues.find((i) => args.includes(String(i.number)));
    assert.ok(cli === 'gh' && args[1] === 'view' && found, `an unexpected platform command: ${cli} ${args.join(' ')}`);
    return JSON.stringify({ ...found, labels: found.labels.map((name) => ({ name })), state: closed.has(found.number) ? 'CLOSED' : 'OPEN' });
  };
  const { freshIssues } = backlog;
  t.mock.method(backlog, 'freshIssues', (options) => freshIssues({ ...options, exec }));
  // a model turn stays open until the test ends it with an error (endTurn)
  const turns = [];
  t.mock.method(providers, 'runTurn', () => new Promise((_, reject) => { turns.push(reject); }));

  const slots = { limit: 3 };
  const active = new Map();
  const starts = [];
  const runIdOf = (number) => `20261217-100000-refinement-${number}`;
  const area = require('../../service/areas/roadmap')({
    ws,
    active,
    slotProblem: () => (active.size < slots.limit ? '' : `All ${slots.limit} slots are in use`),
    memoryHold: async () => '',
    budgetBlock: () => null,
    refillRoadmap: () => {},
    roadmapRelease: async () => false,
    appUpdateEvent: () => false,
    localRunTarget: () => null,
    runAlive: () => false,
    projectWorkflowFile: (id, file) => path.join(ws.workflows, file),
    productOwnerAgentOptions: () => ({ backlogDir: ws.backlog, projectId: p.id, folder: p.folder, agent: { model: 'claude-opus-5-5' }, skillsDirs: [SKILLS], resolveCommand: () => ({ file: 'claude', args: [] }) }),
    notify: () => {},
    events: { emit: () => {} },
    withPrState: (pr) => ({ ...pr, state: 'open' }),
    refreshPr: async (pr) => ({ ...pr, state: 'open' }),
    startWorkflowRun: async ({ issues: [{ number }] }) => {
      starts.push(number);
      active.set(runIdOf(number), { runId: runIdOf(number), approvals: new Map(), pendingGates: () => [] });
      return { runId: runIdOf(number) };
    },
  });
  const until = async (ready, what) => {
    for (let i = 0; i < 500 && !ready(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(ready(), what);
  };
  return {
    closed, slots, starts, stored, turns, until,
    dispatch: () => area.dispatchRoadmaps({ readPrs: false }),
    stillCheck: () => area.checkStillRoadmaps(),
    shown: (number) => area.roadmapView(p.id).stages[0].items.find((x) => x.number === number),
    state: () => roadmaps.readRoadmap(ws.backlog, p.id).state,
    pause: () => roadmaps.setState(ws.backlog, p.id, 'paused', { simulated: false, stage: null }),
    // the owner's action on the stopped item, then its dispatch (channel roadmap:item)
    act: async (action, answer) => { resolve(ws.backlog, p.id, stored(STOPPED), action, answer); await area.dispatchRoadmaps({ readPrs: false }); },
    // the run of `number` ended and its work is on the base
    finish: (number) => { active.delete(runIdOf(number)); change(number, { status: 'done' }); },
  };
}

for (const refresh of [FAILED, QUESTION]) {
  for (const numbers of BOTH) {
    test(`#1036 a refinement in state ${refresh.state} holds no file: with #${numbers.join(' before #')}, #${ELIGIBLE} starts in a free slot`, async (t) => {
      const s = await setup(t, numbers, refresh);
      await s.dispatch();
      assert.deepEqual(s.starts, [ELIGIBLE], `#${ELIGIBLE} takes the free slot`);
      const { runId, error, issueRefresh } = s.stored(STOPPED);
      assert.deepEqual([runId, error, issueRefresh.state], [null, null, refresh.state], 'the stopped item still waits for the owner');
      assert.equal(s.turns.length, 0, 'no model call');
    });
  }
}

for (const numbers of BOTH) {
  test(`#1036 stage 163, #${numbers.join(' before #')}: #${ELIGIBLE} goes on to its refinement, asked once; the next item waits for it with the reason, until it ends`, async (t) => {
    const s = await setup(t, [...numbers, 640], FAILED, { labels: { [ELIGIBLE]: ['refine-on-pull'] } });
    await s.dispatch();
    await s.until(() => s.turns.length === 1, 'the refinement asks the model');
    await Promise.all([s.dispatch(), s.dispatch(), s.stillCheck()]);
    const held = s.shown(640);
    assert.deepEqual([s.stored(ELIGIBLE).issueRefresh.state, s.turns.length, s.starts, s.state()], ['refreshing', 1, [], 'running']);
    assert.deepEqual([held.waitReason, held.waitFiles], [`waits for #${ELIGIBLE}: same file shared.js`, { waitsFor: ELIGIBLE, files: [{ path: SHARED }] }]);

    s.turns[0](new Error('The model is not available.'));
    await s.until(() => s.starts.length === 1, 'the failed refinement lets the next item start');
    await s.dispatch();
    assert.deepEqual([s.starts, s.stored(ELIGIBLE).issueRefresh.state, s.turns.length], [[640], 'failed', 1], 'a failed refinement is not retried by itself');
  });
}

test('#1036 repeated and overlapping dispatches start the eligible item once and leave the stopped one as it is', async (t) => {
  const s = await setup(t, [STOPPED, ELIGIBLE], FAILED);
  const before = s.stored(STOPPED).issueRefresh;
  await Promise.all([s.dispatch(), s.dispatch(), s.stillCheck()]);
  await s.dispatch();
  await s.stillCheck();
  assert.deepEqual([s.starts, s.turns.length, s.stored(STOPPED).issueRefresh], [[ELIGIBLE], 0, before]);
});

test('#1036 with every slot in use, or the Roadmap paused, nothing starts', async (t) => {
  const s = await setup(t, [STOPPED, ELIGIBLE], FAILED);
  s.slots.limit = 0;
  await s.dispatch();
  assert.deepEqual([s.starts, s.state()], [[], 'running']);
  s.slots.limit = 3;
  s.pause();
  await s.dispatch();
  assert.deepEqual([s.starts, s.state()], [[], 'paused']);
});

const ACTIONS = [[FAILED, 'refresh_retry'], [FAILED, 'refresh_as_is'], [QUESTION, 'refresh_answer', 'The week\'s']];
for (const [refresh, action, answer] of ACTIONS) {
  test(`#1036 ${action} before the other item starts: the unblocked item starts first and the other waits for it`, async (t) => {
    const s = await setup(t, [STOPPED, ELIGIBLE], refresh);
    s.slots.limit = 0;
    await s.dispatch();
    s.slots.limit = 3;
    await s.act(action, answer);
    assert.deepEqual([s.starts, s.shown(ELIGIBLE).waitReason], [[STOPPED], WAITS]);
  });

  test(`#1036 ${action} while the other item runs: the unblocked item waits with the reason, then starts by itself`, async (t) => {
    const s = await setup(t, [STOPPED, ELIGIBLE], refresh);
    await s.dispatch();
    await s.act(action, answer);
    assert.deepEqual([s.starts, s.shown(STOPPED).waitReason], [[ELIGIBLE], `waits for #${ELIGIBLE}: same file shared.js`]);
    s.finish(ELIGIBLE);
    await s.dispatch();
    assert.deepEqual(s.starts, [ELIGIBLE, STOPPED]);
  });
}

test('#1036 a stopped item whose issue was closed on the platform is read and skipped', async (t) => {
  const s = await setup(t, [STOPPED, ELIGIBLE], FAILED);
  s.closed.add(STOPPED);
  await s.dispatch();
  assert.deepEqual([s.stored(STOPPED).status, s.starts], ['skipped', [ELIGIBLE]]);
});

for (const base of [true, false]) {
  test(`#1036 a group whose failed issue was closed since the sync starts, and the other item, selected with it, does not start beside it${base ? '' : ' (no base to check)'}`, async (t) => {
    const s = await setup(t, [STOPPED, ELIGIBLE], FAILED, { grouped: [627], base });
    s.closed.add(STOPPED);
    await s.dispatch();
    assert.deepEqual([s.starts, s.stored(ELIGIBLE).runId], [[627], null]);
  });
}
