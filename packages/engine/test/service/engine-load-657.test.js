// #657: the engine says how long each channel takes and how late its thread runs (service/areas/engine-load.js,
// engine/blocking.js, channel engine:load), a program it waits for does not stop the other channels, and what rarely
// changes is not read again on every list (the workflows' files, what git says of a commit).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const createEngineLoad = require('../../service/areas/engine-load');
const { heldTotals, timed } = require('../../engine/blocking');
const { loadWorkflow, workflowVersion } = require('../../engine/run/load');
const { testedTree } = require('../../engine/run/suite-round-state');
const { makeRepo, repoWithManifest, tempDir } = require('../repo-workflow-fixtures-485');
const { makeService } = require('./helpers');

const turn = () => new Promise((resolve) => { setImmediate(resolve); });
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const hold = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// the lines the load log wrote while `work` ran
async function warned(t, work) {
  const lines = [];
  t.mock.method(console, 'warn', (line) => { lines.push(String(line)); });
  await work();
  return lines.filter((l) => l.startsWith('engine load:'));
}

// git's calls so far (blocking.js counts every synchronous one)
const gitCalls = () => heldTotals().filter((h) => h.what.startsWith('git ')).reduce((n, h) => n + h.count, 0);

test('#657 the thread held by a synchronous program is reported and logged with the program and the channels waiting', async (t) => {
  const load = createEngineLoad();
  t.after(() => load.stopEngineLoad());
  let answer;
  const lines = await warned(t, async () => {
    const asked = load.timeCall('slow:channel', () => new Promise((resolve) => { answer = resolve; }));
    await sleep(150); // a beat before the hold
    timed('git fixture-657', () => hold(700));
    await sleep(150); // and one after it
    answer('done');
    assert.equal(await asked, 'done', 'the answer is unchanged');
    await turn();
  });
  const report = load.engineLoad();
  assert.ok(report.late.count >= 1, 'the hold was counted');
  assert.ok(report.late.max >= 500, `held ${report.late.max} ms`);
  assert.equal(report.late.worst[0].by[0].what, 'git fixture-657');
  assert.deepEqual(report.late.worst[0].waiting, ['slow:channel']);
  const channel = report.channels.find((c) => c.channel === 'slow:channel');
  assert.equal(channel.count, 1);
  assert.ok(channel.p95 >= 700, `p95 ${channel.p95}`);
  assert.equal(lines.some((l) => /nothing was answered for \d+ ms; held by: git fixture-657 \d+ ms; waiting: slow:channel/.test(l)), true, lines.join('\n'));
  assert.equal(lines.some((l) => /slow:channel answered in \d+ ms; held by: git fixture-657/.test(l)), true, lines.join('\n'));
});

test('#975 a hold made of many short calls names them, with their sum', async (t) => {
  const load = createEngineLoad();
  t.after(() => load.stopEngineLoad());
  const lines = await warned(t, async () => {
    await sleep(150); // a beat before the hold
    for (let i = 0; i < 300; i++) timed('short fixture-975', () => hold(2)); // each one under blocking.js KEPT_MS
    await sleep(150); // and one after it
  });
  const said = lines.filter((l) => l.includes('nothing was answered'));
  assert.equal(said.length, 1, lines.join('\n'));
  assert.match(said[0], /held by: short fixture-975 \d{3,} ms/);
  assert.equal(load.engineLoad().late.worst[0].by[0]?.what, 'short fixture-975');
});

test('#657 a channel that fails is timed too and its error is unchanged', async (t) => {
  const load = createEngineLoad();
  t.after(() => load.stopEngineLoad());
  assert.throws(() => load.timeCall('bad:sync', () => { throw new Error('sync'); }), /^Error: sync$/);
  await assert.rejects(load.timeCall('bad:async', async () => { throw new Error('async'); }), /^Error: async$/);
  await turn();
  assert.deepEqual(load.engineLoad().channels.map((c) => [c.channel, c.count]).sort(), [['bad:async', 1], ['bad:sync', 1]]);
});

test('#657 engine:load reports every channel asked, through the service', async (t) => {
  const { api } = makeService(t);
  await api['projects:list']();
  await api['projects:list']();
  const report = await api['engine:load']();
  assert.equal(report.channels.find((c) => c.channel === 'projects:list').count, 2);
  assert.ok(Array.isArray(report.sync) && Array.isArray(report.late.worst));
});

// a git that takes as long as the test wants: it waits for a file before it runs the real one
test('#657 channels answer while a suite round waits for a slow git status', { skip: process.platform === 'win32' && 'a shell script stands for git' }, async (t) => {
  const { api } = makeService(t);
  const repo = makeRepo(t, { 'a.txt': 'a\n' });
  const head = repo.head();
  const bin = tempDir(t, 'slow-git-657-');
  const go = path.join(bin, 'go');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nPATH=\${PATH#*:}\nn=0\nwhile [ ! -e '${go}' ] && [ $n -lt 200 ]; do sleep 0.05; n=$((n+1)); done\n[ -e '${go}' ] || exit 1\nexec git "$@"\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  t.after(() => { process.env.PATH = before; });
  const tree = testedTree(repo.dir);
  process.env.PATH = before;
  for (let i = 0; i < 5; i++) {
    await turn();
    assert.equal((await api['projects:list']()).length, 0);
  }
  fs.writeFileSync(go, ''); // only now may git end: it was still running at each answer above
  assert.deepEqual(await tree, { commit: head, clean: true });
});

test('#657 a workflow file is checked once while it does not change, and every caller gets its own copy', (t) => {
  const file = path.join(tempDir(t, 'wf-657-'), 'one.yaml');
  const text = (name) => `apiVersion: craftorio/v1\nkind: Workflow\nmetadata: { name: ${name} }\nagents:\n  a: { provider: claude, model: m, effort: high }\nproviders:\n  claude: { type: claude-code }\nsteps:\n  - { id: one, agent: a, prompt: hi }\n`;
  fs.writeFileSync(file, text('first'));
  const version = workflowVersion(file);
  assert.equal(workflowVersion(file) === version, true, 'the same text: the same version');
  const mine = loadWorkflow(file);
  assert.equal(mine.warnings.length, 1, 'the warnings come with every copy');
  mine.steps[0].prompt = 'changed by a run';
  mine.warnings.push('mine');
  const other = loadWorkflow(file);
  assert.equal(other.steps[0].prompt, 'hi');
  assert.equal(other.warnings.length, 1);
  assert.equal(other.name, 'first');
  fs.writeFileSync(file, text('second one'));
  assert.equal(workflowVersion(file) === version, false, 'a new text: another version');
  assert.equal(loadWorkflow(file).name, 'second one');
  fs.writeFileSync(file, 'kind: Workflow\n');
  assert.throws(() => loadWorkflow(file), 'a file that no longer passes is refused, whatever passed before');
});

test('#657 workflows:list runs no git for a commit it already read, and sees the next one', async (t) => {
  const { api } = makeService(t);
  const repo = repoWithManifest(t);
  const { id: projectId } = await api['projects:create']({ name: 'demo', folder: repo.dir });
  const listed = async () => (await api['workflows:list']({ projectId })).filter((w) => w.origin === 'repository' && !w.error);
  const first = await listed();
  assert.equal(first.length > 0, true);
  const before = gitCalls();
  assert.deepEqual(await listed(), first);
  assert.equal(gitCalls() - before, 0, 'the second list ran git on the engine\'s thread');
  repo.write({ 'other.txt': 'x\n' });
  const head = repo.commit('another commit');
  assert.equal((await listed())[0].commit, head);
});

test('#657 the workflows\' list is the same twice, and a caller that changes its copy changes no other', async (t) => {
  const { api } = makeService(t);
  const one = await api['workflows:list']();
  const same = structuredClone(one);
  one[0].steps.length = 0;
  one[0].name = 'changed';
  assert.deepEqual(await api['workflows:list'](), same);
});
