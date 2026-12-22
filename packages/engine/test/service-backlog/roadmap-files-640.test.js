// #640 the roadmap service checks every planned item's expected files against the project's main branch after a merge
// and once more right before a start, rebuilds the order, and only then starts items. Acceptance test, written before
// the code.
// Seams: the area built from a small ctx, as roadmap-slots-381.test.js, over a project whose folder is a real git
// repository; dispatchRoadmaps (what follows every merge and precedes every start) and roadmapView (the screen).
// ctx.startWorkflowRun is a stub at the run boundary: it only records the run on disk as one at work (events.jsonl with
// its worktree.ready, owner.json), so the item reads as running; no workflow ever runs.
// The interface this test assumes: item.fileMap = { files, changes, review } on the stored and the shown roadmap;
// `fileOrder` ({ waits, changes, clashes }) and `freeLane` ({ offers, why }) on the shown one; a roadmap still `planned` is checked too and starts nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { commit, git, scratch } = require('../worktree-helpers');
const { claimRun } = require('../../domains/run/run-owner');
const roadmaps = require('../../domains/roadmap/roadmap');
const { ISSUE_WORKFLOW, makeService, roadmapIssue, roadmapProject } = require('../service/helpers');

const text = (name) => `${Array.from({ length: 40 }, (_, n) => `${name} line ${n}: ${name.length * 31 + n * 7}`).join('\n')}\n`;
const expected = (...lines) => `## Expected files\n${lines.map((l) => `- ${l}: change it`).join('\n')}\n`;

/**
 * One workspace and its roadmap area, where `add` puts projects: each a git folder with one stage, issue n + 1
 * expecting `lists[n]` (the lines of its `## Expected files`). Each project has its own slots, starts and worktrees.
 */
async function workspace(t) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  fs.writeFileSync(path.join(ws.workflows, 'fixture-issue.yaml'), ISSUE_WORKFLOW);
  const projects = new Map(); // project id -> { repo, starts, env, worktrees }

  // a run at work in a worktree of the repository, as the engine records it
  const recordRun = (projectId, runId) => {
    const { repo } = projects.get(projectId);
    const runDir = path.join(ws.runs, runId);
    const owner = claimRun(runDir);
    t.after(() => owner.release());
    const dir = path.join(ws.root, `wt-${runId}`);
    git(repo, 'worktree', 'add', '-q', '-b', `run/${runId}`, dir, 'main');
    const ts = new Date().toISOString();
    fs.writeFileSync(path.join(runDir, 'events.jsonl'), [
      { ts, type: 'workflow.started', workflow: 'fixture-issue', file: 'fixture-issue.yaml', mock: true, project_id: projectId, inputs: {} },
      { ts, type: 'worktree.ready', dir, work_dir: dir, repo, base: 'main', ref: 'main', commit: git(repo, 'rev-parse', 'main'), reused: false, recreated: false },
    ].map((e) => `${JSON.stringify(e)}\n`).join(''));
    return dir;
  };
  const area = require('../../service/areas/roadmap')({
    ws,
    active: new Map(),
    slotProblem: ({ projectId }) => {
      const { starts, env } = projects.get(projectId);
      return starts.length < env.slots ? '' : `All ${env.slots} slots are in use`;
    },
    memoryHold: async () => '',
    budgetBlock: () => null,
    refillRoadmap: () => {},
    roadmapRelease: async () => false,
    appUpdateEvent: () => false,
    localRunTarget: () => null,
    runAlive: () => false,
    projectWorkflowFile: (id, file) => path.join(ws.workflows, file),
    notify: () => {},
    events: { emit: () => {} },
    withPrState: (pr) => ({ ...pr, state: 'open' }),
    refreshPr: async (pr) => ({ ...pr, state: 'open' }),
    startWorkflowRun: async ({ projectId, issues: [{ number }] }) => {
      const p = projects.get(projectId);
      const runId = `20261211-130000-files640-${p.tag}-${number}`;
      p.starts.push(number);
      p.worktrees.set(number, recordRun(projectId, runId));
      p.env.onStart?.(number);
      return { runId };
    },
  });

  // `files`: names, or [name, content]; an entry of `lists` that is a text is the issue's whole body
  async function add(lists, { files, state = 'running', tag = 'p' }) {
    const p = await roadmapProject(api, ws, t, [], `files-640-${tag}`);
    const repo = p.folder;
    git(repo, 'init', '-q');
    for (const [f, content] of files.map((x) => (Array.isArray(x) ? x : [x, text(x)]))) {
      fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
      commit(repo, f, content);
    }
    const issues = lists.map((lines, n) => ({ ...roadmapIssue(n + 1), body: typeof lines === 'string' ? lines : expected(...lines) }));
    const cacheFile = path.join(ws.backlog, `${p.id}.json`);
    fs.writeFileSync(cacheFile, JSON.stringify({ projectId: p.id, platform: 'github', repo: 'https://github.com/o/r', issues }));
    roadmaps.saveStages(ws.backlog, p.id, [
      { items: issues.map((i) => ({ workflow: 'fixture-issue.yaml', number: i.number, mock: true, inputs: { mode: 'local' } })) },
    ], { issues });
    if (state === 'running') roadmaps.setState(ws.backlog, p.id, 'running', { simulated: true, stage: null });
    const starts = [];
    /** @type {{ slots: number, onStart?: (number: number) => void }} */
    const env = { slots: 9 }; // how many runs of this project may start; what happens while one starts
    const worktrees = new Map(); // issue number -> its run's worktree
    projects.set(p.id, { tag, repo, starts, env, worktrees });
    return {
      id: p.id, ws, area, repo, starts, env, worktrees,
      dispatch: () => area.dispatchRoadmaps({ readPrs: false }),
      view: () => area.roadmapView(p.id),
      shown: (number) => area.roadmapView(p.id).stages[0].items.find((x) => x.number === number),
      stored: () => roadmaps.readRoadmap(ws.backlog, p.id).stages[0].items,
      storedOrder: () => roadmaps.readRoadmap(ws.backlog, p.id).fileOrder,
      edit: (fn) => roadmaps.updateRoadmap(ws.backlog, p.id, fn),
      cached: () => JSON.parse(fs.readFileSync(cacheFile, 'utf8')).issues,
      cache: (list) => fs.writeFileSync(cacheFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cacheFile, 'utf8')), issues: list })),
    };
  }
  return { add };
}

/** A workspace with one project (see workspace). */
async function setup(t, lists, options) {
  return (await workspace(t)).add(lists, options);
}

function rename(repo, from, to) {
  git(repo, 'mv', from, to);
  git(repo, 'commit', '-q', '-m', `${from} -> ${to}`);
}
function remove(repo, file) {
  git(repo, 'rm', '-q', file);
  git(repo, 'commit', '-q', '-m', `delete ${file}`);
}

test('#640 a roadmap not started yet: a file renamed on main shows its new path, the issue\'s text stays, nothing starts', async (t) => {
  const s = await setup(t, [['`src/old.js`']], { files: ['src/old.js'], state: 'planned' });
  rename(s.repo, 'src/old.js', 'src/new.js');
  await s.dispatch();
  assert.deepEqual(s.shown(1).fileMap, { files: ['src/new.js'], changes: [{ kind: 'moved', from: 'src/old.js', to: ['src/new.js'] }], review: [] });
  const body = '## Expected files\n- `src/old.js`: change it\n';
  assert.deepEqual([s.stored()[0].body, s.cached()[0].body, s.starts], [body, body, []]);
});

test('#640 two items that share a file only since a merge between two dispatches: the first starts, the second waits for it', async (t) => {
  const s = await setup(t, [['`src/old.js`'], ['`src/new.js` (new)']], { files: ['src/old.js'] });
  s.env.slots = 0;
  await s.dispatch();
  rename(s.repo, 'src/old.js', 'src/new.js');
  s.env.slots = 9;
  await s.dispatch();
  assert.deepEqual([s.starts, s.shown(1).status, s.shown(2).waitReason], [[1], 'running', 'waits for #1: same file new.js']);
});

test('#640 right before a start, an item whose file is gone from main does not start beside another, and says why', async (t) => {
  const s = await setup(t, [['`src/a.js`'], ['`src/lost.js`']], { files: ['src/a.js', 'src/lost.js'] });
  s.env.slots = 0;
  await s.dispatch();
  remove(s.repo, 'src/lost.js');
  s.env.slots = 9;
  await s.dispatch();
  const { waitReason = '', fileMap } = s.shown(2);
  assert.deepEqual([s.starts, fileMap?.review, waitReason.includes('files to review'), waitReason.includes('lost.js')], [[1], ['src/lost.js'], true, true]);
});

test('#967 a stored map with a description\'s path to review is computed again by a new engine\'s first dispatch: the item starts beside another', async (t) => {
  const s = await setup(t, [['`src/a.js`'], ['`src/b.js`: when an entry of `accounts/runs.json` goes']], { files: ['src/a.js', 'src/b.js'] });
  const entry = 'accounts/runs.json';
  const stale = { files: ['src/b.js'], changes: [{ kind: 'gone', from: entry, to: [] }], review: [entry] };
  s.edit((r) => ({ ...r, stages: r.stages.map((x) => ({ ...x, items: x.items.map((i) => (i.number === 2 ? { ...i, fileMap: stale } : i)) })) }));
  await s.dispatch();
  assert.deepEqual([s.starts, s.stored()[1].fileMap], [[1, 2], { files: ['src/b.js'], changes: [], review: [] }]);
});

test('#640 after a merge the roadmap shows what changed in its order, still there after a dispatch with nothing new on main', async (t) => {
  const s = await setup(t, [['`src/old.js`'], ['`src/new.js` (new)']], { files: ['src/old.js'], state: 'planned' });
  await s.dispatch();
  const before = s.view().fileOrder?.waits;
  rename(s.repo, 'src/old.js', 'src/new.js');
  await s.dispatch();
  await s.dispatch();
  const { waits = [], changes = [] } = s.view().fileOrder || {};
  assert.deepEqual(
    [before, waits.map((w) => [w.number, w.waitsFor]), changes.map((c) => [c.number, c.waitsFor, c.change])],
    [[], [[2, 1]], [[2, 1, 'added']]],
  );
});

test('#640 while an item waits, the roadmap offers a small backlog issue that meets nothing at work, and does not start it', async (t) => {
  const s = await setup(t, [['`src/a.js`'], ['`src/a.js`']], { files: ['src/a.js', 'src/small.js'] });
  const small = { ...roadmapIssue(9), labels: ['complexity:1'], body: expected('`src/small.js`') };
  s.cache([...s.cached(), small]);
  await s.dispatch();
  const offers = s.view().freeLane?.offers.map((o) => o.number);
  assert.deepEqual([s.starts, offers], [[1], [9]]);
});

test('#640 two projects with roadmaps: what a running item of each changed still holds its project\'s next item after a dispatch of both', async (t) => {
  const w = await workspace(t);
  const both = [];
  for (const tag of ['one', 'two']) both.push(await w.add([['`src/a.js`'], ['`src/x.js`']], { files: ['src/a.js', 'src/x.js'], tag }));
  for (const s of both) s.env.slots = 1;
  await both[0].dispatch();
  for (const s of both) commit(s.worktrees.get(1), 'src/x.js', 'changed by the run\n');
  for (const s of both) s.env.slots = 9;
  await both[0].dispatch();
  await both[0].dispatch();
  assert.deepEqual(both.map((s) => [s.starts, s.shown(2).waitReason]), [
    [[1], 'waits for #1: same file x.js'],
    [[1], 'waits for #1: same file x.js'],
  ]);
});

test('#640 a file two items share renamed on main: the stored wait names the new file, what changed last time stays', async (t) => {
  const s = await setup(t, [['`src/old.js`'], ['`src/old.js`']], { files: ['src/old.js'], state: 'planned' });
  await s.dispatch();
  const earlier = [{ number: 2, waitsFor: 1, change: 'added', reason: 'waits for #1: same file old.js' }];
  s.edit((r) => ({ ...r, fileOrder: { ...r.fileOrder, changes: earlier } }));
  rename(s.repo, 'src/old.js', 'src/new.js');
  await s.dispatch();
  const { waits = [], changes } = s.storedOrder() || {};
  assert.deepEqual(
    [waits.map((x) => [x.number, x.waitsFor, x.files, x.reason]), changes],
    [[[2, 1, ['src/new.js'], 'waits for #1: same file new.js']], earlier],
  );
});

// ---- the Product Owner's answer for a split folder: service/roadmap-files.js built alone, the model call
// (domains/po/po-split-files.js askSplitFiles) replaced at the module boundary. The service is told
// it is not in a simulation; CRAFTORIO_SIMULATION_ONLY stays set, so a provider still refuses any real call
function splitHomeRepo(t) {
  const repo = scratch(t, 'canonical');
  git(repo, 'init', '-q');
  fs.mkdirSync(path.join(repo, 'src/home'), { recursive: true });
  for (const f of ['chat.js', 'agents.js', 'board.js', 'cards.js']) commit(repo, `src/home/${f}`, text(f));
  for (const d of ['src/ai', 'src/build']) fs.mkdirSync(path.join(repo, d), { recursive: true });
  for (const f of ['chat.js', 'agents.js']) git(repo, 'mv', `src/home/${f}`, `src/ai/${f}`);
  for (const f of ['board.js', 'cards.js']) git(repo, 'mv', `src/home/${f}`, `src/build/${f}`);
  git(repo, 'commit', '-q', '-m', 'split home');
  return repo;
}

/** Two planned real items that list src/home/: #1 (a group with #2) and #3; `answer(issueNumbers)` is the PO's. */
function splitSetup(t, answer) {
  const repo = splitHomeRepo(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roadmap-files-640-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const issue = (number, body) => ({ number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, body, pullRequests: [] });
  const home = expected('`src/home/`');
  const issues = [issue(1, home), issue(2, 'The chat side of the home.'), issue(3, home)];
  roadmaps.saveStages(dir, 'proj', [{ items: [1, 3].map((number) => ({ workflow: 'feature.yaml', number, mock: false, inputs: { mode: 'local' } })) }], { issues });
  roadmaps.updateRoadmap(dir, 'proj', (r) => ({ ...r, stages: r.stages.map((s) => ({ ...s, items: s.items.map((x) => (x.number === 1 ? { ...x, issues: [issues[0], issues[1]] } : x)) })) }));

  const simulation = require('../../engine/simulation');
  const po = require('../../domains/po/po-split-files');
  const real = { simulationOnly: simulation.simulationOnly, askSplitFiles: po.askSplitFiles };
  t.after(() => {
    simulation.simulationOnly = real.simulationOnly;
    po.askSplitFiles = real.askSplitFiles;
  });
  simulation.simulationOnly = () => false;
  const asked = [];
  po.askSplitFiles = async ({ path: entry, candidates, issues: of }) => {
    const numbers = of.map((i) => i.number);
    asked.push({ path: entry, candidates: [...candidates].sort(), numbers, bodies: of.map((i) => i.body) });
    return answer(numbers);
  };
  let redispatched = 0;
  const build = () => require('../../service/roadmap-files')({ ws: { backlog: dir }, productOwnerAgentOptions: () => ({}) }, {
    readProject: () => ({ folder: repo }),
    runEvents: () => [],
    redispatch: () => { redispatched += 1; },
  });
  const mapOf = (number) => roadmaps.readRoadmap(dir, 'proj').stages[0].items.find((x) => x.number === number).fileMap;
  // the questions run in the background: wait until each has been answered and the roadmap dispatched again
  const answered = async (n) => {
    for (let i = 0; i < 200 && redispatched < n; i++) await new Promise((r) => setImmediate(r));
    assert.equal(redispatched, n, `${n} answers`);
  };
  return { asked, build, mapOf, answered };
}

test('#640 two items listing the same split folder: each is asked with the text of all its issues, each keeps its own answer', async (t) => {
  const s = splitSetup(t, (numbers) => (numbers.includes(1) ? ['src/ai/'] : ['src/build/']));
  const files = s.build();
  await files.checkRoadmap('proj', () => null);
  await s.answered(2);
  await files.checkRoadmap('proj', () => null);
  const asked = [...s.asked].sort((a, b) => a.numbers[0] - b.numbers[0]);
  assert.deepEqual(asked.map((q) => [q.path, q.candidates, q.numbers]), [
    ['src/home/', ['src/ai/', 'src/build/'], [1, 2]],
    ['src/home/', ['src/ai/', 'src/build/'], [3]],
  ]);
  assert.equal(asked[0].bodies[1], 'The chat side of the home.');
  assert.deepEqual([s.mapOf(1).files, s.mapOf(1).review, s.mapOf(3).files, s.mapOf(3).review], [['src/ai/'], [], ['src/build/'], []]);
});

test('#640 a split folder\'s answer stored in the item\'s map is used again after a restart, with no new question', async (t) => {
  const s = splitSetup(t, (numbers) => (numbers.includes(1) ? ['src/ai/'] : ['src/build/']));
  const first = s.build();
  await first.checkRoadmap('proj', () => null);
  await s.answered(2);
  await first.checkRoadmap('proj', () => null);
  const kept = [s.mapOf(1), s.mapOf(3)];
  const restarted = s.build(); // a new service: nothing in memory
  await restarted.checkRoadmap('proj', () => null);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([s.asked.length, s.mapOf(1), s.mapOf(3)], [2, ...kept]);
  assert.deepEqual([kept[0].files, kept[1].files], [['src/ai/'], ['src/build/']]);
});

test('#640 an item waits for a running one that committed a change to its file, though no list says so', async (t) => {
  const s = await setup(t, [['`src/a.js`'], ['`src/x.js`']], { files: ['src/a.js', 'src/x.js'] });
  s.env.slots = 1;
  await s.dispatch();
  commit(s.worktrees.get(1), 'src/x.js', 'changed by the run\n');
  s.env.slots = 9;
  await s.dispatch();
  assert.deepEqual([s.starts, s.shown(2).waitReason], [[1], 'waits for #1: same file x.js']);
});

// ---- #618 two items on one translation catalog, each with its own keys
const EN = 'i18n/en.json';
const catalogText = (keys) => `${JSON.stringify(keys, null, 2)}\n`;
const BASE = { 'a.first': 'First', 'b.one': 'One', 'c.two': 'Two', 'd.three': 'Three', 'e.four': 'Four', 'f.five': 'Five', 'z.last': 'Last' };
const keysBody = (...keys) => `## Expected files\n- \`${EN}\`${keys.length ? `: keys ${keys.map((k) => `\`${k}\``).join(', ')}` : ': texts'}\n`;
const catalogSetup = (t, bodies, options = {}) => setup(t, bodies, { files: [[EN, catalogText(BASE)]], ...options });
const whysOf = (item) => item.waitFiles?.files.map((f) => f.why);

test('#618 two items with disjoint keys of one catalog start together; with none declared the second waits and says so', async (t) => {
  const s = await catalogSetup(t, [keysBody('a.new'), keysBody('z.new'), keysBody()]);
  await s.dispatch();
  assert.deepEqual([s.starts, s.shown(3).waitReason, whysOf(s.shown(3))], [[1, 2], 'waits for #1: same file en.json', ['keys_missing']]);
  assert.deepEqual(s.storedOrder().waits.map((w) => [w.number, w.waitsFor]), [[3, 1], [3, 2]]);
});

// #1 runs and wrote `content` to its catalog, uncommitted (null: deleted), then a slot frees up for #2
async function afterChange(t, content) {
  const s = await catalogSetup(t, [keysBody('a.new'), keysBody('z.new')]);
  s.env.slots = 1;
  await s.dispatch();
  const file = path.join(s.worktrees.get(1), EN);
  if (content === null) fs.rmSync(file); else fs.writeFileSync(file, content);
  s.env.slots = 9;
  await s.dispatch();
  return s;
}

test('#618 a running item that changed only the keys it declares holds nobody, its changes committed or not', async (t) => {
  const s = await afterChange(t, catalogText({ ...BASE, 'a.new': 'New' }));
  assert.deepEqual(s.starts, [1, 2]);
});

test('#618 a running item that changed a key it does not declare holds the next one; nothing of it is stored', async (t) => {
  const s = await afterChange(t, catalogText({ ...BASE, 'a.new': 'New', 'c.two': 'Changed' }));
  assert.deepEqual([s.starts, whysOf(s.shown(2)), s.stored().some((x) => 'changedKeys' in x || 'waitFiles' in x)], [[1], ['keys_undeclared'], false]);
});

test('#618 a running item\'s catalog that is no valid JSON, or is gone, holds the next one', async (t) => {
  for (const content of ['{ "a.first": ', null]) {
    const s = await afterChange(t, content);
    assert.deepEqual([s.starts, whysOf(s.shown(2))], [[1], ['keys_undeclared']], String(content));
  }
});

test('#618 right before a start the issue is read again: keys that now overlap hold the item, as the card shows', async (t) => {
  const s = await catalogSetup(t, [keysBody('a.new'), keysBody('z.new')]);
  s.env.slots = 1;
  await s.dispatch();
  s.env.slots = 9;
  // the backlog holds a newer text than the roadmap's copy: only the start reads it
  s.cache(s.cached().map((i) => (i.number === 2 ? { ...i, body: keysBody('a') } : i)));
  await s.dispatch();
  assert.deepEqual([s.starts, s.stored()[1].body, s.shown(2).waitReason, whysOf(s.shown(2))], [[1], keysBody('a'), 'waits for #1: same file en.json', ['keys_overlap']]);
});

// ---- #1035 evidence that no longer matches the run or the issue holds, with no model call
/** The Product Owner's questions (the only model calls of the file check) replaced; returns how many were asked. */
function modelCalls(t) {
  let calls = 0;
  const refuse = async () => { calls += 1; throw new Error('no model call is expected'); };
  t.mock.method(require('../../domains/po/po-split-files'), 'askSplitFiles', refuse);
  t.mock.method(require('../../domains/po/po-item-files'), 'askItemFiles', refuse);
  return () => calls;
}
const OWN_KEY = { ...BASE, 'a.new': 'New' }; // what #1 declares
const OTHER_KEY = { ...OWN_KEY, 'c.two': 'Changed' }; // and a key it does not
const undeclared = [{ path: EN, verdict: 'unknown', reason: 'keys_undeclared' }];

test('#1035 a running item\'s worktree removed after its keys were read: its evidence is stale, the next item waits', async (t) => {
  const calls = modelCalls(t);
  const s = await catalogSetup(t, [keysBody('a.new'), keysBody('z.new')]);
  s.env.slots = 1;
  await s.dispatch();
  fs.writeFileSync(path.join(s.worktrees.get(1), EN), catalogText(OWN_KEY));
  await s.dispatch();
  assert.equal(s.shown(2).waitReason, undefined, 'its declared keys, as read: nothing holds');
  fs.rmSync(s.worktrees.get(1), { recursive: true, force: true });
  s.env.slots = 9;
  await s.dispatch();
  assert.deepEqual([s.starts, s.shown(2).waitReason, whysOf(s.shown(2)), calls()], [[1], 'waits for #1: same file en.json', ['keys_undeclared'], 0]);
});

test('#1035 a running item changes a key it does not declare while the dispatch starts another: the last check holds the next one, as the card shows', async (t) => {
  const calls = modelCalls(t);
  const s = await setup(t, [keysBody('a.new'), ['`src/b.js`'], keysBody('z.new')], { files: [[EN, catalogText(BASE)], 'src/b.js'] });
  s.env.slots = 1;
  await s.dispatch();
  s.env.slots = 9;
  s.env.onStart = (number) => { if (number === 2) fs.writeFileSync(path.join(s.worktrees.get(1), EN), catalogText(OTHER_KEY)); };
  await s.dispatch();
  assert.deepEqual([s.starts, whysOf(s.shown(3)), calls()], [[1, 2], ['keys_undeclared'], 0]);
});

test('#1035 an item started in this same dispatch changes a key it does not declare: the last check holds the next one', async (t) => {
  const calls = modelCalls(t);
  const s = await setup(t, [keysBody('a.new'), ['`src/b.js`'], keysBody('z.new')], { files: [[EN, catalogText(BASE)], 'src/b.js'] });
  s.env.onStart = (number) => { if (number === 2) fs.writeFileSync(path.join(s.worktrees.get(1), EN), catalogText(OTHER_KEY)); };
  await s.dispatch();
  assert.deepEqual([s.starts, whysOf(s.shown(3)), calls()], [[1, 2], ['keys_undeclared'], 0]);
});

test('#1035 the stored order keeps the verdict of a changed undeclared key, never the keys of the run\'s diff nor an override', async (t) => {
  const s = await afterChange(t, catalogText(OTHER_KEY));
  assert.deepEqual(s.storedOrder().waits.map((w) => [w.number, w.waitsFor, w.files, w.overlaps]), [[2, 1, [EN], undeclared]]);
  assert.deepEqual([JSON.stringify(s.storedOrder()).includes('c.two'), s.stored().some((x) => 'allowSharedFiles' in x)], [false, false]);
});

test('#1035 the screen shows what the last dispatch read: a key changed since then shows only after the next one', async (t) => {
  const s = await catalogSetup(t, [keysBody('a.new'), keysBody('z.new')]);
  s.env.slots = 1;
  await s.dispatch();
  fs.writeFileSync(path.join(s.worktrees.get(1), EN), catalogText(OTHER_KEY));
  const drawn = whysOf(s.shown(2));
  await s.dispatch();
  assert.deepEqual([drawn, whysOf(s.shown(2))], [undefined, ['keys_undeclared']]);
});

/** service/roadmap-files.js alone, for a real item (a question could be asked), in a project with `folder`. */
function lastCheck(t, { folder, events = [] }) {
  const backlogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'roadmap-files-1035-'));
  t.after(() => fs.rmSync(backlogDir, { recursive: true, force: true }));
  t.mock.method(require('../../engine/simulation'), 'simulationOnly', () => false);
  return require('../../service/roadmap-files')({ ws: { backlog: backlogDir }, productOwnerAgentOptions: () => ({}) }, {
    readProject: () => ({ folder }),
    runEvents: () => events,
    redispatch: () => {},
  });
}
const itemOf = (number, body, extra = {}) => ({ id: `i${number}`, number, mock: false, issues: [{ number, body }], ...extra });
const atWork = (body) => itemOf(1, body, { status: 'running', runId: 'run-1' });

test('#1035 with no base to read, the stored files and the issue\'s text just read are both compared: either one holds', async (t) => {
  const calls = modelCalls(t);
  const files = lastCheck(t, { folder: path.join(os.tmpdir(), 'no-such-project-1035') });
  const holdOf = (text, stored) => files.startHold('proj', itemOf(2, expected(`\`${text}\``), { fileMap: { files: [stored], changes: [], review: [] } }), [atWork(expected('`src/a.js`'))]);
  const why = 'waits for #1: same file a.js';
  assert.deepEqual(
    [await holdOf('src/a.js', 'src/b.js'), await holdOf('src/b.js', 'src/a.js'), await holdOf('src/b.js', 'src/b.js'), calls()],
    [why, why, '', 0],
  );
});

test('#1035 a running item whose worktree is not ready yet counts with the keys it declares', async (t) => {
  const repo = scratch(t, 'canonical');
  git(repo, 'init', '-q');
  fs.mkdirSync(path.join(repo, path.dirname(EN)), { recursive: true });
  commit(repo, EN, catalogText(BASE));
  const files = lastCheck(t, { folder: repo });
  const holdOf = (...keys) => files.startHold('proj', itemOf(2, keysBody(...keys)), [atWork(keysBody('a.new'))]);
  assert.deepEqual([await holdOf('z.new'), await holdOf('a.new')], ['', 'waits for #1: same file en.json']);
});

test('#1035 a running item whose worktree becomes ready between two checks: the second one reads what it changed', async (t) => {
  const repo = scratch(t, 'canonical');
  git(repo, 'init', '-q');
  fs.mkdirSync(path.join(repo, path.dirname(EN)), { recursive: true });
  commit(repo, EN, catalogText(BASE));
  const base = git(repo, 'rev-parse', 'HEAD');
  const events = [];
  const files = lastCheck(t, { folder: repo, events });
  const hold = () => files.startHold('proj', itemOf(2, keysBody('z.new')), [atWork(keysBody('a.new'))]);
  const before = await hold();
  const dir = path.join(scratch(t, 'canonical'), 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'run/late', dir);
  fs.writeFileSync(path.join(dir, EN), catalogText(OTHER_KEY));
  events.push({ type: 'worktree.ready', dir, commit: base });
  assert.deepEqual([before, await hold()], ['', 'waits for #1: same file en.json']);
});

/** backlog:sync of the project of `s`, its platform answering `issues`; counts the dispatches it asks for. */
function syncOf(t, s) {
  const backlog = require('../../domains/backlog/backlog');
  const projects = require('../../domains/project/projects');
  projects.updateProject(s.ws.projects, s.id, { repo: 'https://github.com/o/r' });
  const real = backlog.syncBacklog;
  t.after(() => { backlog.syncBacklog = real; });
  const platform = { issues: [] };
  // the platform's CLI at the module boundary: the read and the refresh of the planned copies are the real ones
  const exec = async (cli, args) => (args[0] === 'issue' && args[1] === 'list' ? JSON.stringify(platform.issues) : '[]');
  backlog.syncBacklog = (options) => real({ ...options, exec });
  let asked = 0;
  const channels = require('../../service/channels/backlog')({
    ws: s.ws,
    withIssueRuns: (data) => data,
    refreshLocal: async () => null,
    syncWaitingPrs: async (id, options) => { asked += options?.changed ? 1 : 0; await s.area.syncWaitingPrs(id, options); },
  });
  const { fn } = channels.find((c) => c.channel === 'backlog:sync');
  return {
    asked: () => asked,
    sync: async (bodies) => {
      platform.issues = bodies.map((body, n) => ({ number: n + 1, title: `Issue ${n + 1}`, state: 'OPEN', url: `https://github.com/o/r/issues/${n + 1}`, body, author: { login: 'ana' }, authorAssociation: 'OWNER', labels: [], assignees: [], updatedAt: '2026-12-17T00:00:00Z' }));
      await fn({ projectId: s.id });
    },
  };
}

test('#618 a sync that brings new keys to a planned item refreshes its order and its start; one with the same text asks for nothing', async (t) => {
  const s = await catalogSetup(t, [keysBody('a.new'), keysBody()]);
  await s.dispatch();
  const { asked, sync } = syncOf(t, s);
  await sync([keysBody('a.new'), keysBody()]);
  const same = [asked(), s.starts.length, s.storedOrder().waits.length];
  await sync([keysBody('a.new'), keysBody('z.new')]);
  assert.deepEqual([same, asked(), s.starts, s.storedOrder().waits], [[0, 1, 1], 1, [1, 2], []]);
});

/** What merging both runs' branches into main does to the catalog: its keys, or the files git leaves in conflict. */
function mergeBoth(s, changes) {
  for (const [number, change] of changes.entries()) commit(s.worktrees.get(number + 1), EN, catalogText(change), `item ${number + 1}`);
  const branches = changes.map((_, n) => git(s.worktrees.get(n + 1), 'rev-parse', '--abbrev-ref', 'HEAD'));
  git(s.repo, 'merge', '-q', '--no-edit', branches[0]);
  try { git(s.repo, 'merge', '-q', '--no-edit', branches[1]); } catch { return { conflict: git(s.repo, 'diff', '--name-only', '--diff-filter=U') }; }
  return { keys: JSON.parse(fs.readFileSync(path.join(s.repo, EN), 'utf8')) };
}

test('#618 the branches of two items run together merge with both key sets when the keys are apart; the same line stays a conflict', async (t) => {
  const apart = await catalogSetup(t, [keysBody('a.first'), keysBody('z.last')]);
  await apart.dispatch();
  const merged = mergeBoth(apart, [{ ...BASE, 'a.first': 'One more' }, { ...BASE, 'z.last': 'The end' }]);
  assert.deepEqual([apart.starts, merged], [[1, 2], { keys: { ...BASE, 'a.first': 'One more', 'z.last': 'The end' } }]);

  const same = await catalogSetup(t, [keysBody('z.new'), keysBody('z.other')]);
  await same.dispatch();
  assert.deepEqual([same.starts, mergeBoth(same, [{ ...BASE, 'z.new': 'New' }, { ...BASE, 'z.other': 'Other' }])], [[1, 2], { conflict: EN }]);
});
