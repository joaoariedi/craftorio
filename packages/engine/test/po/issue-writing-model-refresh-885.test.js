// #885: a stale issue refreshed before its run starts (#841) is written on the configured issue model too, not on
// the Product Owner's own. Seam: createRefresh's hold, with the model stubbed at providers.runTurn (calls no model).
const simulation = require('../../engine/simulation');
// service/issue-refresh.js takes simulationOnly as it loads: replaced first, so the refresh asks its writer
simulation.simulationOnly = () => false;
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const providers = require('../../engine/providers');
const maps = require('../../domains/roadmap/roadmap');
const { createRefresh } = require('../../service/issue-refresh');

const SKILLS = path.join(__dirname, '..', '..', '..', '..', 'skills');
const PROJECT = 'demo';
const PO = { model: 'claude-sonnet-5-5', effort: 'low' };
const OPUS = { model: 'claude-opus-5-5', effort: 'medium' };
const DEFAULT_OPUS = { model: OPUS.model, effort: 'high' };

// refreshes a marked issue with the Product Owner `agent`; returns the turns it started and the item's refresh state
async function refresh(t, agent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'issue-model-refresh-885-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'repo');
  const backlog = path.join(dir, 'backlog');
  fs.mkdirSync(folder);
  const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'Start');
  const sha = git('rev-parse', 'HEAD');

  const turns = [];
  const realTurn = providers.runTurn;
  t.after(() => { providers.runTurn = realTurn; });
  providers.runTurn = async ({ model, effort }) => {
    turns.push({ model, effort });
    return { text: '```json\n{"question":"Which week?","recommendation":"The current one."}\n```', usage: {}, costUsd: 0.1 };
  };

  const issue = { number: 91, title: 'Show the weekly summary', labels: ['refine-on-pull'], body: '## Technical part\n\nUse the old view.' };
  const item = { id: 'pending', workflow: 'feature.yaml', status: 'planned', issues: [issue] };
  const roadmap = { state: 'running', stages: [{ id: 'one', items: [item] }] };
  maps.writeRoadmap(backlog, PROJECT, roadmap);
  const events = new EventEmitter();
  const hold = createRefresh({
    ws: { backlog },
    productOwnerAgentOptions: () => ({ backlogDir: backlog, projectId: PROJECT, folder, agent, skillsDirs: [SKILLS], resolveCommand: () => ({ file: 'claude', args: [] }) }),
  }, { baseCommit: async () => sha, runOf: () => null, redispatch: () => events.emit('done') });
  const done = once(events, 'done', { signal: AbortSignal.timeout(30000) });
  const held = await hold({ project: { folder, runDefaults: { base_branch: 'main' } }, projectId: PROJECT, item, open: [issue], roadmap, mock: false });
  assert.equal(held, true, 'the item waits for its refresh');
  await done;
  return { turns, state: maps.findItem(maps.readRoadmap(backlog, PROJECT), 'pending').issueRefresh };
}

test('#885 a stale issue is refreshed on the configured issue model', async (t) => {
  const { turns, state } = await refresh(t, { ...PO, issueModel: OPUS });
  assert.deepEqual(turns, [OPUS], `refresh: ${state?.error}`);
  assert.equal(state.state, 'question'); // the stubbed answer was read: the whole path ran
});

test('#885 a stale issue is refreshed on Opus 5.5 when no issue model is configured', async (t) => {
  const { turns, state } = await refresh(t, PO);
  assert.deepEqual(turns, [DEFAULT_OPUS], `refresh: ${state?.error}`);
});
