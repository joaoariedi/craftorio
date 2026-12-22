// #627: a run's end reaches the probe area (service/areas/runs.js afterRunFinished → ctx.afterProbeRun), once, with the
// run and its workflow.finished event; an error there never keeps the run from ending. What the hook does with a
// probe's report is probe/probe-screen-data-627.test.js's.
// Seam: the service on a scratch workspace with a one-step mock workflow; the hook is replaced on the areas' ctx.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeService, until, watchRuns } = require('../service/helpers');

const ONE_STEP = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-one-step
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "do the work"
`;

// the service and the ctx its areas share, taken from the argument one area's factory is given
function serviceWithCtx(t) {
  const file = require.resolve('../../fronts/analyser/areas/diff');
  const original = require(file);
  let ctx = null;
  require.cache[file].exports = (given) => { ctx = given; return original(given); };
  try {
    return { ...makeService(t), ctx };
  } finally {
    require.cache[file].exports = original;
  }
}

async function runToItsEnd(t, hook) {
  const { service, api, ctx } = serviceWithCtx(t);
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-one-step.yaml'), ONE_STEP);
  assert.equal(typeof ctx.afterProbeRun, 'function', 'the probe area is served');
  ctx.afterProbeRun = hook;
  const { finished } = watchRuns(service);
  const { runId } = await api['run:start']({ file: 'fixture-one-step.yaml', inputs: {}, mock: true });
  await until(() => finished.has(runId) && !api['runs:active']().some((r) => r.runId === runId));
  return { runId, status: finished.get(runId) };
}

test('#627 a run that ends is handed to the probe area once, with its finished event', async (t) => {
  const calls = [];
  const { runId } = await runToItsEnd(t, (run, ev) => { calls.push([run.runId, run.wf.metadata.name, ev.type]); });
  assert.deepEqual(calls, [[runId, 'fixture-one-step', 'workflow.finished']]);
});

test('#627 an error while the probe\'s commands are saved does not keep the run from ending', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const { status } = await runToItsEnd(t, () => { throw new Error('EBUSY: project.json'); });
  assert.equal(status, 'success');
  assert.equal(errors.mock.calls.some(({ arguments: said }) => said.join(' ').includes('EBUSY: project.json')), true, 'the error is logged');
});
