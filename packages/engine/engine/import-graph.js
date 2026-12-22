// @ts-check
// The import graph's answers without stopping the engine (#657): affected-tests.js reads and parses every
// source file of a project, seconds of work on a big repository, and no channel answers while the engine's
// own thread does it. `changedFiles` (a `git diff` and the untracked files of the whole checkout) goes the same way. The engine asks here: each function is the one of the same name in affected-tests.js,
// run in one worker thread (import-graph-worker.js) kept for the next calls, and gives a Promise of its
// result. A worker that cannot start or stops: the work is done on this thread, as before, and the log
// says why; an error of the work itself rejects. Scripts, which serve nobody meanwhile, keep calling affected-tests.js.

'use strict';

const path = require('path');
const { SHARE_ENV } = require('worker_threads');
const { workerClient } = require('../domains/machine/worker-client');
const graph = require('./affected-tests');

// the engine's own environment, as it is now: the graph's git calls read it (a copy would be the one of the worker's start)
const worker = workerClient(path.join(__dirname, 'import-graph-worker.js'), { env: SHARE_ENV });

/**
 * @param {'affectedTests' | 'changedFiles' | 'classifyFailures' | 'relatedTests' | 'testMap'} name
 * @returns {(...args: any[]) => Promise<any>}
 */
const offThread = (name) => async (...args) => {
  try {
    return await worker({ name, args });
  } catch (e) {
    if (e instanceof Error && 'answered' in e) throw e;
    // the engine stops answering while the work runs here: the log says why
    console.error('import graph worker:', e instanceof Error ? e.message : e);
    return /** @type {(...args: any[]) => any} */ (graph[name])(...args);
  }
};

module.exports = {
  affectedTests: offThread('affectedTests'),
  /** @type {(root: string, base: string, options?: { remote?: boolean }) => Promise<string[]>} */
  changedFiles: offThread('changedFiles'),
  classifyFailures: offThread('classifyFailures'),
  relatedTests: offThread('relatedTests'),
  testMap: offThread('testMap'),
};
