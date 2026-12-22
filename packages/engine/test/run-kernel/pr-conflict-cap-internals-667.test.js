'use strict';
// #667 internals of run/pr-conflict.js: the cap on the developer's turns, an automatic "Resolve again", git failing
// without a conflict, and the turns read back after a restart (prMonitorSeed).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { MAX_CONFLICT_TURNS, prConflictMethods } = require('../../engine/run/pr-conflict');
const { prMonitorSeed } = require('../../engine/run/pr-monitor-seed');

const step = { id: 'pr_monitor' };
const args = { key: 'h1', base: 'main', branch: 'feat', files: ['a.txt'], dir: '/nowhere' };

function fake({ answers = [], turns = 0, resolves = false } = {}) {
  const seen = { turns: 0, gates: 0, events: [] };
  const run = {
    ...prConflictMethods,
    prConflictTurns: turns,
    prConflict: { key: 'h1', phase: 'working', files: [] },
    emitEvent: (type, data) => seen.events.push({ type, ...data }),
    conflictTurn: async () => { seen.turns++; run.prConflictTurns++; return resolves; },
    requestApproval: async () => { seen.gates++; return answers.shift() || { answer: 'mine', by: 'user' }; },
  };
  return { run, seen };
}

test('#667 past the cap the engine asks first, with no other developer turn', async () => {
  const { run, seen } = fake({ turns: MAX_CONFLICT_TURNS });
  assert.equal(await run.askConflict(step, { ...args, ask: false }), true);
  assert.deepEqual([seen.turns, seen.gates, run.prConflict.phase], [0, 1, 'mine']);
});

test('#667 an automatic "Resolve again" gives no developer turn and leaves it to the owner', async () => {
  const { run, seen } = fake({ answers: [{ answer: 'again', by: 'auto' }] });
  assert.equal(await run.askConflict(step, { ...args, ask: true }), true);
  assert.deepEqual([seen.turns, seen.gates, run.prConflict.phase], [0, 1, 'mine']);
});

test('#667 the owner\'s "Resolve again" is one more turn even past the cap', async () => {
  const { run, seen } = fake({ turns: MAX_CONFLICT_TURNS, resolves: true, answers: [{ answer: 'again', by: 'user' }] });
  assert.equal(await run.askConflict(step, { ...args, ask: false }), true);
  assert.deepEqual([seen.turns, seen.gates, run.prConflict.phase], [1, 1, 'resolved_developer']);
  assert.equal(seen.events.find((e) => e.type === 'pr.conflict' && e.status === 'resolved_developer').turns, MAX_CONFLICT_TURNS + 1);
});

test('#667 git failing without a conflict: no agent, no question, tried again at the next read', async () => {
  const { run, seen } = fake();
  run.ctx = { steps: {} };
  run.worktree = { dir: path.join(__dirname, 'no-such-worktree-667'), branch: 'feat', repo: '/nowhere' };
  run.setupWorktree = async () => { throw new Error('could not recreate it'); };
  assert.equal(await run.resolveConflict(step, { key: 'h1', base: 'main', branch: 'feat' }), false);
  assert.deepEqual([seen.turns, seen.gates, run.prConflict.phase], [0, 0, 'retry']);
  assert.ok(seen.events.some((e) => e.type === 'log' && e.level === 'warn' && /could not recreate it/.test(e.message)));
});

test('#667 the developer\'s turns are read back after a restart', () => {
  const events = [
    { type: 'pr.conflict', step_id: 'pr_monitor', key: 'h1', status: 'resolved_developer', files: ['a'], turns: 1 },
    { type: 'pr.conflict', step_id: 'pr_monitor', key: 'h2', status: 'asked', files: ['a'], turns: 2 },
    { type: 'pr.conflict', step_id: 'other', key: 'h3', status: 'asked', turns: 9 },
  ];
  const seed = prMonitorSeed(events, 'pr_monitor');
  assert.deepEqual([seed.prConflictTurns, seed.prConflict.phase], [2, 'asked']);
});
