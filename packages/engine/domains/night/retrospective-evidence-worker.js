// @ts-check
// The worker thread of packages/engine/domains/night/retrospective-evidence.js (#975): reads and reduces the run logs of the
// automatic retrospectives, so that the engine's thread never does.
//
// Message in: { id, job: 'evidence' | 'history' | 'outcome', arg }; out: { id, result: { value } | { error } }.

const { parentPort } = require('worker_threads');
const { answer } = require('./retrospective-evidence');

parentPort?.on('message', ({ id, job, arg }) => parentPort?.postMessage({ id, result: answer({ job, arg }) }));
