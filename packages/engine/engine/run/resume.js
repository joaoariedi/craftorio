// @ts-check
// Resume from a step (#250, from packages/engine/engine/workflow.js): what a run restarted from a stopped one
// reuses (and, #368, what a paused run records for it: pausedError, pausedRecord; startResumed
// yields before a resumed run's first step). `seedResume` (constructor) pre-seeds the previous run's step outputs, visits and
// instruction; `replayConfirmedGate` (start, #112) records the gate the owner confirmed in the
// Resume dialog as their decision; `resumeSession` continues an agent's previous provider
// conversation (#233: the CLI's running total seeded); `previousChildren` (#175) the child runs the
// previous run finished; `resumableSteps` the steps the supervisor may resume from;
// `runStateFromEvents` (#606) the state a resume needs, a pure function of the run's log.
// Recovery (#607) is not a resume: a run the app died in continues in its own folder, with its own id,
// at its last finished turn. `recoveryStateFromEvents` adds what that needs to the resume state (each
// step's last output, each session's last snapshot, the turn the crash cut); `seedRecovery`
// (constructor) puts it back in the engine, the gate clock included (`gateClockFromEvents`, #10), and the wait clock
// (`waitClockFromEvents`, `seedWaitClock`, #644: the pull request, a `wait:`'s polls, the engine off;
// #912: the waits for an account), the wait for an account it was in and the accounts out (`accountsFromEvents`, #912),
// `startRecovered` (start) records the recovery and the lost turn, after reopening the gate the run waited at
// as it was (#451, gates.js restoreGate). The service's start-up picks the runs (packages/engine/service/areas/recover.js). The worktree
// reuse is in packages/engine/engine/run/checkout.js (setupWorktree); the dialog and its channels in packages/engine/domains/supervisor/supervisor.js.

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { checkAttachments, emptyUsage, seedClaudeTotal } = require('../providers');
const { attemptSummary, noteToolCall } = require('./turns');
const { unknownUsd } = require('@craftorio/shared/session-cost');
const { slotAsksFromEvents } = require('../suite-slot');
const { outUntil } = require('../turn-account');
const { GATE } = require('./field-rules');
const { prMonitorSeed } = require('./transitions');
const { tryGit } = require('../git-exec');

// #368: what ends a run that pauses (the step loop, a gate left unanswered, children that paused):
// status `paused`, not an error (WorkflowRun#endOfError)
const pausedError = () => Object.assign(new Error('Paused after the current turn'), { paused: true });

function newRunId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomUUID().slice(0, 8)}`;
}

// #607: a recovered run keeps its own id; any other run gets a new one (WorkflowRun's constructor)
function runIdFor(recover) {
  return recover?.runId || newRunId();
}

// #606: the state a resume needs, a pure function of a run's events.jsonl (and its summary.json):
// { nextStep, visits, vars, sessions, handoffs, openGate }, the same as the WorkflowRun that recorded
// them holds in memory. Reads no file and changes nothing it is given (like upgradeRunRecord, #350).
// - visits: the highest visit started per step; the visit a run was cut or paused in, unfinished,
//   is not counted (WorkflowRun#endOfError); steps never visited are left out
// - nextStep: null once the run finished (or for an empty log); a paused run's summary.paused.step;
//   else the gate left open; else the step started or routed to last (`end`: null)
// - vars: those a resumed paused run carried in, then the `set:` of each step.transition; sessions: each agent's latest persistent session
//   (never the orchestrator's), from its latest snapshot (a session event or a turn's answer); handoffs: each agent's latest note
// - openGate: { step, approval_id } of an approval.requested no approval.resolved answered (or withdrew)
const visitKey = (ev) => `${ev.step_id}\n${ev.visit || 1}`;

// a session event: its snapshot's provider conversation, and the agent's latest persistent session
// (an ephemeral or handoff one is not the one the agent continues)
function reduceSession(acc, ev) {
  const s = ev.session;
  if (!s || s.agent === 'orchestrator') return;
  acc.providerIds.set(s.id, s.provider_session_id ?? null);
  if (ev.type === 'session.opened' && (!s.mode || s.mode === 'persistent')) acc.latestSession[s.agent] = s.id;
}

// one reducer per event type the resume state reads (#606); the others leave it as it is
const RUN_STATE_REDUCERS = {
  // #1078: the vars a resumed paused run carried in
  'workflow.started': (acc, ev) => { Object.assign(acc.vars, structuredClone(ev.carried_vars || {})); },
  'step.started': (acc, ev) => {
    acc.visits[ev.step_id] = Math.max(acc.visits[ev.step_id] || 0, ev.visit || 1);
    acc.lastStarted = ev;
    acc.cursor = ev.step_id;
  },
  'step.finished': (acc, ev) => { acc.finishedVisits.add(visitKey(ev)); },
  'step.transition': (acc, ev) => {
    acc.cursor = ev.to;
    Object.assign(acc.vars, structuredClone(ev.set || {}));
  },
  'session.opened': reduceSession,
  'session.updated': reduceSession,
  'session.closed': reduceSession,
  // a turn's answer records the provider conversation before session.updated (a run cut in between)
  'session.message_received': reduceSession,
  'handoff.saved': (acc, ev) => {
    if (ev.note) acc.handoffs[ev.agent] = { text: ev.note, step: ev.step_id, visit: ev.visit, path: ev.path ?? null };
  },
  // requestedAt (ms): when it was asked, for the gate clock (gateClockFromEvents, #10)
  'approval.requested': (acc, ev) => { acc.gates.set(ev.approval_id, { step: ev.step_id, approval_id: ev.approval_id, requestedAt: Date.parse(ev.ts) }); },
  'approval.resolved': (acc, ev) => { acc.gates.delete(ev.approval_id); },
  // #607: a recovery never answers the gate the crash left open: the gates opened before it are over,
  // and the run continues at the step it recovered at. #451: except the one it kept open as it was
  // (`kept_gate`, its approval id): still open, the same gate (a log written before #451 has none)
  'run.recovered': (acc, ev) => {
    for (const id of [...acc.gates.keys()]) if (id !== ev.kept_gate) acc.gates.delete(id);
    if (ev.step_id) acc.cursor = ev.step_id;
  },
  'workflow.finished': (acc, ev) => { acc.finished = ev; },
  // #148: vars the engine set outside a transition (run/setup.js decideAfterStep: `light_path: full`)
  log: (acc, ev) => { if (ev.vars) Object.assign(acc.vars, structuredClone(ev.vars)); },
};

// the step a resume runs next: none once the run finished; a paused run's summary.paused.step;
// else the gate left open, else the step started or routed to last
function nextStepOf(acc, open, summary) {
  const finished = acc.finished;
  if (finished?.status === 'paused') return summary?.paused?.step ?? finished.summary?.paused?.step ?? open?.step ?? null;
  if (finished) return null;
  return open?.step ?? (acc.cursor === 'end' ? null : acc.cursor);
}

function runStateFromEvents(events, summary = null) {
  /** @type {{ visits: Record<string, number>, vars: Record<string, any>, providerIds: Map<string, any>, latestSession: Record<string, string>, handoffs: Record<string, any>, gates: Map<string, any>, finishedVisits: Set<string>, lastStarted: any, cursor: any, finished: any }} */
  const acc = {
    visits: {}, vars: {}, providerIds: new Map(), latestSession: {}, handoffs: {}, gates: new Map(),
    finishedVisits: new Set(), lastStarted: null, cursor: null, finished: null,
  };
  for (const ev of events || []) RUN_STATE_REDUCERS[ev.type]?.(acc, ev);
  // the visit the run was cut or paused in, unfinished: not counted (a failed or stopped run keeps it)
  const cut = !acc.finished || acc.finished.status === 'paused';
  const step = acc.lastStarted?.step_id;
  if (cut && step && !acc.finishedVisits.has(visitKey(acc.lastStarted)) && --acc.visits[step] <= 0) delete acc.visits[step];
  const last = [...acc.gates.values()].pop();
  const open = last ? { step: last.step, approval_id: last.approval_id } : null;
  const sessions = Object.fromEntries(Object.entries(acc.latestSession).map(([agent, id]) => [agent, { session_id: id, provider_session_id: acc.providerIds.get(id) ?? null }]));
  return { nextStep: nextStepOf(acc, open, summary), visits: acc.visits, vars: acc.vars, sessions, handoffs: acc.handoffs, openGate: open };
}

// #651: who asked the run's last stop since its last recovery (its `run.stopping`): 'restart' (the engine
// stopped in order: a restart, an update, the app closed), 'owner' (Stop on the run, or the engine's own stop:
// a limit, the Oracle), or null (none: a crash, or a log written before #651)
function stopOf(events) {
  let by = null;
  for (const ev of events || []) {
    if (ev.type === 'run.recovered') by = null;
    else if (ev.type === 'run.stopping') by = ev.by || 'owner';
  }
  return by;
}

// #609: how a run got past the check of what its issue names as its design or contract (issue-preconditions.js), for the
// run that resumes it (supervisor.js resumeSpec) or, #938, recovers it: passed once a step started or the person went on
// without something; missing, what that was (its `contract_missing` log)
/**
 * @param {Array<Record<string, any>>} events
 * @returns {{ passed: boolean, missing: any[] | null }}
 */
function contractStateOf(events) {
  const missing = events.findLast((e) => e.type === 'log' && e.kind === 'contract_missing' && Array.isArray(e.missing))?.missing || null;
  return { passed: !!missing || events.some((e) => e.type === 'step.started'), missing };
}

// #651: a run stopped before its first step (no step started or routed to, not recovered at one, not finished):
// a recovery starts it from the beginning. Never a resumed run (workflow.started's `resumed_from`): it starts at
// the step it resumes from, with the owner's instruction, images, confirmed gate and conversations, which its log
// does not keep; from its first step it would redo the steps it carried, in the same worktree (resumedNotStarted)
function notStartedYet(events) {
  return !resumedNotStarted(events) && !startedOrEnded(events);
}

// #651: a run of Resume from step stopped before its first step: it stays interrupted (Resume from step continues it)
function resumedNotStarted(events) {
  return !!(events || []).find((ev) => ev.type === 'workflow.started')?.resumed_from && !startedOrEnded(events);
}

const startedOrEnded = (events) => (events || []).some((ev) => ['step.started', 'step.transition', 'workflow.finished'].includes(ev.type) || (ev.type === 'run.recovered' && ev.step_id));

// #10: the gate clock (#416) of a run rebuilt from its log, through the resume state's reducers (a
// gate opens and closes where it does for runStateFromEvents): the time waited with at least one gate
// open (total, closed intervals; since: the start of the interval still open, ms), the answered waits
// per step (gateWaits, as resolveApproval counts them: a withdrawn gate and the gate a resume
// confirmed are no wait) and the gate left open ({ step, requestedAt } ms, or null). A recovery closes
// the gates opened before it, and the clock with them (startRecovered does the same live); the gate
// it asks again keeps the time it was first asked (gates.js firstAskedAt), so its wait_ms counts it all.
const GATE_CLOCK_EVENTS = ['approval.requested', 'approval.resolved', 'run.recovered'];
/** @param {any[]} events @returns {{ total: number, since: number | null, gateWaits: Record<string, { waits: number, wait_ms: number }>, openGate: { step: string, requestedAt: number } | null }} */
function gateClockFromEvents(events) {
  const acc = { gates: new Map(), cursor: null };
  /** @type {Record<string, { waits: number, wait_ms: number }>} */
  const gateWaits = {};
  let total = 0;
  /** @type {number | null} */
  let since = null;
  /** @type {{ step: string, requestedAt: number } | null} */
  let carried = null; // the gate a recovery left open, until it is asked again
  for (const ev of events || []) {
    if (!GATE_CLOCK_EVENTS.includes(ev.type)) continue;
    const at = Date.parse(ev.ts);
    if (!Number.isFinite(at)) continue;
    // #451: a gate the recovery kept stays open in `gates` (its clock runs on): nothing to carry
    if (ev.type === 'run.recovered') carried = ev.gate && !ev.kept_gate ? [...acc.gates.values()].pop() || carried : null;
    if (ev.type === 'approval.resolved' && !ev.withdrawn && !ev.confirmed_at_resume && typeof ev.wait_ms === 'number' && ev.step_id) {
      const w = (gateWaits[ev.step_id] ??= { waits: 0, wait_ms: 0 });
      w.waits++;
      w.wait_ms += ev.wait_ms;
    }
    RUN_STATE_REDUCERS[ev.type](acc, ev);
    if (ev.type === 'approval.requested') {
      const asked = acc.gates.get(ev.approval_id);
      if (carried && carried.step === asked.step) asked.requestedAt = carried.requestedAt;
      carried = null;
    }
    if (acc.gates.size) since ??= at;
    else if (since != null) {
      total += Math.max(0, at - since);
      since = null;
    }
  }
  const open = [...acc.gates.values()].pop() || carried;
  return { total, since, gateWaits, openGate: open ? { step: open.step, requestedAt: open.requestedAt } : null };
}

// #644: the wait clock (costs.js syncWaitClock) of a run rebuilt from its log, from the events every log has (one
// written before #644 too): between two events the run waited when a gate was open, when it was in a pr_monitor step
// (`monitors`, the workflow's ids) with no agent turn running (a message_sent its message_received has not answered), when
// a `wait:` step (`waitSteps`) slept between its polls (a step.waiting, until its interval ends or the next event), and
// before a run.recovered (the engine off), or while an agent waited for an account with Accounts v2 on (#912, noteAccountWait)
// with no agent turn running. Overlaps count once. → { total (ms, up to the log's last event), since (the
// last event, ms: the engine is off from then on, until the recovery's own clock stops it), null for an empty log }
/** @param {any[]} events @param {{ monitors?: string[], waitSteps?: string[] }} [steps] @returns {{ total: number, since: number | null }} */
function waitClockFromEvents(events, { monitors = [], waitSteps = [] } = {}) {
  const gates = { gates: new Map(), cursor: null };
  const turns = new Map(); // `${session}\n${turn}` -> the open turn (noteTurnEvent)
  const accountWaits = new Map(); // #912: agent -> its open wait (noteAccountWait)
  let monitor = null;
  let sleepUntil = null;
  let total = 0;
  /** @type {number | null} */
  let prev = null;
  for (const ev of events || []) {
    const at = Date.parse(ev.ts);
    if (!Number.isFinite(at)) continue;
    if (prev != null && at > prev) total += idleBetween(prev, at, { gated: gates.gates.size > 0, off: ev.type === 'run.recovered', monitor: !!monitor && !turns.size, sleepUntil: Math.max(sleepUntil ?? 0, turns.size ? 0 : lastWaitEnd(accountWaits)) });
    if (GATE_CLOCK_EVENTS.includes(ev.type)) RUN_STATE_REDUCERS[ev.type](gates, ev);
    monitor = monitorAfter(monitor, ev, monitors);
    // the agent turns running: noteTurnEvent's rule, and a recovery (the crash cut them) or the run's end closes them all
    if (ev.type === 'run.recovered' || ev.type === 'workflow.finished') turns.clear();
    else noteTurnEvent(turns, ev);
    noteAccountWait(accountWaits, ev);
    sleepUntil = ev.type === 'step.waiting' && waitSteps.includes(ev.step_id) ? at + (+ev.interval_ms || 0) : null;
    prev = prev == null ? at : Math.max(prev, at);
  }
  return { total, since: prev };
}

// #644: the part of [from, to] the run waited (waitClockFromEvents)
function idleBetween(from, to, { gated, off, monitor, sleepUntil }) {
  if (gated || off || monitor) return to - from;
  return Math.max(0, Math.min(to, sleepUntil) - from);
}

// #912: the waits for an account still open after one event (agent -> { provider, reason, stepId, until } ms, and
// `exclusiveUse` when it comes from exclusive use, #917), of a run
// with Accounts v2 on (the only one that records `next_attempt`): a wait ends with the agent's next session, its step or
// the run. A recovery keeps it, as the recovered run goes on with it
function noteAccountWait(waits, ev) {
  if (ev.type === 'run.waiting_credits' && ev.next_attempt) {
    waits.set(ev.agent, {
      provider: ev.provider, reason: ev.reason, stepId: ev.step_id, until: Date.parse(ev.next_attempt),
      ...(ev.exclusive_use ? { exclusiveUse: ev.exclusive_use } : {}),
    });
  } else if (ev.type === 'session.opened') waits.delete(ev.session?.agent);
  else if (ev.type === 'step.finished') { for (const [agent, w] of waits) if (w.stepId === ev.step_id) waits.delete(agent); }
  else if (ev.type === 'workflow.finished') waits.clear();
}

const lastWaitEnd = (waits) => Math.max(0, ...[...waits.values()].map((w) => w.until));

// #912: what a run with Accounts v2 on knew of its accounts, from its log (a simulation's limits are nowhere else):
// - waits: the waits for an account still open, by agent (noteAccountWait)
// - out: account id -> until when (ms) its provider's limit lasts. The log's `usage_limit` line tells such a limit from one
//   of the account's own, which is read again at each choice. A wait says only the earliest return of every account: the
//   limited one may be tried that early. Under exclusive use (#917) that time can be the end of exclusive
//   use, so the account's own return is in `limited_until`; a wait that goes on after a restart does not repeat it
// - left: the accounts the run left and opened no session on since: it must not go back to one without a new choice
// typeOf: the type of a provider of the workflow, to read the reset time in its message
function accountsFromEvents(events, { cooldownMs, typeOf }) {
  const waits = new Map();
  const out = new Map();
  const left = new Set();
  const on = new Map(); // agent -> the account of its last session
  const limited = new Map(); // agent -> the account its provider stopped, until its next session, its fallback or a `limited_until`
  const leave = (id) => { if (id) left.add(id); };
  const steps = {
    'session.opened': ({ session }) => {
      on.set(session.agent, session.account_id);
      left.delete(session.account_id);
      limited.delete(session.agent);
    },
    log: (ev, at) => {
      if (ev.kind !== 'usage_limit' || !on.get(ev.agent)) return;
      limited.set(ev.agent, on.get(ev.agent));
      out.set(on.get(ev.agent), at + cooldownMs);
    },
    'agent.account_switch': (ev) => {
      leave(ev.from_id);
      if (ev.until && limited.get(ev.agent) === ev.from_id) out.set(ev.from_id, Date.parse(ev.until));
    },
    'agent.fallback': (ev, at) => {
      leave(on.get(ev.agent));
      if (limited.has(ev.agent)) out.set(limited.get(ev.agent), outUntil(typeOf(ev.from.split(':')[0]), ev.reason, cooldownMs, at));
      limited.delete(ev.agent); // the next fallback or wait is about the provider it moved to
    },
    'run.waiting_credits': (ev) => {
      leave(on.get(ev.agent));
      const back = ev.exclusive_use ? ev.limited_until : ev.next_attempt;
      if (back && limited.has(ev.agent) && ['usage-limit', 'out-of-credits'].includes(ev.reason)) out.set(limited.get(ev.agent), Date.parse(back));
      // #917: its own return is known: a fallback taken once exclusive use ends has no reset time in its message
      if (ev.limited_until) limited.delete(ev.agent);
    },
  };
  for (const ev of events || []) {
    steps[ev.type]?.(ev, Date.parse(ev.ts));
    noteAccountWait(waits, ev);
  }
  return { left, out, waits };
}

// #644: the pr_monitor step the run is in after one event (its step.started), null once another step starts or it ends
function monitorAfter(monitor, ev, monitors) {
  if (ev.type === 'step.started') return monitors.includes(ev.step_id) ? ev.step_id : null;
  if ((ev.type === 'step.finished' && ev.step_id === monitor) || ev.type === 'workflow.finished') return null;
  return monitor;
}


// #607: the resume state plus what a recovery continues with, a pure function of the run's log too:
// - outputs: each step's last finished output (an errored visit's excepted). The same rule as
//   resumeSpec's steps (packages/engine/domains/supervisor/supervisor.js): resumeSpec is meant to
//   read it from here (seedResume built on the reduction, #566's follow-up), not to grow a third copy
// - snapshots: each session's last snapshot (never the orchestrator's: the recovery opens its own)
// - lostTurns: [{ session_id, step_id, turn, attempt, calls, usage, costUsd, modelCalls }], the turns
//   the crash cut (a message_sent no message_received answered, its step still running: several in
//   an `agents:` step); calls: their tool calls [{ id, name, input, result? }], usage / costUsd /
//   modelCalls: what their stream's usage items reported (#233)
// - seq, nSession, nApproval: the highest event seq, session (sN) and gate (aN) numbers, so the
//   recovered run's ids follow on; startedAt: the run's workflow.started time; lastFinished: the step
//   that finished last (the recovered run's previous step)
// - openGateEvent: the approval.requested of openGate as recorded (#451), or null
// #651: an orderly stop (`run.stopping` by `restart`: the engine's restart, an update, the app closed) records each
// turn it cuts as a stopped attempt and closes its ephemeral session before the process ends: those turns are lost
// turns all the same, `recorded: true` (their cost is counted already). Each lost turn also has `since` (when its
// step's visit started) and `providerSessionId` (the provider conversation its stream named, or null).
function recoveryStateFromEvents(events) {
  const outputs = {};
  const snapshots = {};
  const instructionFiles = new Map();
  const turns = new Map(); // `${session}\n${turn}` -> the open turn
  const stopped = new Map(); // #651: the turns an orderly stop cut, by the same key
  const stepStarted = {}; // step id -> ts of its last step.started
  const num = (id, prefix) => +(new RegExp(`^${prefix}(\\d+)$`).exec(String(id ?? ''))?.[1] || 0);
  let seq = 0;
  let nSession = 0;
  let nApproval = 0;
  let started = null;
  let lastFinished = null;
  let restart = false;
  for (const ev of events || []) {
    seq = Math.max(seq, +ev.seq || 0);
    if (ev.type === 'workflow.started') started ??= ev;
    if (ev.type === 'step.started') stepStarted[ev.step_id] = ev.ts ?? null;
    if (ev.session?.id && ev.session.agent !== 'orchestrator') snapshots[ev.session.id] = ev.session;
    // The instructions log precedes the first turn, when session.opened has no file list yet.
    if (ev.type === 'log' && ev.kind === 'instructions' && Array.isArray(ev.files)) {
      instructionFiles.set(ev.session_id, ev.files);
    }
    nSession = Math.max(nSession, num(ev.session_id, 's'));
    nApproval = Math.max(nApproval, num(ev.approval_id, 'a'));
    if (ev.type === 'step.finished') {
      lastFinished = ev.step_id;
      if (!ev.error) outputs[ev.step_id] = ev.output ?? null;
      for (const [k, t] of stopped) if (t.step_id === ev.step_id) stopped.delete(k);
    }
    if (ev.type === 'run.stopping') restart = ev.by === 'restart';
    if (ev.type === 'run.recovered') { restart = false; stopped.clear(); }
    if (restart) noteStoppedTurns(turns, stopped, ev);
    noteTurnEvent(turns, ev);
  }
  for (const k of stopped.keys()) turns.delete(k);
  const lostTurns = [...turns.values(), ...stopped.values()].map((t) => ({ recorded: false, ...t, calls: [...t.calls.values()], since: stepStarted[t.step_id] ?? null }));
  const state = runStateFromEvents(events);
  // #451: the approval.requested of the gate left open, as it was recorded (the recovery keeps it)
  const id = state.openGate?.approval_id;
  const openGateEvent = id ? (events || []).findLast((e) => e.type === 'approval.requested' && e.approval_id === id) || null : null;
  return {
    ...state, outputs, snapshots, instructionFiles, lostTurns, seq, nSession, nApproval, lastFinished, openGateEvent,
    startedAt: started?.ts ? Date.parse(started.ts) : null,
  };
}

// #451: the gate a recovered run keeps as it was (its approval.requested, recoveryStateFromEvents' openGateEvent)
// when it waited at a workflow gate it recovers at, else null: an agent's question or an engine gate is
// asked again (their step does not open a gate by itself)
function keptGateOf(wf, state) {
  const gateStep = wf.steps.find((s) => s.id === state.openGate?.step);
  return gateStep && GATE.includes(gateStep.type) && state.nextStep === gateStep.id && !state.openGateEvent?.owner_only ? state.openGateEvent : null;
}

// the turns still open after one event (`${session}\n${turn}` -> the turn): a message_sent opens one,
// its message_received, its session's close or its step's end closes it
function noteTurnEvent(turns, ev) {
  const key = `${ev.session_id}\n${ev.turn}`;
  if (ev.type === 'step.finished') { for (const [k, t] of turns) if (t.step_id === ev.step_id) turns.delete(k); }
  else if (ev.type === 'session.message_sent') {
    turns.set(key, { session_id: ev.session_id, step_id: ev.step_id ?? null, turn: ev.turn, attempt: 1, calls: new Map(), usage: null, costUsd: null, modelCalls: 0, providerSessionId: null });
  } else if (ev.type === 'session.message_received') turns.delete(key);
  else if (ev.type === 'session.closed') { for (const [k, t] of turns) if (t.session_id === ev.session_id) turns.delete(k); }
  else if (ev.type === 'session.attempt_stopped' && turns.has(key)) {
    // a retry of the same turn after a stopped attempt: its own calls and usage only
    Object.assign(turns.get(key), { attempt: (ev.attempt || 1) + 1, calls: new Map(), usage: null, costUsd: null, modelCalls: 0 });
  } else if (ev.type === 'session.stream' && turns.has(key)) noteStreamItem(turns.get(key), ev.item || {});
}

// #651: after an orderly stop began, the turns it ends (their stopped attempt, or their session closed) are cut
// turns, kept as they were (`recorded`: the stop wrote what it knew of their cost)
function noteStoppedTurns(turns, stopped, ev) {
  const key = `${ev.session_id}\n${ev.turn}`;
  if (ev.type === 'session.attempt_stopped' && turns.has(key)) stopped.set(key, { ...turns.get(key), recorded: true });
  if (ev.type === 'session.closed') for (const [k, t] of turns) if (t.session_id === ev.session_id && !stopped.has(k)) stopped.set(k, { ...t, recorded: true });
}

// one stream item of a turn the crash may cut: its tool calls with their results, its model calls' usage
function noteStreamItem(t, item) {
  noteToolCall(t.calls, item);
  // #651: the provider conversation the turn ran in (a cut turn may continue in it)
  if (item.kind === 'session' && item.sessionId) t.providerSessionId = item.sessionId;
  if (item.kind !== 'usage') return;
  t.modelCalls++;
  t.usage ??= {};
  for (const [k, v] of Object.entries(item.usage || {})) if (typeof v === 'number') t.usage[k] = (t.usage[k] || 0) + v;
  if (typeof item.costUsd === 'number') t.costUsd = (t.costUsd || 0) + item.costUsd;
}

// Whether two conversations are on one account ({ id, name } each): by id (#908) when both have one, else by name (#312)
const sameAccount = (a, b) => (a.id && b.id ? a.id === b.id : (a.name || null) === (b.name || null));

// #651: whether a new session may continue the conversation a cut turn ran in (resume: { providerSessionId,
// provider, account, accountId }): the same provider, which resumes a conversation by its id (`resume_args`), the same
// account (#312: a conversation never moves to another one), and a real run
function cutConversation({ resume, session, providers, simulated }) {
  if (!resume?.providerSessionId || simulated || session.providerSessionId) return false;
  if (resume.provider !== session.provider) return false;
  if (!sameAccount({ id: resume.accountId, name: resume.account }, { id: session.accountId, name: session.account })) return false;
  return (providers?.[session.provider]?.resume_args || []).length > 0;
}

// #651: the work a cut turn left in its folder, read when the next turn starts: the commits since its step began
// (`since`, an ISO time) and the files changed and not committed; '' outside a git folder or with nothing to say
const WORK_LINES = 30;
async function folderWork(dir, since) {
  if (!dir || !(await tryGit(['rev-parse', '--is-inside-work-tree'], dir))) return '';
  const list = (out) => String(out || '').split('\n').filter((l) => l.trim());
  const commits = since ? list(await tryGit(['log', `--since=${since}`, '--format=%h %s', '-n', String(WORK_LINES + 1)], dir)) : [];
  const files = list(await tryGit(['status', '--porcelain', '--untracked-files=all'], dir));
  const shown = (title, rows) => [`${title}:${rows.length ? '' : ' none'}`, ...rows.slice(0, WORK_LINES).map((r) => `- ${r.trim()}`), ...(rows.length > WORK_LINES ? ['- …'] : [])];
  return [
    'The work in the folder now (git, read when this turn started):',
    ...(since ? shown('Commits since the step began', commits) : []),
    ...shown('Files changed and not committed', files),
  ].join('\n');
}

// #726: recovery of the same session keeps the prompt bytes already written for it.
function instructionsFromSnapshot(files, sessionId, runDir) {
  if (!Array.isArray(files)) return undefined;
  const file = files.length ? path.join(runDir, 'instructions', `${sessionId}.md`) : null;
  return !file || fs.existsSync(file) ? { files, file } : undefined;
}

// its provider account (#312), with its id and why it was picked (#908); the folder is never recorded
const accountFromSnapshot = (snap) => ({ account: snap.account || null, accountDir: null, accountId: snap.account_id || null, choiceReason: snap.choice_reason || null });

// #607: a session as the engine holds it, back from its last recorded snapshot (sessions.js openSession)
function sessionFromSnapshot(snap, runDir, loggedFiles) {
  const at = (v) => (v ? Date.parse(v) : null);
  return {
    id: snap.id, agent: snap.agent, provider: snap.provider, model: snap.model, effort: snap.effort || null,
    parentId: snap.parent_id ?? null, stepId: snap.step_id ?? null, mode: snap.mode || null,
    simulates: snap.simulates || null, fallbackFrom: snap.fallback_from || null, ...accountFromSnapshot(snap),
    openedAt: at(snap.opened_at) ?? Date.now(), closedAt: at(snap.closed_at),
    turns: snap.turns || 0, activeMs: snap.active_ms || 0, tokens: { ...emptyUsage(), ...(snap.tokens || {}) }, costUsd: snap.cost_usd || 0,
    status: snap.status || 'idle', providerSessionId: snap.provider_session_id ?? null, cwd: snap.cwd || null,
    ...(snap.estimated_cost_usd ? { estimatedUsd: snap.estimated_cost_usd } : {}),
    ...(snap.cost_not_recorded ? { costNotRecorded: true } : {}),
    ...(snap.cli_total_cost_usd != null ? { cliTotalUsd: snap.cli_total_cost_usd } : {}),
    ...(snap.cost_estimate ? { costEstimate: { ...snap.cost_estimate }, cliOnlyUsd: unknownUsd(snap.cost_estimate) || 0 } : {}),
    instructions: instructionsFromSnapshot(snap.instructions ?? loggedFiles, snap.id, runDir),
    lastTurnAt: at(snap.last_turn_at), contextTokens: snap.context_tokens ?? null, startContextTokens: snap.start_context_tokens ?? null,
  };
}

const methods = {
  // The start of a resumed run: it yields once first (#368: it may start at a gate, a run paused
  // there; its starter gets the new run's id before the gate opens, so it hears it asked again),
  // then records the gate the owner confirmed (replayConfirmedGate). #691: 'end' when the change already landed.
  async startResumed() {
    if (!this.resume) return null;
    await new Promise((resolve) => setImmediate(resolve));
    if (await this.landedAlready()) return 'end';
    this.replayConfirmedGate();
    return null;
  },

  // #691: a resumed run whose change is already on the base (resume.landed, the local merge an earlier attempt or a
  // run that resumed it recorded, service/areas/resume.js landedMerge) has nothing left to do: it says so and ends
  // well, instead of redoing the work on a branch that is gone and failing at a supervisor's gate.
  async landedAlready() {
    const landed = this.resume?.landed;
    const wt = this.worktree;
    if (!landed?.commit || !wt?.repo || !wt.base) return false;
    const refs = [`refs/heads/${wt.base}`, `refs/remotes/origin/${wt.base}`];
    let on = false;
    for (const ref of refs) on = on || (await tryGit(['merge-base', '--is-ancestor', landed.commit, ref], wt.repo)) !== null;
    if (!on) return false;
    const by = landed.runId && landed.runId !== this.resume.runId ? ` (merged by run ${landed.runId})` : '';
    const message = `The change of run ${this.resume.runId} is already on ${wt.base} as ${String(landed.commit).slice(0, 7)}${by}: nothing is left to do, the run ends here.`;
    this.emitEvent('log', { level: 'info', kind: 'already_landed', commit: landed.commit, base: wt.base, message });
    return true;
  },

  // Stops the run (WorkflowRun#start ends it). #651: `restart` (the engine stopping in order: a restart, an update,
  // the app closed) leaves it as a crash would, to be recovered at the next start; any other stop (Stop on the run,
  // a limit, the Oracle) ends it. Each is recorded first as `run.stopping { by }`, so a recovery tells them apart (stopOf).
  stop({ restart = false } = {}) {
    if (!this.abort.signal.aborted && ['pending', 'running'].includes(this.status)) {
      this.stoppedFor = restart ? 'restart' : 'owner';
      this.emitEvent('run.stopping', { by: this.stoppedFor });
    }
    this.abort.abort();
    for (const a of this.approvals.values()) a.reject(new Error('Cancelled'));
  },

  // #651: a run stopped for a restart ends here with no workflow.finished and no summary.json: its folder stays
  // `interrupted`, the workspace's active-run mark stays, and its cut turns are lost turns for the recovery
  // (recoveryStateFromEvents). Its processes in the worktree are stopped; nothing else is touched ('interrupted':
  // the service lets it go, areas/runs.js).
  async leaveForRestart() {
    await this.stopWorktreeProcesses('restart').catch(() => {});
    this.status = 'interrupted';
    this.emit('interrupted');
  },

  // #368: { paused: { step, next, at } } for a run that ended paused (summary.json, workflow.finished), else {}
  pausedRecord(status) {
    return status === 'paused' && this.paused ? { paused: this.paused } : {};
  },

  // The previous run's step outputs and visits (never the resumed step's own, except for a paused
  // run, #368: its steps are its finished visits, so the resumed step counts on from them), its
  // instruction as the resumed step's supervisor note, and the images pasted into it (#130: checked
  // here, copied at start, given to the first agent step).
  seedResume(resume) {
    if (!this.wf.steps.some((x) => x.id === resume.fromStep)) throw new Error(`Cannot resume: step "${resume.fromStep}" does not exist in this workflow.`);
    // #446: what it carried goes on its workflow.started (carried_steps), so a resume of this run
    // carries it again: its own events never finish the steps it did not run
    this.carriedSteps = {};
    for (const [id, v] of Object.entries(resume.steps || {})) {
      if (!this.ctx.steps[id] || (!resume.paused && id === resume.fromStep)) continue;
      Object.assign(this.ctx.steps[id], { output: v.output ?? null, outputs: v.output ? [v.output] : [], visits: v.visits || 1 });
      this.carriedSteps[id] = { output: v.output ?? null, visits: v.visits || 1 };
    }
    // #1078: a paused run goes on with its vars (the gates approved, the returns used, the UI review due), recorded
    // on its workflow.started (carried_vars) for its own resume or recovery. A resume from a step starts with none
    if (resume.paused) this.restoreVars(this.carriedVars = structuredClone(resume.vars || {}));
    // #148: the light path the previous run gave up stays given up (resumeSpec's `lightPath`)
    if (resume.lightPath === 'full') this.ctx.vars.light_path = 'full';
    this.restoreLightPath();
    if (resume.instruction) this.ctx.steps[resume.fromStep].supervisorNote = resume.instruction;
    // images pasted into the instruction (#130): checked here, copied at start, given to the first agent step
    this.resumeImages = checkAttachments(resume.images || []);
  },

  // #446: workflow.started's carried_steps, the earlier steps' outputs the resume carried in
  // ({ id: { output, visits } }), which resumeSpec gives back; undefined for a run that carried none
  carriedStepsField() {
    return this.carriedSteps && Object.keys(this.carriedSteps).length ? this.carriedSteps : undefined;
  },

  // #1078: workflow.started's carried_vars; undefined for a run that carried none
  carriedVarsField() {
    return this.carriedVars && Object.keys(this.carriedVars).length ? this.carriedVars : undefined;
  },

  // the vars of the run this one goes on from (seedResume, seedRecovery)
  restoreVars(vars) {
    Object.assign(this.ctx.vars, vars);
    // #613: a version waiting for its pull request (ship-transition.js shipRelease): the monitor's link and the
    // guard's "after the merge" come back with it
    if (vars.release_wait) this.ctx.release = structuredClone(vars.release_wait);
  },

  // #607: a recovered run's engine state from its log (recover: { events, worktree }), as the process
  // the app died in held it: each visited step's last output and visits, `vars`, the handoff notes,
  // every agent session (an open persistent one is the agent's again), the event, session and gate
  // counters, the progress trail and the attachments its workflow.started recorded, the gate clock and
  // gate waits (#10, gateClockFromEvents); any other run: none
  seedRecovery(recover) {
    this.recovered = null;
    if (!recover) return;
    const events = recover.events || [];
    const state = recoveryStateFromEvents(events);
    // #10: the time already waited at gates (the open one included), so checkLimits never counts it as work
    const clock = gateClockFromEvents(events);
    this.gateClock = { total: clock.total, since: clock.since };
    this.gateWaits = clock.gateWaits;
    this.seedWaitClock(events, clock);
    for (const [id, visits] of Object.entries(state.visits)) {
      const output = state.outputs[id] ?? null;
      if (this.ctx.steps[id]) Object.assign(this.ctx.steps[id], { output, outputs: output ? [output] : [], visits });
    }
    this.restoreVars(state.vars);
    this.restoreLightPath();
    for (const [agent, note] of Object.entries(state.handoffs)) this.handoffNotes.set(agent, note);
    this.seedAccounts(Object.values(state.snapshots), accountsFromEvents(events, { cooldownMs: this.accountCooldownMs, typeOf: (name) => this.wf.providers?.[name]?.type })); // #908, #912
    for (const snap of Object.values(state.snapshots)) {
      const s = sessionFromSnapshot(snap, this.runDir, state.instructionFiles.get(snap.id));
      // #312: the folder of the account that opened it; an account gone since keeps the conversation
      // behind (it never moves to another account): the agent opens a new session from its handoff note
      const goesOn = this.restoreSessionAccount(s);
      this.sessions.set(s.id, s);
      if (s.closedAt || (s.mode && s.mode !== 'persistent') || !goesOn) continue;
      this.agentSessions.set(s.agent, s.id);
      // #233: the CLI's running total of that conversation, so its next turn costs only its own part
      if (!this.machine.simulated && s.providerSessionId && s.cliTotalUsd != null) seedClaudeTotal(s.providerSessionId, s.cliTotalUsd);
    }
    this.seedChecksWait(events);
    this.seedOwnComments(events); // #819
    for (const ev of events) if (ev.type !== 'session.stream') this.trail.apply(ev);
    this.slotAsks = slotAsksFromEvents(events); // #645: its place in the line of the machine's suite slot
    Object.assign(this, { seq: state.seq, nSession: state.nSession, nApproval: state.nApproval, prevStepId: state.lastFinished });
    this.attachments = events.find((e) => e.type === 'workflow.started')?.attachments || {};
    const nextStep = this.recoveredStep(state, events);
    this.recovered = { nextStep, lostTurns: state.lostTurns, startedAt: state.startedAt, worktree: recover.worktree || null, from: state.seq, openGate: clock.openGate, issueContract: contractStateOf(events), keptGate: keptGateOf(this.wf, state) };
    // #809: recovered in its PR monitor: it holds no run slot from the start (another recovered run may
    // start before its first read), with its last card and when it last changed
    if (this.wf.steps.find((s) => s.id === nextStep)?.type === 'pr_monitor') Object.assign(this, prMonitorSeed(events, nextStep));
  },

  // the step a recovered run continues at (null: nothing left to run); #651: a run stopped before its first step
  // starts from the beginning; #938 so does one stopped at a gate before it (`issue_contract`, which is no step)
  recoveredStep(state, events) {
    if (state.nextStep && (this.wf.steps.some((s) => s.id === state.nextStep) || !notStartedYet(events))) return state.nextStep;
    return notStartedYet(events) ? this.startStepId() : null;
  },

  // #644: a recovered run's wait clock (seedRecovery): the time it waited for its pull request or checks and at its gates,
  // with the engine off from the log's last event to now (the recovery); it runs on only with a gate left open, as the
  // gate clock does (`clock`, gateClockFromEvents; startRecovered's sync settles it)
  seedWaitClock(events, clock) {
    const ids = (pick) => this.wf.steps.filter(pick).map((s) => s.id);
    const waited = waitClockFromEvents(events, { monitors: ids((s) => s.type === 'pr_monitor'), waitSteps: ids((s) => !!s.wait) });
    const now = Date.now();
    const off = waited.since == null ? 0 : Math.max(0, now - waited.since);
    this.waitClock = { total: waited.total + off, since: clock.since != null ? now : null };
  },

  // #646: a run that waited for its pull request's checks still says since when (wait-probe.js noteChecksWait)
  seedChecksWait(events) {
    const read = events.findLast((e) => ['step.probe', 'step.started', 'step.finished'].includes(e.type));
    const st = read?.type === 'step.probe' && read.since ? this.ctx.steps[read.step_id] : null;
    if (st) st.checksWait = { since: Date.parse(read.since) };
  },

  // #607: the start of a recovered run: `run.recovered` (never a second workflow.started: the run is
  // the same one), then each turn the crash cut (recordLostTurn).
  // #451: the gate the run waited at is open again before run.recovered (restoreGate: same id, message and
  // requested_at, no approval.requested), so the index and runs:active list it from that event on.
  startRecovered() {
    const r = this.recovered;
    const kept = r.keptGate && (!this.sensitivePaths?.length || this.sensitiveApproved)
      ? this.restoreGate(this.stepById(r.keptGate.step_id), r.keptGate) : null;
    this.emitEvent('run.recovered', {
      step_id: r.nextStep, after_seq: r.from, gate: !!r.nextStep && GATE.includes(this.wf.steps.find((s) => s.id === r.nextStep)?.type),
      ...(kept ? { kept_gate: kept } : {}),
      lost_turns: r.lostTurns.map((t) => ({ session_id: t.session_id, step_id: t.step_id, turn: t.turn })),
    });
    // #10: the gates open before the recovery are over (gateClockFromEvents): the time waited at them
    // stays gate time, and a gate the recovered step asks again starts the clock again
    this.syncGateClock();
    for (const lost of r.lostTurns) this.recordLostTurn(lost);
    // #811: a fix round the restart cut (prMonitorSeed) ends failed, so the card offers "Ask for a fix" again
    const cut = this.prFixInterrupted;
    if (cut) {
      this.prFixInterrupted = null;
      this.emitEvent('pr.fix', { step_id: r.nextStep, ...cut, status: 'failed', reason: 'the app restarted during the fix' });
    }
  },

  // #10: a step visit starts (runStep): only the recovered step's first visit asks the open gate again
  // with its first requested_at (gates.js firstAskedAt); a later visit asks a new gate
  noteRecoveredVisit() {
    const r = this.recovered;
    if (!r) return;
    if (r.visited) r.openGate = null;
    r.visited = true;
  },

  // #607: a turn the crash cut, recorded as a stopped attempt with what its stream reported (#233,
  // countStoppedAttempt; nothing reported: its cost is not recorded) and told to the agent's next turn
  // of that step as a <previous_attempt> block (runAgentStep, st.lostTurns by agent). Its ephemeral or
  // handoff session closes; a persistent one stays the agent's.
  // #651: a turn an orderly stop cut (`lost.recorded`) was recorded as stopped and its session closed by the stop
  // itself: only what it did is told. The note keeps the conversation it ran in (`resume`), which its next turn
  // continues when it can (cutConversation), and when its step began (`since`, for the commits made since).
  recordLostTurn(lost) {
    const session = this.sessions.get(lost.session_id);
    if (!session) return;
    const err = Object.assign(new Error(lost.recorded
      ? 'the engine was stopped in order (a restart, an update or the app closed) during this turn; the run was recovered at the next start'
      : 'the app stopped during this turn; the run was recovered at the next start'), {
      partial: { usage: lost.usage, costUsd: lost.costUsd, modelCalls: lost.modelCalls },
    });
    const st = lost.step_id && this.ctx.steps[lost.step_id];
    const note = () => ({
      text: attemptSummary(new Map(lost.calls.map((c) => [c.id, c])), err, lost.attempt), since: lost.since || null,
      resume: lost.providerSessionId ? { providerSessionId: lost.providerSessionId, provider: session.provider, account: session.account || null, accountId: session.accountId || null } : null,
    });
    // a persistent session cut in its first turn has no conversation recorded yet: the stream named it
    if (lost.providerSessionId && !session.closedAt && !session.providerSessionId) session.providerSessionId = lost.providerSessionId;
    if (lost.recorded) {
      if (st) (st.lostTurns ??= {})[session.agent] = note();
      return;
    }
    const agent = { ...(this.wf.defaults || {}), ...(this.wf.agents[session.agent] || {}) };
    const at = { session, agent, stepId: lost.step_id, turn: lost.turn, attempt: lost.attempt };
    if (!this.countStoppedAttempt(at, err).note) {
      // nothing reported by its stream: still recorded, its cost "not recorded" rather than 0
      session.costNotRecorded = true;
      this.emitEvent('session.attempt_stopped', {
        session_id: session.id, turn: lost.turn, step_id: lost.step_id, attempt: lost.attempt, error: err.message, usage: null, model_calls: 0,
        cost_usd: null, estimated: false, cost_not_recorded: true, session: this.snapshot(session),
      });
    }
    if (session.mode && session.mode !== 'persistent') this.closeSession(session, 'failed');
    if (st) (st.lostTurns ??= {})[session.agent] = note();
  },

  // #651: what the agent's turn of the step is told of its turn a stop or a crash cut (recordLostTurn), or null:
  // { text: the <previous_attempt> block with the work in its folder now (the commits since its step began, the
  // files changed and not committed), resume } — consumed, once per agent
  async lostTurnNote(st, agentName) {
    const lost = st.lostTurns?.[agentName];
    if (!lost) return null;
    delete st.lostTurns[agentName];
    if (typeof lost === 'string') return { text: lost, resume: null };
    const dir = this.workingDir({ ...(this.wf.defaults || {}), ...(this.wf.agents[agentName] || {}) });
    const work = await folderWork(dir, lost.since);
    return { text: work ? lost.text.replace('</previous_attempt>', `${work}\n</previous_attempt>`) : lost.text, resume: lost.resume };
  },

  // #651: whether a new session continues the provider conversation its agent's cut turn ran in (cutTurn: the
  // step's lostTurnNote): its provider can resume one (`resume_args`, e.g. claude --resume <id>; never
  // --continue, "the folder's last conversation": several sessions share a machine), on the same provider and
  // account, never in a simulation. Then the session takes that conversation and its turn is not its first.
  // Decided once, at the first turn after the cut one (the prompt still carries the step and the block); a fresh
  // session only.
  continueCutConversation(session, cutTurn) {
    if (!cutTurn || cutTurn.used) return false;
    cutTurn.used = true;
    const r = cutTurn.resume;
    if (session.turns || !cutConversation({ resume: r, session, providers: this.wf.providers, simulated: this.machine.simulated })) return false;
    session.providerSessionId = r.providerSessionId;
    session.turns = Math.max(session.turns, 1);
    this.emitEvent('log', { level: 'info', kind: 'cut_turn_continued', step_id: session.stepId, agent: session.agent, session_id: session.id, message: `[${session.agent}] continues the conversation its cut turn ran in (${r.providerSessionId}).` });
    return true;
  },

  // the owner confirmed, in the Resume from step dialog, a gate the previous run decided (#112):
  // recorded as the owner's decision; automation never sets `confirmedGate`
  replayConfirmedGate() {
    const confirmed = this.resume?.confirmedGate;
    if (confirmed) {
      const out = this.ctx.steps[confirmed.step]?.output || {};
      const data = out.choice !== undefined ? { choice: out.choice } : { approved: out.approved !== false };
      this.emitEvent('approval.resolved', {
        approval_id: `resume-${confirmed.step}`, step_id: confirmed.step, ...data, by: 'owner', confirmed_at_resume: true,
        note: 'confirmed at resume', wait_ms: 0, ...(confirmed.commit ? { commit: confirmed.commit } : {}),
      });
    }
  },

  // resumed run: continue the agent's previous conversation (its system prompt is already there),
  // only for its first session in this run, and only on the account that opened it (#312: a
  // conversation never moves to another account; the agent starts from its handoff note instead)
  resumeSession(agentName, session, persistent) {
    this.resumeSessions ??= { ...(this.resume?.sessions || {}) };
    const opened = { id: this.resume?.sessionAccountIds?.[agentName], name: this.resume?.sessionAccounts?.[agentName] };
    const same = sameAccount(opened, { id: session.accountId, name: session.account });
    const previous = persistent && !this.machine.simulated && same && this.resumeSessions[agentName];
    delete this.resumeSessions[agentName];
    if (previous) {
      session.providerSessionId = previous; session.turns = 1;
      // #233: the CLI's running total of that session, so the next turn costs only its own part
      seedClaudeTotal(previous, this.resume?.cliTotals?.[previous]);
    }
  },

  // The agent steps the run went through: where the supervisor may resume it.
  resumableSteps() {
    return this.wf.steps.filter((s) => !GATE.includes(s.type) && this.ctx.steps[s.id]?.visits > 0).map((s) => s.id);
  },

  // A resumed run (#175): the children the previous run started for the step it resumes from, by item
  // index ({ <index>: { run_id, status, label } }, the latest per index), the first time it runs that step
  // only (a later visit starts its children afresh); null when there are none.
  previousChildren(step) {
    const r = this.resume;
    if (!r?.childRuns?.length || r.fromStep !== step.id || this.previousChildrenUsed) return null;
    this.previousChildrenUsed = true;
    const out = {};
    for (const c of r.childRuns) if (c.step_id === step.id && c.run_id) out[c.index ?? 0] = { run_id: c.run_id, status: c.status, label: c.label ?? null };
    return Object.keys(out).length ? out : null;
  },
};

module.exports = {
  accountsFromEvents,
  contractStateOf,
  cutConversation,
  folderWork,
  gateClockFromEvents,
  methods,
  newRunId,
  notStartedYet,
  pausedError,
  recoveryStateFromEvents,
  resumedNotStarted,
  runIdFor,
  runStateFromEvents,
  stopOf,
  waitClockFromEvents,
};
