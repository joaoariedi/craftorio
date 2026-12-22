// #729: fronts/build/views/run/run-header.js, the Oracle's advice on the run's banner. It runs only inside the
// renderer, so the helpers are pulled out of the source and evaluated in a sandbox (as renderer-run-summary.test.js):
// - runBannerAdvice: checks still running (the normal wait) shows its advice only once it names an option;
// - runFailedAdvice: a failed run's advice is re-read from the resume selector while it is missing (8 reads) or
//   thinking (40 reads), and stops as soon as it settles or the run leaves the screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const pageFileOf = (rel) => require('../../../../scripts/source-tree').pageFile(path.join(__dirname, '..', '..', '..', '..'), rel);

const hdr = fs.readFileSync(pageFileOf('views/run/run-header.js'), 'utf8');

function loadBannerAdvice() {
  const fn = /function runBannerAdvice\(run, last\) \{[\s\S]*?\n\}/.exec(hdr)?.[0];
  assert.ok(fn, 'runBannerAdvice not found in run-header.js: the source moved');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`${fn}\nthis.runBannerAdvice = runBannerAdvice;`, sandbox);
  return sandbox.runBannerAdvice;
}

test('#729 checks still running show their advice only when it is ready and names an option', () => {
  const runBannerAdvice = loadBannerAdvice();
  const run = { status: 'running' };
  const last = (oracleAdvice) => ({ wait: 'run.watcher_checks_running', oracleAdvice });
  const ready = { state: 'ready', option: 'stop', reason: 'Checks ran for 3 hours.' };
  assert.equal(runBannerAdvice(run, last(ready)) === ready, true);
  assert.equal(runBannerAdvice(run, last({ state: 'none', reason: 'nothing to decide yet: checks running' })), null);
  assert.equal(runBannerAdvice(run, last({ state: 'thinking' })), null);
  assert.equal(runBannerAdvice(run, last({ state: 'ready', reason: 'No option named.' })), null);
  // the wait's advice kept on the run (loadActiveRuns) follows the same rule
  assert.equal(runBannerAdvice({ status: 'running', waitAdvice: ready }, last(undefined)) !== null, true);
  assert.equal(runBannerAdvice({ status: 'running', waitAdvice: { state: 'none', reason: 'nothing to decide yet' } }, last(undefined)), null);
  // the failed job's log wait shows its "nothing to decide yet" advice
  const none = { state: 'none', reason: 'nothing to decide yet: waiting for the failed job\'s log' };
  assert.equal(runBannerAdvice(run, { wait: 'run.watcher_failed_log', oracleAdvice: none }) === none, true);
});

function loadRereads({ answer, onScreen = () => true }) {
  const block = /const RUN_ADVICE_REREAD_MS[\s\S]*?\nfunction runFailedAdvice\(run\) \{[\s\S]*?\n\}/.exec(hdr)?.[0];
  assert.ok(block, 'the re-read helpers not found in run-header.js: the source moved');
  const timers = [];
  const calls = { reads: 0, renders: 0 };
  const sandbox = {
    api: { resumeOptions: async () => { calls.reads += 1; return answer(calls.reads); } },
    selectedView: () => ({ run: { id: onScreen(calls.reads) ? 'run-1' : 'other' } }),
    renderRunOracle: () => { calls.renders += 1; },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
  };
  vm.createContext(sandbox);
  vm.runInContext(`${block}\nthis.runFailedAdvice = runFailedAdvice;`, sandbox);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  // runs the first read and every re-read it schedules, up to a hard cap
  async function drain() {
    sandbox.runFailedAdvice({ id: 'run-1', status: 'failed' });
    await settle();
    for (let i = 0; i < 200 && timers.length; i++) {
      timers.shift()();
      await settle();
    }
    return { reads: calls.reads, renders: calls.renders, pending: timers.length };
  }
  return { drain, runFailedAdvice: sandbox.runFailedAdvice };
}

test('#729 a failed run without an advice is re-read 8 times, then the reads stop', async () => {
  const { drain } = loadRereads({ answer: () => ({ steps: [], oracleAdvice: null }) });
  const out = await drain();
  assert.equal(out.reads, 8);
  assert.equal(out.pending, 0);
  assert.equal(out.renders, 0);
});

test('#729 a failed run whose advice stays thinking is re-read 40 times, then the reads stop', async () => {
  const { drain } = loadRereads({ answer: () => ({ steps: [], oracleAdvice: { state: 'thinking' } }) });
  const out = await drain();
  assert.equal(out.reads, 40);
  assert.equal(out.pending, 0);
});

test('#729 the re-read stops as soon as the advice settles, and the banner is drawn with it', async () => {
  const { drain, runFailedAdvice } = loadRereads({
    answer: (n) => ({ steps: [], oracleAdvice: n < 3 ? { state: 'thinking' } : { state: 'ready', option: 'develop', reason: 'Resume the developer.' } }),
  });
  const out = await drain();
  assert.equal(out.reads, 3);
  assert.equal(out.pending, 0);
  assert.equal(out.renders, 3);
  assert.equal(runFailedAdvice({ id: 'run-1', status: 'failed' })?.option, 'develop');
});

test('#729 the re-read stops when the run leaves the screen', async () => {
  const { drain } = loadRereads({ answer: () => ({ steps: [], oracleAdvice: null }), onScreen: (reads) => reads < 2 });
  const out = await drain();
  assert.equal(out.reads, 2);
  assert.equal(out.pending, 0);
});

test('#729 only a failed run reads the resume selector for its advice', async () => {
  const { runFailedAdvice } = loadRereads({ answer: () => ({ oracleAdvice: { state: 'ready', option: 'develop' } }) });
  assert.equal(runFailedAdvice({ id: 'run-1', status: 'running' }), null);
  assert.equal(runFailedAdvice({ id: 'run-1', status: 'paused' }), null);
});
