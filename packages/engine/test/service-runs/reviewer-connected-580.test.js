// #580: write-doc's reviewer and the retrospective run, by default, on a provider the person has connected: who only has
// Claude is never stuck on Codex, who only has Codex gets Codex. Acceptance tests, written before the code.
// Seam: run:start (a simulation) with nothing chosen, then the provider the agent's session was opened for (`simulates`
// of its session events). The connected CLIs come from the simulation hooks CRAFTORIO_E2E_CLI_READY / _MISSING
// (domains/machine/simulated-clis.js), the same states Settings and the Setup show.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { makeService } = require('../service/helpers');

const CLIS = ['claude', 'codex', 'grok'];

function onlyConnected(t, id) {
  const set = { CRAFTORIO_E2E_CLI_READY: id, CRAFTORIO_E2E_CLI_MISSING: CLIS.filter((c) => c !== id).join(',') };
  for (const [key, value] of Object.entries(set)) {
    const before = process.env[key];
    process.env[key] = value;
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
}

function repo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviewer-580-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Notes\n');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  return dir;
}

// the provider `agent` runs on in a simulated run of `file`, with only `connected` connected
async function providerOf(t, { connected, file, agent, inputs }) {
  onlyConnected(t, connected);
  const { service, api } = makeService(t);
  api['settings:set']({ orchestratorProvider: connected }); // what the Setup saves when it is the only one ready
  const found = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no session of ${agent} in 60 s`)), 60000);
    const done = (fn, value) => { clearTimeout(timer); fn(value); };
    service.events.on('run:event', (ev) => {
      if (ev.type === 'session.opened' && ev.session.agent === agent) done(resolve, ev.session.simulates);
      if (ev.type === 'workflow.finished') done(reject, new Error(`the run ended (${ev.status}) with no session of ${agent}: ${ev.error || ''}`));
    });
  });
  found.catch(() => {}); // awaited below, after the start
  await api['run:start']({ file, inputs: inputs(service.workspace()), mock: true });
  return found;
}

const DOC = (t) => ({ file: 'write-doc.yaml', agent: 'reviewer', inputs: () => ({ project_path: repo(t), item: '2026-12-11-search', prompt: 'A search box' }) });
// a finished run to analyze
const RETRO = {
  file: 'retrospective.yaml',
  agent: 'retro',
  inputs: (ws) => {
    const runId = '20261201-100000-retro580';
    fs.mkdirSync(path.join(ws.runs, runId), { recursive: true });
    fs.writeFileSync(path.join(ws.runs, runId, 'events.jsonl'), '');
    fs.writeFileSync(path.join(ws.runs, runId, 'summary.json'), JSON.stringify({ run_id: runId, workflow: 'feature', status: 'success', inputs: {}, sessions: [] }));
    return { run_id: runId };
  },
};

for (const connected of ['claude', 'codex']) {
  test(`#580 write-doc's reviewer runs on ${connected} when it is the only provider connected`, { timeout: 120000 }, async (t) => {
    assert.equal(await providerOf(t, { connected, ...DOC(t) }), connected);
  });

  test(`#580 the retrospective runs on ${connected} when it is the only provider connected`, { timeout: 120000 }, async (t) => {
    assert.equal(await providerOf(t, { connected, ...RETRO }), connected);
  });
}
