// One whole suite at a time per machine (#455): a whole-suite round of the suite step (suite-step.js
// runSuite's `slot`) waits for the machine-wide `suite` slot (machine-slot.js) before its command and
// frees it when the command ends, however it ends; the command's child inherits it (SUITE_SLOT_ENV).
// A focused (`files`) or simulated round never takes it. `suiteSlotRun` returns the `run` to call (#610: the time it
// waited goes into the round's output, `slot_waited_ms`).
// #645: the turns go in order of arrival (machine-slot.js). A run's wait is told with its place in the line
// and who is ahead: the `suite_slot` log (again when the place changes) and `run.suiteWait` { holder, place,
// ahead } for the Roadmap, until its turn comes (a `suite_slot_turn` log). The log's `asked_at` is when the
// run first asked: a recovered run whose wait the restart cut asks with it again (slotAsksFromEvents).

const fs = require('fs');
const {
  acquireSlot,
  lineText,
  machineSlotDir,
  SUITE_MAX_HOLD_MS,
  SUITE_SLOT,
  SUITE_SLOT_ENV,
} = require('./machine-slot');

// slot: { dir, holder, onWait(holder, queue), onEnd(held), pollMs, askedAt() }; the wait ends with the signal
// (throws 'Cancelled'); onEnd: the slot taken, or null when the wait ended without it.
// #465: the wait is written to the round's log when it starts (its live terminal shows it), and as its place changes.
// #610 out: the round's output, which records a wait of a second or more as `slot_waited_ms` (not the round's time)
async function suiteSlotRun({ slot, mock, scope, signal, logFile, run, out = null }) {
  if (mock || !slot || scope === 'files') return run;
  const onWait = (holder, queue) => {
    if (logFile) {
      try { fs.appendFileSync(logFile, `# waiting for the suite slot (run ${holder?.holder || '?'}, pid ${holder?.pid ?? '?'}): ${lineText(queue)}\n`); } catch { /* the log is a convenience */ }
    }
    slot.onWait?.(holder, queue);
  };
  let held = null;
  try {
    held = await acquireSlot(SUITE_SLOT, {
      dir: slot.dir, holder: slot.holder, onWait, pollMs: slot.pollMs, signal, waitMs: 2 * SUITE_MAX_HOLD_MS, askedAt: slot.askedAt?.(),
    });
  } finally {
    slot.onEnd?.(held);
  }
  if (held.waitedMs >= 1000 && logFile) fs.appendFileSync(logFile, `# waited ${Math.round(held.waitedMs / 1000)} s for the suite slot\n`);
  if (held.waitedMs >= 1000 && out) out.slot_waited_ms = held.waitedMs;
  return async (opts) => {
    try {
      return await run({ ...opts, env: { ...opts.env, [SUITE_SLOT_ENV]: held.token } });
    } finally {
      held.release();
    }
  };
}

// runSuite's `slot` option for a run's step ({} on a simulated machine): the machine-wide folder,
// the run as holder, and a log event naming whose round it waits for (#455; #495's base suite too) and its
// place in the line (#645), in the interface language on the screens (message_key, #110).
function suiteSlotOption(run, stepId) {
  if (run.machine?.simulated) return {};
  const onWait = (holder, queue) => {
    const who = { step: stepId, holder: holder?.holder || '?', pid: holder?.pid ?? '?' };
    run.suiteWait = { holder: holder?.holder || null, place: queue.place, ahead: queue.ahead };
    run.emitEvent('log', {
      level: 'info', kind: 'suite_slot', step_id: stepId, message: `${stepId}: waiting for the suite slot (run ${who.holder}, pid ${who.pid}): ${lineText(queue)}`,
      ...(queue.place > 1
        ? { message_key: 'engine.suite_slot_waiting', message_params: { ...who, place: queue.place, ahead: queue.ahead.join(', ') } }
        : { message_key: 'engine.suite_slot_waiting_next', message_params: who }),
      place: queue.place, asked_at: new Date(queue.asked).toISOString(),
    });
  };
  const onEnd = (held) => {
    const waited = run.suiteWait || run.slotAsks?.[stepId];
    run.suiteWait = null;
    // a wait that ended without its turn (the app closing, a stop) keeps when it asked
    if (!held || !waited) return;
    delete run.slotAsks?.[stepId];
    const seconds = Math.round(held.waitedMs / 1000);
    run.emitEvent('log', {
      level: 'info', kind: 'suite_slot_turn', step_id: stepId, message: `${stepId}: its turn for the suite slot came after ${seconds} s`,
      message_key: 'engine.suite_slot_turn', message_params: { step: stepId, seconds }, waited_ms: held.waitedMs,
    });
  };
  return { slot: { dir: machineSlotDir(), holder: run.runId, onWait, onEnd, askedAt: () => run.slotAsks?.[stepId] } };
}

/** When each step first asked for the suite slot (ms), for the waits a run's log leaves open: { <step id>: ms }. */
function slotAsksFromEvents(events) {
  const asks = /** @type {Record<string, number>} */ ({});
  for (const ev of events || []) {
    if (ev.type === 'log' && ev.kind === 'suite_slot' && ev.asked_at) asks[ev.step_id] = Date.parse(ev.asked_at);
    else if (ev.type === 'step.finished' || (ev.type === 'log' && ev.kind === 'suite_slot_turn')) delete asks[ev.step_id];
  }
  return asks;
}

module.exports = {
  slotAsksFromEvents,
  suiteSlotOption,
  suiteSlotRun,
};
