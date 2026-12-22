// #956: a rejected refinement stays on the item with its problems and is corrected once, never refined again; after a
// refresh, a correction, a retry or Start as is the platform, the synced backlog, the item's copy and the run's task
// hold one text. Seams: createRefresh's hold (service/issue-refresh.js) between the same two calls advanceRoadmap makes
// (the fresh read and runInputs), the model stubbed at providers.runTurn, gh / glab at issues.execCli. Calls no model.
const simulation = require('../../engine/simulation');
// service/issue-refresh.js takes simulationOnly as it loads: replaced first, so the refresh asks its writer
simulation.simulationOnly = () => false;
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const providers = require('../../engine/providers');
const issuesModule = require('../../domains/backlog/issues');
const backlog = require('../../domains/backlog/backlog');
const local = require('../../domains/backlog/local-backlog');
const maps = require('../../domains/roadmap/roadmap');
const { usageLines } = require('../../domains/po/product-owner');
const { createRefresh, resolve } = require('../../service/issue-refresh');

const SKILLS = path.join(__dirname, '..', '..', '..', '..', 'skills');
const PROJECT = 'demo';
const PRODUCT = '## Product\n\nShow the owner a weekly expense summary.';
const STALE = `${PRODUCT}\n\n## Technical part\n\nUse the old view.\n\n## Assumptions\n\n- Dates stay as saved.\n\n## Depends on\n- #90`;
const technical = (file) => `## Technical part\n\nShare the totals.\n\n## Expected files\n\n- ${file}: the totals\n\n## Tasks\n\n- [ ] Show the week.`;
const GOOD = technical('`src/expenses.js`');
const BAD = technical('`src/missing.js`');
const WORSE = technical('`src/gone.js`');
const same = (text) => String(text || '').replace(/\r\n/g, '\n').trimEnd();

// A project with its git folder, one planned item, the platform (`remote`, or the local backlog) and its synced cache.
// `answers`: the Product Owner's, in order ({ technical } or a function called when the turn starts).
function setup(t, { platform = 'github', numbers = [91], answers = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'issue-correction-956-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'repo');
  const store = path.join(dir, 'backlog');
  fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
  fs.mkdirSync(store);
  const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (file) => {
    fs.writeFileSync(path.join(folder, file), 'fixture');
    git('add', file);
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', file);
  };
  commit('src/expenses.js');

  const turns = [];
  t.mock.method(providers, 'runTurn', async ({ prompt }) => {
    const answer = answers[turns.length];
    turns.push(prompt);
    assert.ok(answer, `an unexpected model call:\n${prompt}`);
    const json = typeof answer === 'function' ? answer() : answer;
    return { text: `\`\`\`json\n${JSON.stringify(json)}\n\`\`\``, usage: { input: 10, output: 5 }, costUsd: 0.1 };
  });

  const isLocal = platform === 'local';
  const url = (n) => `https://${platform}.com/o/r/issues/${n}`;
  const remote = new Map();
  let clock = 0;
  const write = (n, change) => remote.set(n, { ...remote.get(n), ...change, updatedAt: `2026-12-16T10:00:${String(clock += 1).padStart(2, '0')}Z` });
  if (isLocal) for (const n of numbers) local.createLocalIssue(store, PROJECT, { title: `Summary ${n}`, body: STALE, labels: ['refine-on-pull'] });
  else {
    for (const n of numbers) write(n, { title: `Summary ${n}`, body: STALE, labels: ['refine-on-pull'] });
    const issues = numbers.map((n) => ({ number: n, title: `Summary ${n}`, state: 'open', url: url(n), body: STALE, labels: [{ name: 'refine-on-pull', color: null }], updatedAt: remote.get(n).updatedAt }));
    fs.writeFileSync(path.join(store, `${PROJECT}.json`), JSON.stringify({ projectId: PROJECT, platform, issues }));
  }
  // gh and glab as the adapters call them
  const exec = async (cli, args) => {
    const n = Number(args.join(' ').match(/(?:issues\/|issue (?:view|update) )(\d+)/)[1]);
    const i = remote.get(n);
    if (args[1] === 'view') {
      return JSON.stringify(cli === 'gh'
        ? { number: n, title: i.title, state: 'OPEN', labels: i.labels.map((name) => ({ name })), url: url(n), body: i.body, updatedAt: i.updatedAt }
        : { iid: n, title: i.title, state: 'opened', labels: i.labels, web_url: url(n), description: i.body, updated_at: i.updatedAt });
    }
    const file = args.find((a) => a.startsWith('body=@'));
    if (file) write(n, { body: fs.readFileSync(file.slice('body=@'.length), 'utf8') });
    else if (args.includes('--description')) write(n, { body: args[args.indexOf('--description') + 1] });
    else write(n, { labels: i.labels.filter((l) => l !== 'refine-on-pull') });
    return '';
  };
  t.mock.method(issuesModule, 'execCli', exec);

  const read = () => backlog.readBacklog(store, PROJECT);
  const copies = read().issues.map((i) => issuesModule.issueFields(i));
  maps.writeRoadmap(store, PROJECT, { state: 'running', stages: [{ id: 'one', items: [{ id: 'pending', workflow: 'feature.yaml', status: 'planned', ...copies[0], issues: copies }] }] });
  const item = () => maps.findItem(maps.readRoadmap(store, PROJECT), 'pending');
  const project = { folder, repo: isLocal ? null : `https://${platform}.com/o/r`, runDefaults: { base_branch: 'main' } };
  const h = { head: () => git('rev-parse', 'HEAD'), answers, budget: null, commit, item, remote, store, turns, write };

  let ended = () => {};
  h.restart = () => {
    const ctx = {
      ws: { backlog: store },
      productOwnerAgentOptions: () => ({ backlogDir: store, projectId: PROJECT, folder, budget: h.budget, agent: { model: 'claude-opus-5-5' }, skillsDirs: [SKILLS], resolveCommand: () => ({ file: 'claude', args: [] }) }),
    };
    h.hold = createRefresh(ctx, { baseCommit: async () => git('rev-parse', 'HEAD'), runOf: () => null, redispatch: () => ended() });
  };
  h.restart();
  // one pass of the roadmap, as advanceRoadmap: the fresh read, then the hold; the run's task when the item may start
  h.pass = async () => {
    const { issues, warnings } = await backlog.freshIssues({ item: item(), platform, repo: project.repo, cache: read(), fromPlatform: !isLocal, exec });
    maps.refreshCopies(store, PROJECT, issues);
    if (!isLocal) backlog.cacheReadIssues(store, PROJECT, issues);
    const done = new Promise((r) => { ended = r; });
    const calls = turns.length;
    const held = await h.hold({ project, projectId: PROJECT, platform, item: item(), open: issues, roadmap: maps.readRoadmap(store, PROJECT), mock: false, warnings });
    if (held && ['refreshing', 'correcting'].includes(item().issueRefresh?.state)) await done;
    return { held, calls: turns.length - calls, task: held ? null : backlog.runInputs({ ...item(), ...issues[0], issues }, { inputs: { task: { type: 'string' } } }, folder).task };
  };
  h.resolve = (action) => resolve(store, PROJECT, item(), action);
  h.save = (issues = read().issues) => maps.saveStages(store, PROJECT, maps.readRoadmap(store, PROJECT).stages, { issues });
  // every place that holds the text of issue `n`, and the task of the run once it started (null before)
  h.assertOneText = (task, n = item().issues[0].number) => {
    const expected = same(isLocal ? local.readLocalIssues(store, PROJECT).find((i) => i.number === n).body : remote.get(n).body);
    assert.equal(same(read().issues.find((i) => i.number === n).body), expected, 'the synced backlog');
    assert.equal(same(item().issues.find((i) => i.number === n).body), expected, 'the item\'s copy');
    if (task != null) assert.ok(same(task).includes(expected), 'the run\'s task');
    return expected;
  };
  return h;
}

for (const platform of ['github', 'gitlab', 'local']) {
  test(`#956 ${platform}: a correction that passes starts the run with the one text every copy has`, async (t) => {
    const h = setup(t, { platform, answers: [{ technical: BAD }, { technical: GOOD }] });
    assert.equal((await h.pass()).calls, 2);
    assert.equal(h.item().issueRefresh, undefined, 'the proposal is removed with the success');
    assert.match(h.assertOneText(null), /src\/expenses\.js/);
    h.save(); // before the next sync
    h.assertOneText(null);
    const next = await h.pass();
    assert.deepEqual([next.held, next.calls], [false, 0], 'the refreshed issue is fresh');
    h.assertOneText(next.task);
  });
}

test('#956 the correction gets the rejected text and its problems, not the data of a full refinement', async (t) => {
  const h = setup(t, { answers: [{ technical: BAD }, { technical: GOOD }] });
  await h.pass();
  const [full, correction] = h.turns;
  assert.match(full, /weekly expense summary/);
  assert.ok(correction.includes(JSON.stringify(BAD)), 'the previous proposal');
  assert.match(correction, /"rule":"missing","path":"src\/missing\.js","reason":"src\/missing\.js is not on the base/);
  assert.match(correction, /Fix only those problems/);
  assert.doesNotMatch(correction, /weekly expense summary|"dependencies"|inspect the merged dependencies|"decision"/);
  assert.ok(correction.length < full.length / 3, `${correction.length} characters against ${full.length}`);
  assert.equal(usageLines(h.store).length, 2, 'each turn is recorded');
});

test('#956 a second rejection stops after two model calls and keeps the latest proposal, also after a restart and a save', async (t) => {
  const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }] });
  const before = h.remote.get(91);
  await h.pass();
  const kept = h.item().issueRefresh;
  assert.equal(kept.state, 'failed');
  assert.equal(kept.proposal, WORSE);
  assert.deepEqual(kept.problems, [{ rule: 'missing', path: 'src/gone.js' }]);
  assert.match(kept.sha, /^[a-f0-9]{40}$/);
  assert.match(kept.error, /src\/gone\.js/);
  assert.deepEqual(h.remote.get(91), before, 'the issue on the platform does not change');

  h.restart();
  h.save();
  assert.deepEqual(await h.pass(), { held: true, calls: 0, task: null });
  assert.deepEqual(h.item().issueRefresh, kept);
  assert.equal(h.turns.length, 2);
});

test('#956 Retry refinement corrects the latest proposal in one turn', async (t) => {
  const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }, { technical: GOOD }] });
  await h.pass();
  h.resolve('refresh_retry');
  h.restart();
  assert.equal((await h.pass()).calls, 1);
  assert.ok(h.turns[2].includes(JSON.stringify(WORSE)));
  const next = await h.pass();
  assert.equal(next.held, false);
  h.assertOneText(next.task);
});

test('#956 a retry rejected again asks nothing more by itself', async (t) => {
  const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }, { technical: BAD }] });
  await h.pass();
  h.resolve('refresh_retry');
  assert.equal((await h.pass()).calls, 1);
  assert.equal(h.item().issueRefresh.proposal, BAD);
  assert.equal((await h.pass()).calls, 0);
});

test('#956 an engine that stopped during the correction goes on with the correction', async (t) => {
  const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }, { technical: GOOD }] });
  await h.pass();
  maps.updateRoadmap(h.store, PROJECT, (r) => { Object.assign(maps.findItem(r, 'pending').issueRefresh, { state: 'correcting' }); return r; });
  h.restart();
  assert.equal((await h.pass()).calls, 1);
  assert.match(h.turns[2], /Fix only those problems/);
});

for (const platform of ['github', 'gitlab', 'local']) {
  test(`${platform}: a merge during a valid refinement keeps the checked commit and costs no extra turn`, async (t) => {
    const h = setup(t, { platform });
    const checked = h.head();
    h.answers.push(() => { h.commit('src/other.js'); return { technical: GOOD }; });
    assert.equal((await h.pass()).calls, 1);
    assert.notEqual(h.head(), checked);
    assert.equal(h.item().issueRefresh, undefined);
    assert.ok(h.assertOneText(null).includes('(main ' + checked + ')'));
    h.restart();
    const next = await h.pass();
    assert.equal(next.held, false);
    assert.equal(next.calls, 0);
    h.assertOneText(next.task);
  });
}

test('a concurrent edit still wins when the base also moves during a valid refinement', async (t) => {
  const h = setup(t);
  h.answers.push(() => {
    h.commit('src/other.js');
    h.write(91, { body: 'Edited by the owner' });
    return { technical: GOOD };
  });
  await h.pass();
  assert.match(h.item().issueRefresh.error, /issue changed/);
  assert.equal(h.remote.get(91).body, 'Edited by the owner');
});

const CHANGES = [
  ['base', (h) => h.commit('src/other.js')],
  ['issue', (h) => h.write(91, { body: h.remote.get(91).body.replace('weekly', 'monthly') })],
];
for (const [what, change] of CHANGES) {
  test(`#956 a retry after the ${what} changed runs a full refinement, never the old proposal`, async (t) => {
    const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }, { technical: GOOD }] });
    await h.pass();
    change(h);
    h.resolve('refresh_retry');
    assert.equal((await h.pass()).calls, 1);
    assert.match(h.turns[2], /expense summary/);
    assert.doesNotMatch(h.turns[2], /src\/gone\.js/);
  });

  test(`#956 the ${what} changing before the correction stops it: no turn is paid for`, async (t) => {
    const h = setup(t);
    h.answers.push(() => { change(h); return { technical: BAD }; });
    assert.equal((await h.pass()).calls, 1);
    const { state, proposal, turnError } = h.item().issueRefresh;
    assert.deepEqual([state, proposal], ['failed', BAD]);
    assert.match(turnError, what === 'base' ? /The base moved/ : /The issue changed/);
  });
}

test('#956 a budget reached after the first turn stops the correction and keeps the proposal', async (t) => {
  const h = setup(t);
  h.answers.push(() => { h.budget = { claude: { blockOnLimit: true, limitUsd: 1, usedUsd: 1 } }; return { technical: BAD }; });
  assert.equal((await h.pass()).calls, 1);
  const { state, proposal, problems, turnError } = h.item().issueRefresh;
  assert.deepEqual([state, proposal, problems.length], ['failed', BAD, 1]);
  assert.match(turnError, /budget/);
});

test('#956 a retry while the platform cannot be read keeps the proposal for the next one', async (t) => {
  const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }, { technical: GOOD }] });
  await h.pass();
  h.resolve('refresh_retry');
  const issue = h.remote.get(91);
  h.remote.delete(91); // every read of the platform fails
  assert.deepEqual(await h.pass(), { held: true, calls: 0, task: null });
  assert.equal(h.item().issueRefresh.proposal, WORSE);
  h.remote.set(91, issue);
  h.resolve('refresh_retry');
  assert.equal((await h.pass()).calls, 1);
  assert.match(h.turns[2], /Fix only those problems/);
});

for (const [what, change] of CHANGES) {
  test(`#956 Start as is ends when the ${what} changes`, async (t) => {
    const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }, { technical: GOOD }] });
    await h.pass();
    h.resolve('refresh_as_is');
    change(h);
    assert.deepEqual(await h.pass(), { held: true, calls: 1, task: null });
  });
}

test('#956 after Start as is every copy holds the platform\'s text', async (t) => {
  const h = setup(t, { answers: [{ technical: BAD }, { technical: WORSE }] });
  await h.pass();
  h.resolve('refresh_as_is');
  const { held, calls, task } = await h.pass();
  assert.deepEqual([held, calls], [false, 0]);
  assert.equal(h.assertOneText(task), same(STALE));
  h.save();
  h.assertOneText(task);
});

test('#956 a fresh issue edited on the platform since the sync brings the cache up to date at the start', async (t) => {
  const h = setup(t);
  h.write(91, { body: `${PRODUCT}\n\nNow in two currencies.`, labels: [] });
  const { held, task } = await h.pass();
  assert.equal(held, false);
  h.assertOneText(task);
  h.save();
  assert.match(h.assertOneText(task), /two currencies/);
});

test('#956 a save with a backlog older than the refresh does not bring the old text back', async (t) => {
  const h = setup(t, { answers: [{ technical: GOOD }] });
  const old = structuredClone(backlog.readBacklog(h.store, PROJECT).issues);
  await h.pass();
  h.save(old);
  assert.match(h.assertOneText(null), /src\/expenses\.js/);
});

test('#956 a reference with a newer date and no text takes the backlog\'s text', () => {
  const { issueOf, issuesByKey } = require('../../domains/roadmap/roadmap-issues');
  const known = issuesByKey([{ number: 91, title: 'Summary', body: STALE, updatedAt: '2026-12-15T00:00:00Z' }]);
  assert.equal(issueOf({ number: 91, updatedAt: '2026-12-16T00:00:00Z' }, known).body, STALE);
});

test('#956 an item with several issues refreshes each one, all with one text', async (t) => {
  const h = setup(t, { numbers: [91, 92], answers: [{ technical: BAD }, { technical: GOOD }, { technical: GOOD }] });
  assert.equal((await h.pass()).calls, 2);
  assert.equal((await h.pass()).calls, 1);
  const { held, task } = await h.pass();
  assert.equal(held, false);
  h.assertOneText(task, 91);
  h.assertOneText(task, 92);
});
