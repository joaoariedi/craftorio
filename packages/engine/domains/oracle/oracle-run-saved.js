// @ts-check
// Reads of a run's saved events shared by the gate brief (oracle-gate-brief.js, #714) and the gate's progress
// evidence pack (oracle-gate-evidence.js, #1103): the run checkout, the open gate, the latest suite result and a
// byte clip. A lower module, so the brief and the pack need not require each other.
'use strict';

const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const {
  carriedSteps,
  readEvents,
} = require('../supervisor/supervisor');

/** @param {string} runDir */
function runWorktree(runDir, events = readEvents(runDir)) {
  const event = events.findLast((e) => ['worktree.ready', 'worktree.removed'].includes(e.type));
  if (event?.type !== 'worktree.ready') return null;
  return event;
}

/** @param {any[]} events @param {string} approvalId */
function openGateIndex(events, approvalId) {
  const at = events.findLastIndex((e) => e.type === 'approval.requested' && e.approval_id === approvalId);
  if (at < 0 || events.slice(at + 1).some((e) => e.type === 'workflow.finished' ||
    (e.type === 'approval.resolved' && e.approval_id === approvalId) ||
    (e.type === 'run.recovered' && e.kept_gate !== approvalId))) return -1;
  return at;
}

// a suite step's output by its kind, also a round that ran no test (blocked, not_run: log null, #1103), so the
// newest round is never an earlier one that had a log; an output without a kind is one by its suite log
/** @param {any} output */
const isSuite = (output) => output?.kind === 'suite' || (typeof output?.log === 'string' && /^logs[\\/]suite[-.]/.test(output.log));

// The newest suite result: its output, the run folder and checkout it ran in, and `at` (when it finished, #1103),
// also for a result carried from an earlier run of a resume chain (none when that run is gone)
/** @param {string} runDir @param {any[]} events */
function latestSuite(runDir, events = readEvents(runDir)) {
  const current = events.findLast((e) => e.type === 'step.finished' && isSuite(e.output));
  if (current) {
    const wt = runWorktree(runDir, events);
    return { output: current.output, dir: runDir, cwd: wt?.work_dir || wt?.dir, at: current.ts };
  }
  const started = events.find((e) => e.type === 'workflow.started') || {};
  const inherited = Object.entries(carriedSteps(runDir, started)).filter(([, step]) => isSuite(step.output));
  let source = started.resumed_from?.run_id;
  for (let depth = 0; source && depth <= 20; depth++) {
    const dir = path.join(path.dirname(runDir), path.basename(String(source)));
    if (dir === runDir) break;
    const prior = readEvents(dir);
    const found = prior.findLast((e) => e.type === 'step.finished' && inherited.some(([id, value]) =>
      id === e.step_id && isDeepStrictEqual(value.output, e.output)));
    if (found) {
      const checkout = prior.findLast((e) => e.type === 'worktree.ready');
      return { output: found.output, dir, cwd: checkout?.work_dir || checkout?.dir, at: found.ts };
    }
    source = prior.find((e) => e.type === 'workflow.started')?.resumed_from?.run_id;
  }
  const output = inherited.at(-1)?.[1].output;
  return { output, dir: output ? null : runDir, cwd: runWorktree(runDir, events)?.dir };
}

/** @param {unknown} value @param {number} max */
function clipBytes(value, max) {
  const bytes = Buffer.from(String(value ?? ''));
  if (bytes.length <= max) return bytes.toString();
  return bytes.subarray(0, max - 6).toString().replace(/�$/, '') + '\n…';
}

module.exports = {
  clipBytes,
  latestSuite,
  openGateIndex,
  runWorktree,
};
