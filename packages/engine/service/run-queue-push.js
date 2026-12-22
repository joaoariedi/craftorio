// @ts-check
// #657: the run queue pushed to the windows as it changes (event runs:queue-changed, every project's queue, the answer
// of runs:queue without a project), so no window asks for it in a loop. Built by areas/runs.js over run-queue.js: at
// most one push per PUSH_MS after what moves the queue (a run's gate, step, start or end, a run waiting for a slot),
// plus one look every LOOK_MS for what no event says (a roadmap item no slot lets start), which the windows share.
// Pushed only when the queue changed, its "since" times apart; nothing is read while nobody listens.

'use strict';

const { timedAs } = require('../engine/blocking');

const PUSH_MS = 250;
const LOOK_MS = 5000;
const EVENT = 'runs:queue-changed';
// the run events that can move the queue (a turn's stream never does)
const CHANGES = new Set(['approval.requested', 'approval.resolved', 'run.recovered', 'step.finished', 'step.probe', 'step.started', 'workflow.finished', 'workflow.resumed', 'workflow.started']);

/**
 * @param {{ runQueue: () => { queued: any[], waiting: any[], documents: any[] }, ctx: any, pushMs?: number, lookMs?: number }} deps
 * @returns {{ queueMoved: () => void, stopQueuePush: () => void }}
 */
function createRunQueuePush({ runQueue, ctx, pushMs = PUSH_MS, lookMs = LOOK_MS }) {
  const { events } = ctx;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let pushed = '';

  function look() {
    if (!ctx.ws || !events.listenerCount(EVENT)) return;
    try {
      const queue = runQueue();
      const key = JSON.stringify(queue, (name, value) => (name === 'since' ? undefined : value));
      if (key === pushed) return;
      pushed = key;
      events.emit(EVENT, queue);
    } catch (e) { console.error('run queue push:', e instanceof Error ? e.message : e); }
  }
  function queueMoved() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; look(); }, pushMs);
    timer.unref?.();
  }

  const moved = timedAs('run queue push', queueMoved);
  events.on('run:event', (/** @type {any} */ ev) => { if (CHANGES.has(ev?.type)) moved(); });
  for (const name of ['backlog:changed', 'run:meta', 'settings:changed']) events.on(name, moved);
  const beat = setInterval(timedAs('run queue push', look), lookMs);
  beat.unref?.();

  return {
    queueMoved,
    stopQueuePush: () => {
      clearInterval(beat);
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

module.exports = { createRunQueuePush };
