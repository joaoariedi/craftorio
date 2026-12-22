// @ts-check
// The worker thread of import-graph.js (#657): runs one function of affected-tests.js per message.
//
// Message in: { id, name, args }; out: { id, result } or { id, error } (worker-client.js).

'use strict';

const { parentPort } = require('worker_threads');
/** @type {Record<string, any>} */
const graph = require('./affected-tests');

parentPort?.on('message', ({ id, name, args }) => {
  try {
    parentPort?.postMessage({ id, result: graph[name](...args) });
  } catch (e) {
    parentPort?.postMessage({ id, error: (e instanceof Error && e.message) || String(e) });
  }
});
