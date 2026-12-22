// #785: an automatic retrospective that did not finish is a quiet note on the run it analysed (one line with a
// link to it), never the red banner; a run whose retrospective finished, or that had none, shows no note.
// The page is the real one (test/renderer-app-harness.js), as in renderer-run-header-redesign.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');

const RETRO = { kind: 'repeat', workflow: 'feature.yaml', step: 'acceptance_tests', runId: 'r1', retrospectiveRunId: 'retro-1', queuedAt: 1, pending: false, proposals: 0, partial: false, focus: '', costUsd: 0.04, error: 'cut' };

async function runScreen(retrospectives) {
  const asked = [];
  const app = loadApp({
    api: {
      runChain: async () => null, listActiveRuns: async () => [], listRuns: async () => ({ runs: [] }),
      runRetrospectives: async (runId) => { asked.push(runId); return retrospectives; },
    },
  });
  await app.boot();
  app.run(`(() => {
    const v = newRunView(); v.past = true;
    v.run = { id: 'r1', status: 'success', title: 'Add a /health endpoint', startedAt: Date.now() - 90000, finishedAt: Date.now(), workflow: 'feature', inputs: {} };
    state.runs.set('r1', v); state.runId = 'r1';
  })()`);
  app.run("showView('run')");
  await app.settle();
  app.run('render()');
  await app.settle();
  app.run('render()');
  await app.settle();
  const note = app.created.find((c) => c.id === 'run-retro-note') || app.elements.get('#run-retro-note') || null;
  return { app, note, asked };
}

test('#785 a run whose automatic retrospective failed shows one quiet note linking to it', async () => {
  const { note, asked } = await runScreen([{ ...RETRO, status: 'failed' }]);
  assert.deepEqual(asked.slice(0, 1), ['r1']);
  assert.ok(note, 'the note is on the Run screen');
  assert.equal(note.classList.contains('hidden'), false);
  assert.match(String(note.innerHTML), /automatic retrospective of this run \(acceptance_tests\) did not finish/);
  assert.match(String(note.innerHTML), /run-retro-note-open/);
});

test('#785 a failed automatic retrospective does not offer Ask the Oracle; a failed real run does', async () => {
  const { app } = await runScreen([]);
  app.run('window.Question = window.Question || {}; window.Question.mount = window.Question.mount || (() => {}); api.askOracleQuestion = async () => null;');
  assert.equal(app.run('canAskRunOracle({ id: "x", status: "failed", automaticRetrospective: true })'), false);
  assert.equal(app.run('canAskRunOracle({ id: "y", status: "failed" })'), true);
});

test('#785 a run whose automatic retrospective finished shows no note', async () => {
  const { note } = await runScreen([{ ...RETRO, status: 'success', proposals: 1 }]);
  assert.ok(!note || note.classList.contains('hidden'));
});
