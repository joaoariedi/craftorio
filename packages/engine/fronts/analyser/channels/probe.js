// @ts-check
// A project's Probe screen (#627, areas/probe.js): probe:report reads the last probe's report with its said-and-seen
// state (the offer after Activate reads its time and cost there too), probe:undo puts back the command an adjustment
// replaced. Starting a probe is run:start's, as any workflow's.

const {
  args,
  listOf,
  nullable,
  OBJECT,
  PROJECT_ID,
  shape,
} = require('@craftorio/engine/service/schemas');

const ANSWER = shape({ report: nullable(OBJECT), limits: OBJECT, facts: listOf(OBJECT), decisions: listOf(OBJECT) }, ['report', 'limits', 'facts', 'decisions']);
// the facts the project has a setting for (areas/probe.js SAVED)
const FACT = { type: 'string', enum: ['check_command', 'test_command'], title: 'fact', description: 'The setting whose adjustment is undone.' };

module.exports = (/** @type {any} */ ctx) => [
  {
    channel: 'probe:report',
    method: 'probeReport',
    params: ['...opts'],
    schema: { params: args({ projectId: PROJECT_ID }, ['projectId']), result: ANSWER },
    fn: (/** @type {any} */ opts) => ctx.probeReport(opts),
  },
  {
    channel: 'probe:undo',
    method: 'undoProbeAdjustment',
    params: ['...opts'],
    schema: { params: args({ projectId: PROJECT_ID, key: FACT }, ['projectId', 'key']), result: ANSWER },
    fn: (/** @type {any} */ opts) => ctx.probeUndo(opts),
  },
];
