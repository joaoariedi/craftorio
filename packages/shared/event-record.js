// @ts-check
// The event recorder (#999): the one way any module says what happened, under a stable name, without changing
// what its caller receives. Nothing here throws, waits, writes to disk or removes secrets: the hub that connects
// does the last two. Dual-load (Node + <script>), so it requires nothing.
//   recordEvent(event)                        any kind: failure, success, progress, decision or wait
//   recordFailure(error, event)               a failure; returns the same error, so the code can throw it again
//   expectedFailure(error, { code, reason })  a condition the code expects: not recorded when the error has that
//       code and a reason is given, recorded as a failure otherwise; returns the same error
//   recordAtBoundary(error, event, from)      a failure at a shared door (#1010: a channel, a web request, a notice):
//       nothing for a refused input (status 4xx), an error already recorded or one from a door that records its
//       own (`from`), `shared.unclassified.failed` for one with no readable message, else `event`; same error back
//   recordsItsFailures(fn, mark)              marks (or tells) a function as a door that records its own failures
//   refusedStatus(error)                      the 4xx status of a refused input, else null
//   failureMessage(error)                     the text a caller is answered with; never throws
//   isRecorded(error)                         whether recordFailure already recorded this error object
//   connectHub(receive)                       hands `receive` each record: the ones that waited, then the new ones
// #1010: an error recordFailure recorded is marked in a WeakSet, never on the error itself (its fields, keys and JSON
// stay byte-identical, a frozen one works too), and a second recordFailure of it adds nothing (R18: one occurrence
// across layers). A primitive cannot be marked: the door it crosses next skips it because the function it came
// from records its own failures (recordsItsFailures), so a call is still one occurrence and two calls are two.
// Names are `module.action.result`, listed in packages/engine/domains/events/event-catalog.js. The recorder does
// not check them (shared may not require the engine): an unknown name is recorded as it is.
// Without a hub, records wait in memory. The queue first keeps no more evidence (EVIDENCE_KEPT), then joins
// repeats into one record whose `count` is their sum (QUEUE_LIMIT). A record that joins different scopes keeps no
// data of any of them (#1002): no cause, evidence, correlation, actions or screen.
(function (root) {
  const SCHEMA = 1;
  const KINDS = ['failure', 'success', 'progress', 'decision', 'wait'];
  // Kinds that stand until something closes them; the others are only noted.
  const OPEN_KINDS = ['failure', 'wait'];
  const EVIDENCE_LIMIT = 16 * 1024; // bytes of the evidence as JSON
  const TEXT_LIMIT = 2000; // characters of a name, a cause or an id
  const CUT_STEPS = [4000, 1000, 200]; // characters each text of the evidence keeps, until it fits
  const LIST_LIMIT = 20; // actions of a record
  const EVIDENCE_KEPT = 200; // waiting records that keep their evidence
  const QUEUE_LIMIT = 1000; // waiting records
  const UNCLASSIFIED = { module: 'shared', name: 'shared.unclassified.failed' };
  const OVERFLOWED = { module: 'shared', name: 'shared.queue.overflowed' };

  /**
   * @typedef {{ facts: Record<string, any>, refs: any[], truncated: boolean, redacted: boolean }} Evidence
   * @typedef {{ kind: string, projectId: string | null, itemId: string | null, runId: string | null }} Scope
   * @typedef {{
   *   schema: number, id: string, kind: string, name: string, module: string, scope: Scope,
   *   correlation: { id: string | null, subject: string | null, parentEventId: string | null, channel: string | null },
   *   time: { occurredAt: string, recordedAt: string | null, lastSeenAt: string },
   *   count: number, cause: string | null, evidence: Evidence, actions: any[], context: { screen: string | null },
   *   routing: { state: string, consumers: string[] },
   *   resolution: { state: string, by: string | null, at: string | null, previousId: string | null },
   * }} EventRecord
   * @typedef {{
   *   name: string, module: string, kind?: string, scope?: Partial<Scope>, cause?: string | null,
   *   correlation?: Partial<EventRecord['correlation']>, evidence?: Partial<Evidence>, actions?: any[],
   *   context?: { screen?: string | null },
   * }} EventInput
   */

  let sequence = 0;
  /** The errors already recorded (#1010): the mark lives here, never on the error. @type {WeakSet<object>} */
  const recorded = new WeakSet();
  /** The functions that record their own failures (#1010, recordsItsFailures). @type {WeakSet<Function>} */
  const doors = new WeakSet();

  /** @param {unknown} value @returns {value is object} */
  const markable = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

  /**
   * Whether recordFailure already recorded this error (#1010). False for a primitive, which cannot be marked.
   * @param {unknown} error
   * @returns {boolean}
   */
  function isRecorded(error) {
    return markable(error) && recorded.has(error);
  }

  /** A field of any value, undefined when it cannot be read (a getter that throws). @param {any} from @param {string} key @returns {any} */
  function field(from, key) {
    try {
      return from === null || from === undefined ? undefined : from[key];
    } catch {
      return undefined; // unreadable: the record goes on without the field
    }
  }

  /** @param {unknown} value @returns {string | null} */
  function text(value) {
    if (typeof value === 'number') return String(value);
    return typeof value === 'string' && value ? value.slice(0, TEXT_LIMIT) : null;
  }

  /** A copy as plain JSON data; undefined when the value has none (circular, a function). @param {any} value @returns {any} */
  function plain(value) {
    try {
      const json = JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? String(v) : v));
      return json === undefined ? undefined : JSON.parse(json);
    } catch {
      return undefined; // circular or unreadable: the caller marks the evidence as truncated
    }
  }

  /** @param {any} value @returns {string[]} */
  function keysOf(value) {
    try {
      return value && typeof value === 'object' ? Object.keys(value) : [];
    } catch {
      return []; // a proxy that refuses to be listed
    }
  }

  /** @param {Evidence} evidence */
  function fits(evidence) {
    const json = JSON.stringify(evidence);
    return json.length <= EVIDENCE_LIMIT && new TextEncoder().encode(json).length <= EVIDENCE_LIMIT;
  }

  /** The evidence within its limit: its texts are shortened first, and it is emptied when that is not enough. @param {Evidence} evidence @returns {Evidence} */
  function capped(evidence) {
    if (fits(evidence)) return evidence;
    const json = JSON.stringify({ ...evidence, truncated: true });
    for (const size of CUT_STEPS) {
      const cut = JSON.parse(json, (_key, v) => (typeof v === 'string' ? v.slice(0, size) : v));
      if (fits(cut)) return cut;
    }
    return withoutEvidence(evidence);
  }

  /** @param {Evidence} evidence @returns {Evidence} */
  const withoutEvidence = (evidence) => ({ facts: {}, refs: [], truncated: true, redacted: evidence.redacted });

  /** @param {any} given @param {Record<string, any>} known facts the recorder adds @returns {Evidence} */
  function evidenceOf(given, known) {
    const from = field(given, 'facts');
    const refsFrom = field(given, 'refs');
    /** @type {[string, any][]} */
    const facts = keysOf(from).map((key) => [key, plain(field(from, key))]);
    const refs = keysOf(refsFrom).map((key) => plain(field(refsFrom, key)));
    const lost = facts.some(([, v]) => v === undefined) || refs.includes(undefined);
    return capped({
      facts: { ...known, ...Object.fromEntries(facts.filter(([, v]) => v !== undefined)) },
      refs: refs.filter((ref) => ref !== undefined),
      truncated: lost || field(given, 'truncated') === true,
      redacted: field(given, 'redacted') === true,
    });
  }

  /** @param {any} given @returns {any[]} */
  const actionsOf = (given) => keysOf(given).slice(0, LIST_LIMIT)
    .map((key) => plain(field(given, key)))
    .filter((action) => action !== undefined && JSON.stringify(action).length <= TEXT_LIMIT);

  /** @param {any} given @returns {Scope} */
  function scopeOf(given) {
    const projectId = text(field(given, 'projectId'));
    return {
      kind: text(field(given, 'kind')) || (projectId ? 'project' : 'global'),
      projectId,
      itemId: text(field(given, 'itemId')),
      runId: text(field(given, 'runId')),
    };
  }

  /** @param {any} given @returns {EventRecord['correlation']} */
  const correlationOf = (given) => ({
    id: text(field(given, 'id')),
    subject: text(field(given, 'subject')),
    parentEventId: text(field(given, 'parentEventId')),
    channel: text(field(given, 'channel')),
  });

  function newId() {
    sequence += 1;
    return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}_${sequence.toString(36)}`;
  }

  /**
   * The record of an event, with the facts as they are now. Whatever cannot be read takes its default.
   * @param {any} event @param {{ kind?: string, cause?: string | null, facts?: Record<string, any> }} [known]
   * @returns {EventRecord}
   */
  function recordOf(event, known = {}) {
    const given = known.kind || field(event, 'kind');
    const kind = KINDS.includes(given) ? given : 'failure';
    const now = new Date().toISOString();
    return {
      schema: SCHEMA,
      id: newId(),
      kind,
      name: text(field(event, 'name')) || UNCLASSIFIED.name,
      module: text(field(event, 'module')) || UNCLASSIFIED.module,
      scope: scopeOf(field(event, 'scope')),
      correlation: correlationOf(field(event, 'correlation')),
      time: { occurredAt: now, recordedAt: null, lastSeenAt: now },
      count: 1,
      cause: text(field(event, 'cause')) || known.cause || null,
      evidence: evidenceOf(field(event, 'evidence'), known.facts || {}),
      actions: actionsOf(field(event, 'actions')),
      context: { screen: text(field(field(event, 'context'), 'screen')) },
      routing: { state: 'unmapped', consumers: [] },
      resolution: { state: OPEN_KINDS.includes(kind) ? 'open' : 'noted', by: null, at: null, previousId: null },
    };
  }

  // The queue. A full one moves to the next way of joining records, and stays there until it is delivered.
  /** @type {((record: EventRecord) => string)[]} */
  const JOIN_BY = [
    (r) => r.id,
    (r) => JSON.stringify([r.kind, r.module, r.name, r.scope]),
    (r) => JSON.stringify([r.kind, r.module, r.name]),
  ];
  /** @type {Map<string, EventRecord>} */
  let queue = new Map();
  let joinBy = 0;
  let evidenceHeld = 0;
  /** @type {((record: EventRecord) => unknown) | null} */
  let hub = null;
  let delivering = false;
  /** The answers of an asynchronous hub still awaited. @type {Promise<void> | null} */
  let answering = null;

  /** @param {Evidence} evidence */
  const hasEvidence = ({ facts, refs }) => refs.length > 0 || Object.keys(facts).length > 0;

  /** @param {EventRecord} held @param {EventRecord} repeat */
  function join(held, repeat) {
    held.count += repeat.count;
    held.time.lastSeenAt = repeat.time.lastSeenAt;
    // the repeat's evidence is dropped
    if (repeat.evidence.truncated || hasEvidence(repeat.evidence)) held.evidence.truncated = true;
    if (JSON.stringify(held.scope) === JSON.stringify(repeat.scope)) return;
    // of several scopes: what is left of one of them would show in the history of all (#1002)
    held.scope = scopeOf(null);
    held.cause = null;
    held.correlation = correlationOf(null);
    if (hasEvidence(held.evidence)) {
      held.evidence = withoutEvidence(held.evidence);
      evidenceHeld -= 1; // its place is free for another record
    }
    held.actions = [];
    held.context = { screen: null };
  }

  /** @param {EventRecord} record */
  function keep(record) {
    if (hasEvidence(record.evidence)) {
      if (evidenceHeld < EVIDENCE_KEPT) evidenceHeld += 1;
      else record.evidence = withoutEvidence(record.evidence);
    }
    queue.set(JOIN_BY[joinBy](record), record);
  }

  /** @param {EventRecord} record */
  function enqueue(record) {
    const held = queue.get(JOIN_BY[joinBy](record));
    if (held) join(held, record);
    else if (queue.size < QUEUE_LIMIT) keep(record);
    else if (joinBy < JOIN_BY.length - 1) {
      const waiting = [...queue.values(), record];
      emptyQueue(joinBy + 1);
      waiting.forEach(enqueue);
    } else overflow(record);
  }

  /** No room for another name: one record counts all of them. @param {EventRecord} record */
  function overflow(record) {
    const held = queue.get(OVERFLOWED.name) || { ...recordOf({ ...OVERFLOWED, kind: 'failure' }), count: 0 };
    queue.set(OVERFLOWED.name, held);
    join(held, record);
  }

  /** @param {number} nextJoinBy */
  function emptyQueue(nextJoinBy) {
    queue = new Map();
    joinBy = nextJoinBy;
    evidenceHeld = 0;
  }

  /** The hub's answer when it is asynchronous, as a promise that never rejects. @param {EventRecord} record @returns {Promise<void> | null} */
  function send(record) {
    try {
      const answer = hub && hub(record);
      // the hub answers for its own failures: recording one here would loop
      return typeof field(answer, 'then') === 'function' ? Promise.resolve(answer).then(() => {}, () => {}) : null;
    } catch {
      return null; // the same, for a hub that throws at once
    }
  }

  /**
   * Hands the hub what waits. An event recorded before the hub has answered waits too, as it may be the hub's own.
   * An asynchronous hub gets those in one more delivery when it has answered; what is recorded during that one
   * waits for the next event, so a hub that records each time it receives cannot loop.
   * @param {boolean} [last]
   */
  function deliver(last = false) {
    if (!hub || delivering || answering) return;
    const waiting = [...queue.values()];
    emptyQueue(0);
    delivering = true;
    const answers = waiting.map(send).filter((answer) => answer !== null);
    delivering = false;
    if (!answers.length) return;
    const round = Promise.all(answers).then(() => {
      if (answering !== round) return; // another hub was connected meanwhile
      answering = null;
      if (!last) deliver(true);
    });
    answering = round;
  }

  /** @param {() => EventRecord} build */
  function record(build) {
    try {
      enqueue(build());
      deliver();
    } catch {
      // a recorder problem never reaches the caller (R17)
    }
  }

  /**
   * Records an event of any kind. Returns at once and never throws.
   * @param {EventInput} event
   * @returns {void}
   */
  function recordEvent(event) {
    record(() => recordOf(event));
  }

  /**
   * Records a failure and returns the same error, unchanged. The error's message is the cause when the event
   * gives none, and its code is one of the facts.
   * @template T
   * @param {T} error
   * @param {EventInput} event
   * @returns {T}
   */
  function recordFailure(error, event) {
    if (isRecorded(error)) return error; // an inner layer recorded it: one occurrence (R18, #1010)
    record(() => {
      if (markable(error)) recorded.add(error);
      const code = text(field(error, 'code'));
      return recordOf(event, { kind: 'failure', cause: text(field(error, 'message')) || text(error), facts: code ? { code } : {} });
    });
    return error;
  }

  /**
   * An expected condition: not recorded when the error has the code named here and the reason is stated (D5).
   * Any other error is recorded as a failure. Returns the same error.
   * @template T
   * @param {T} error
   * @param {{ code: string, reason: string }} expected
   * @returns {T}
   */
  function expectedFailure(error, expected) {
    const code = field(expected, 'code');
    if (code && field(error, 'code') === code && text(field(expected, 'reason'))) return error;
    return recordFailure(error, UNCLASSIFIED);
  }

  /**
   * A failure that reached a shared door (#1010): a service channel, a web request, the control channel, a notice.
   * A refused input (status 400-499) is the client's error and is not recorded; an error already recorded adds
   * nothing (only the innermost door records); one with no readable message is recorded as unclassified.
   * Returns the same error, unchanged. `from`: the function the error came from; a door that records its own
   * failures (recordsItsFailures) already did, so nothing is added (R18, a thrown primitive included).
   * @template T
   * @param {T} error
   * @param {EventInput} event
   * @param {unknown} [from]
   * @returns {T}
   */
  function recordAtBoundary(error, event, from) {
    if (refusedStatus(error) !== null || recordsItsFailures(from)) return error;
    return recordFailure(error, text(field(error, 'message')) ? event : UNCLASSIFIED);
  }

  /**
   * The status of a refused input (#1010): the error's `status` when it is 400-499 (compared as the server always
   * did, so '404' counts), else null. The one rule the recorder and the server's answer share. Never throws: a
   * status that cannot be compared (a Symbol, an object whose valueOf throws) counts as none.
   * @param {unknown} error
   * @returns {any}
   */
  function refusedStatus(error) {
    const status = field(error, 'status');
    try {
      return status >= 400 && status < 500 ? status : null;
    } catch {
      return null; // not comparable: no status, so the failure is recorded and answered 500
    }
  }

  /**
   * The text a caller is answered with (#1010): the error's message, else the value as text, never a throw (a
   * message getter or a toString that throws gives 'Unknown error').
   * @param {unknown} error
   * @returns {string}
   */
  function failureMessage(error) {
    const message = field(error, 'message');
    if (message) return message;
    try {
      return String(error);
    } catch {
      return 'Unknown error';
    }
  }

  /**
   * Marks `fn` as a door that records its own failures (#1010: a service channel, a notification): a door around
   * it hands it as `from` to recordAtBoundary and adds nothing, whatever was thrown (a primitive included), and
   * each call stays its own occurrence. Without `fn`, whether it was marked.
   * @template T
   * @param {T} fn
   * @param {boolean} [mark]
   * @returns {boolean}
   */
  function recordsItsFailures(fn, mark = false) {
    if (typeof fn !== 'function') return false;
    if (mark) doors.add(fn);
    return doors.has(fn);
  }

  /**
   * Connects the hub: it receives the records that waited, in order, then each new one. What it throws or
   * rejects is ignored.
   * @param {(record: EventRecord) => unknown} receive
   * @returns {void}
   */
  function connectHub(receive) {
    hub = typeof receive === 'function' ? receive : null;
    answering = null; // a new hub does not wait for the one before
    deliver();
  }

  const api = {
    connectHub,
    expectedFailure,
    failureMessage,
    isRecorded,
    recordAtBoundary,
    recordEvent,
    recordFailure,
    recordsItsFailures,
    refusedStatus,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EventRecord = api;
})(/** @type {{ EventRecord?: object }} */ (typeof window !== 'undefined' ? window : globalThis));
