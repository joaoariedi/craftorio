// #782: a question about a run is answered from that run's own record. Asked "como está a run?" from a
// run's screen, the Oracle got only "[Screen] Workflows, run <id> (feature)" and answered vaguely (it read
// "(feature)", the workflow, as a question open on the screen) instead of what events.jsonl said: develop
// hit its request budget (max_requests 40) 3 times in one visit, the supervisor sent it to a 2nd visit,
// and the work is in WIP commits on the run's branch.
// Seams: createOracle's `runFolder(runId)` (the service's ctx.runFolder) and ask({ question, screen });
// the real turn is observed through providers.runTurn (mocked: no model is called), the simulated
// Oracle's answer through ask({ mock: true }).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const RUN_ID = '20261213-082735-667b2a83';
const BRANCH = 'test/729-oracle-advice';
const WIP = ['wip(oracle): advise waits and banners (#729)', 'wip(oracle): show advice in the run view (#729)'];

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** The project's worktree: a base commit on main, then the run's branch with its WIP commits. */
function worktree(root) {
  const folder = path.join(root, 'worktree');
  fs.mkdirSync(folder);
  const config = path.join(root, 'gitconfig');
  const hooks = path.join(root, 'hooks');
  fs.writeFileSync(config, '');
  fs.mkdirSync(hooks);
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Fixture Dev', '-c', 'user.email=dev@example.test', '-c', 'init.defaultBranch=main',
    '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${hooks}`, ...args,
  ], { cwd: folder, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '0' } }).trim();
  git('init');
  fs.writeFileSync(path.join(folder, 'README.md'), 'base\n');
  git('add', '.');
  git('commit', '-m', 'Base of the project');
  const base = git('rev-parse', 'HEAD');
  git('switch', '-c', BRANCH);
  for (const [i, subject] of WIP.entries()) {
    fs.writeFileSync(path.join(folder, `advice-${i}.js`), `module.exports = ${i};\n`);
    git('add', '.');
    git('commit', '-m', subject);
  }
  return { folder, base };
}

/** The run's folder as the engine records it while develop is on its 2nd visit (no summary.json yet). */
function runFixture(t) {
  const root = tmpDir(t, 'oracle-run-782-');
  const { folder, base } = worktree(root);
  const runDir = path.join(root, 'runs', RUN_ID);
  fs.mkdirSync(runDir, { recursive: true });
  const at = (minutes) => new Date(Date.parse('2026-12-13T08:27:35.000Z') + minutes * 60e3).toISOString();
  const cut = (n, minutes) => ({
    ts: at(minutes), type: 'log', level: 'info', kind: 'context_budget', agent: 'developer', step_id: 'develop', requests: 40, max_requests: 40, context_peak: 120000,
    message: `[developer] develop: the turn reached its request budget (40 requests, context 120k): it wraps up and the step continues in a fresh session (cut ${n}/3)`,
  });
  const budgetError = '[developer] develop: the budget was reached 3 times in one visit (max_requests 40): the step stops.';
  const events = [
    { ts: at(0), type: 'workflow.started', run_id: RUN_ID, workflow: 'feature', issue: { number: 729, title: 'The Oracle advises at decision points' } },
    { ts: at(1), type: 'worktree.ready', dir: folder, work_dir: folder, repo: folder, ref: BRANCH, commit: base, base_ref: 'main', base_commit: base },
    { ts: at(2), type: 'step.started', step_id: 'reproduce', visit: 1, iteration: 0, step_type: 'agent', agent: 'developer' },
    { ts: at(10), type: 'step.finished', step_id: 'reproduce', visit: 1, iteration: 0, output: { reproduced: true }, duration_ms: 8 * 60e3 },
    { ts: at(10), type: 'step.transition', from: 'reproduce', to: 'develop', when: 'always' },
    { ts: at(11), type: 'step.started', step_id: 'develop', visit: 1, iteration: 0, step_type: 'agent', agent: 'developer' },
    cut(1, 40), cut(2, 70), cut(3, 100),
    { ts: at(101), type: 'supervisor.started', step_id: 'develop', error: budgetError },
    {
      ts: at(103), type: 'supervisor.decision', step_id: 'develop', action: 'retry', cause_class: 'budget', goto: null,
      explanation: 'The step ran out of requests, not into a bug: the work so far is committed on the branch; a fresh visit continues from the handoff note.',
      instruction: 'Continue from your handoff note and the WIP commits.',
    },
    { ts: at(104), type: 'step.started', step_id: 'develop', visit: 2, iteration: 0, step_type: 'agent', agent: 'developer' },
  ];
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  return { root, runDir };
}

function makeOracle(t, runDir) {
  const { createOracle } = require('../../domains/oracle/oracle');
  const dir = tmpDir(t, 'oracle-dir-782-');
  return createOracle({
    dir: () => dir,
    tools: () => [],
    bridge: { start: async () => ({ url: 'http://127.0.0.1:1', token: 'fixture' }) },
    mcpCommand: () => ({ command: 'node', args: [], env: {} }),
    skillsDirs: () => [],
    resolveCommand: () => 'unused-simulated-provider',
    refuseReal: () => {},
    agent: () => ({ model: 'claude-opus-5-5', effort: 'high' }),
    settings: () => ({ timeZone: 'UTC' }),
    runFolder: (id) => (id === RUN_ID ? runDir : null),
  });
}

test('#782 a question asked from a run\'s screen reaches the model with the run\'s own record', async (t) => {
  const providers = require('../../engine/providers');
  const { runDir } = runFixture(t);
  const prompts = [];
  t.mock.method(providers, 'runTurn', async ({ prompt }) => { prompts.push(prompt); return { text: 'ok', usage: {} }; });
  const oracle = makeOracle(t, runDir);
  await oracle.ask({ question: 'como está a run?', screen: `Workflows, run ${RUN_ID} (feature)` });
  // the same run named in the question, from another screen
  await oracle.ask({ question: `how is run ${RUN_ID} going?`, screen: 'Home' });
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.match(prompt, /\bdevelop\b/, 'the current step');
    assert.match(prompt, /visit 2|2nd visit|second visit/i, 'the current visit');
    assert.match(prompt, /max_requests 40/, 'the budget that ended the 1st visit');
    assert.match(prompt, /3 times|3\/3/, 'how many times the budget was reached');
    assert.match(prompt, /retry/, 'what the supervisor decided');
    assert.ok(prompt.includes(BRANCH), 'the run\'s branch');
    for (const subject of WIP) assert.ok(prompt.includes(subject), `the commit "${subject}"`);
    assert.match(prompt, /workflow[^\n]*feature/i, 'the workflow is named as such, never read as a question on the screen');
  }
});

test('#782 the simulated answer about a budget-limited run leads with the step, the visit, the cause and what the person must do', async (t) => {
  const { runDir } = runFixture(t);
  const oracle = makeOracle(t, runDir);
  const { message } = await oracle.ask({ question: 'como está a run?', screen: `Workflows, run ${RUN_ID} (feature)`, mock: true });
  const text = String(message?.text || '');
  assert.match(text, /\bdevelop\b/, text);
  assert.match(text, /visit 2|2nd visit|second visit/i, text);
  assert.match(text, /budget/i, text);
  assert.match(text, /max_requests 40/, text);
  assert.match(text, /3 times/, text);
  assert.match(text, /nothing (?:is )?needed from you/i, text);
  assert.doesNotMatch(text, /question[^.]*open on (?:the )?screen/i, text);
});

test('#782 the simulated answer about a run still says which session it is in (#183)', async (t) => {
  const { runDir } = runFixture(t);
  const oracle = makeOracle(t, runDir);
  const first = await oracle.ask({ question: 'como está a run?', screen: `Workflows, run ${RUN_ID} (feature)`, mock: true });
  assert.match(String(first.message?.text || ''), /^This question started a new session/m);
  const second = await oracle.ask({ question: `how is run ${RUN_ID} going?`, screen: 'Home', mock: true });
  const text = String(second.message?.text || '');
  assert.match(text, /^This question continued the same session\./m, text);
  assert.match(text, /\bdevelop\b/, 'the run\'s record is still in the answer');
});
