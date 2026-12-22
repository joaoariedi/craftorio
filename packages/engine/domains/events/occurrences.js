// @ts-check
// The occurrences of one events folder (#1003): decides whether a clean record repeats, replaces or closes what is
// already known. No disk access: event-hub.js reads the saved records, and writes what is decided here.
//   createOccurrences()
//     decide(record, project, hasRoom)   { changes, occurrence, repeated }: the known occurrences that change, the one
//                                        the record belongs to (null: none), and whether it only repeats that one
//     adopt(records)                     the saved records, given once: what was decided before them continues them;
//                                        returns the saved occurrences that change
//     forget(ids)                        expired waits
// Grouped: failures, waits and plain progress (a numeric `percent`) with a `correlation.subject`. The attempt is
// `correlation.id`, the action is the first two parts of the name. States: docs/agents/storage/events.md.
const { createHash } = require('crypto');
const { sortKeys } = require('@craftorio/shared/architecture-model');

/**
 * @typedef {import('./event-hub').EventRecord} EventRecord
 * @typedef {{
 *   record: EventRecord, project: string | null, attempt: string | null, facts: string, code: any, truncated: boolean,
 *   order: number, next: Occurrence | null, entry: import('./event-hub').Entry | null, writtenAt: number,
 * }} Occurrence record: its latest state, a new object at each change; facts: a digest (of all that is shown, for
 *   progress), as the queue may drop the evidence; next: the one that followed it; entry, writtenAt: the hub's, what
 *   waits to be written and the last write
 * @typedef {{ occurrence: Occurrence, record: EventRecord, countOnly: boolean }} Change record: the new state
 * @typedef {{ order: number, action: string | null, by: string, at: string }} Closing action: null for a removal, which closes all
 * @typedef {{ slots: Map<string, Occurrence>, firsts: Map<string, Occurrence>, closings: Closing[] }} Group of one
 *   subject. slots: the last occurrence of each name; firsts and closings: what came before the saved records were read
 */

const CLOSING_RESULTS = ['removed', 'skipped', 'started'];

/** @param {string} name */
const actionOf = (name) => name.split('.').slice(0, 2).join('.');
const resultOf = (/** @type {string} */ name) => name.slice(name.lastIndexOf('.') + 1);

/** @param {EventRecord} record */
const stands = ({ kind }) => kind === 'failure' || kind === 'wait';
const isOpen = (/** @type {Occurrence} */ { record }) => stands(record) && record.resolution.state === 'open';

/** @param {EventRecord} record */
const closes = (record) => !stands(record) && (record.kind === 'success' || CLOSING_RESULTS.includes(resultOf(record.name)));

/** @param {EventRecord} record */
const isPlainProgress = (record) => record.kind === 'progress' && !closes(record) && typeof record.evidence.facts.percent === 'number';

/** Where the occurrences that follow one another are kept; each attempt's progress has its own. @param {EventRecord} record */
const slotOf = ({ kind, name, correlation }) => JSON.stringify(kind === 'progress' ? [kind, name, correlation.id] : [kind, name]);

/** @param {EventRecord['evidence']['facts']} facts */
const digestOf = (facts) => createHash('sha1').update(JSON.stringify(sortKeys(facts))).digest('hex');

/** What a closing event closes: an action, or null for a removal, which closes all. @param {string} name */
const closedBy = (name) => (resultOf(name) === 'removed' ? null : actionOf(name));
const isOf = (/** @type {{ action: string | null }} */ { action }, /** @type {{ record: EventRecord }} */ { record }) => action === null || action === actionOf(record.name);

/** The progress of a closed action is over: it is not kept for more. @param {Map<string, { record: EventRecord }>} slots @param {{ action: string | null }} closing */
function dropProgress(slots, closing) {
  for (const [slot, held] of slots) if (held.record.kind === 'progress' && isOf(closing, held)) slots.delete(slot);
}

/** @param {string} a @param {string} b */
const later = (a, b) => (Date.parse(b) < Date.parse(a) ? a : b);

/** A saved line may come from anywhere: only a record with all that is used here is grouped. @param {any} record */
const isWhole = ({ correlation, time, count, evidence, resolution }) => Boolean(
  correlation && typeof correlation.subject === 'string' && time && typeof time.lastSeenAt === 'string'
  && typeof count === 'number' && evidence && evidence.facts && resolution);

/** Evidence that was cut or dropped cannot tell that the facts changed, unless both codes are left. @param {Occurrence} a @param {Occurrence} b */
function sameFacts(a, b) {
  if (a.facts === b.facts) return true;
  return (a.truncated || b.truncated) && (a.code === null || b.code === null || a.code === b.code);
}

/** Whether `next` is more of `held`. A wait is the same one whatever its facts say. @param {Occurrence} held @param {Occurrence} next */
function repeats(held, next) {
  if (held.record.kind === 'progress') return true; // its slot has the attempt
  return isOpen(held) && held.attempt === next.attempt && (held.record.kind === 'wait' || sameFacts(held, next));
}

/** @param {Occurrence} held @param {Occurrence} next @returns {Change} */
function repeated(held, next) {
  const { record } = held;
  const { cause, evidence, actions, context } = next.record;
  const isProgress = record.kind === 'progress';
  const countOnly = !isProgress || held.facts === next.facts; // decides only when it is written
  held.facts = isProgress ? next.facts : held.facts;
  return {
    occurrence: held,
    countOnly,
    record: {
      ...record,
      ...(isProgress ? { cause, evidence, actions, context } : {}),
      count: record.count + next.record.count,
      time: { ...record.time, recordedAt: next.record.time.recordedAt, lastSeenAt: later(record.time.lastSeenAt, next.record.time.lastSeenAt) },
    },
  };
}

/** @param {Occurrence} occurrence @param {string} state @param {{ by: string, at: string }} closing @returns {Change} */
const ended = (occurrence, state, { by, at }) => ({
  occurrence,
  countOnly: false,
  record: {
    ...occurrence.record,
    time: { ...occurrence.record.time, recordedAt: new Date().toISOString() },
    resolution: { ...occurrence.record.resolution, state, by, at },
  },
});
/** @param {Occurrence} occurrence @param {Closing} closing */
const closed = (occurrence, closing) => ended(occurrence, occurrence.record.kind === 'wait' ? 'ended' : 'resolved', closing);
/** A wait of an earlier attempt ends when the next one starts. @param {Occurrence} occurrence @param {Occurrence} next */
const replaced = (occurrence, { record: { id, kind, time } }) => ended(occurrence, kind === 'wait' ? 'ended' : 'superseded', { by: id, at: time.occurredAt });

/** Only failures point to the one before. @param {Occurrence} next @param {string | null} previousId */
function link({ record }, previousId) {
  if (record.kind === 'failure') record.resolution = { ...record.resolution, previousId };
}

/** The saved occurrence goes on as `first`, which was never written: it takes the saved id, position, start and routing. @param {Occurrence} saved @param {Occurrence} first */
function continueAs({ record: saved }, first) {
  const { record, next } = first;
  if (record.kind !== 'progress') {
    const { cause, evidence, actions, context } = saved;
    Object.assign(record, { cause, evidence, actions, context });
  }
  record.id = saved.id;
  record.position = saved.position; // none when saved before #1005: its place is still its start
  record.routing = saved.routing || record.routing;
  record.count += saved.count;
  record.time = { ...record.time, occurredAt: saved.time.occurredAt, lastSeenAt: later(saved.time.lastSeenAt, record.time.lastSeenAt) };
  record.resolution = { ...record.resolution, previousId: saved.resolution.previousId };
  if (next) link(next, saved.id);
}

function createOccurrences() {
  /** @type {Map<string, Group>} */
  const groups = new Map();
  let adopted = false;
  let order = 0;

  const groupKey = (/** @type {string | null} */ project, /** @type {string} */ subject) => JSON.stringify([project, subject]);

  /** Kept from here on: asked for only when there is something to keep. @param {string | null} project @param {string} subject @returns {Group} */
  function groupOf(project, subject) {
    const key = groupKey(project, subject);
    const group = groups.get(key) || { slots: new Map(), firsts: new Map(), closings: [] };
    groups.set(key, group);
    return group;
  }

  /** A closing that the saved records have not met yet is kept. @param {string} key */
  function dropIfEmpty(key) {
    const group = groups.get(key);
    if (group && !group.slots.size && !group.closings.length) groups.delete(key);
  }
  const dropEmpty = () => [...groups.keys()].forEach(dropIfEmpty);

  /** @param {EventRecord} record @param {string | null} project @returns {Occurrence} */
  function occurrenceOf(record, project) {
    const { cause, actions, context, evidence: { facts, refs, truncated } } = record;
    const shown = record.kind === 'progress' ? { cause, facts, refs, actions, context } : facts;
    order += 1;
    return {
      record, project, attempt: record.correlation.id, facts: digestOf(shown), code: facts.code ?? null, truncated, order, next: null, entry: null, writtenAt: 0,
    };
  }

  /** @param {Group} group @param {EventRecord} record @returns {Change[]} */
  function closeAll(group, { id, name, time }) {
    order += 1;
    const closing = { order, action: closedBy(name), by: id, at: time.occurredAt };
    // for the saved ones, not read yet: the first that closes an action is the one that counts
    if (!adopted && !group.closings.some(({ action }) => action === closing.action)) group.closings.push(closing);
    dropProgress(group.slots, closing);
    return [...group.slots.values()].filter((held) => isOpen(held) && isOf(closing, held)).map((held) => closed(held, closing));
  }

  /**
   * @param {EventRecord} record clean, with its evidence
   * @param {string | null} project the id received
   * @param {() => boolean} hasRoom whether one more record can be kept: an occurrence that cannot is not started
   * @returns {{ changes: Change[], occurrence: Occurrence | null, repeated: boolean }}
   */
  function decide(record, project, hasRoom) {
    const alone = { changes: /** @type {Change[]} */ ([]), occurrence: null, repeated: false };
    const { subject } = record.correlation;
    if (!subject) return alone;
    const known = groups.get(groupKey(project, subject));
    if (closes(record)) {
      if (!known && adopted) return alone;
      const changes = closeAll(groupOf(project, subject), record);
      dropIfEmpty(groupKey(project, subject));
      return { ...alone, changes };
    }
    if (!stands(record) && !isPlainProgress(record)) return alone;

    const next = occurrenceOf(record, project);
    const slot = slotOf(record);
    const held = known && known.slots.get(slot);
    if (held && repeats(held, next)) return { changes: [repeated(held, next)], occurrence: held, repeated: true };
    if (!hasRoom()) return alone;

    const { slots, firsts } = groupOf(project, subject);
    slots.set(slot, next);
    if (!held) {
      if (!adopted && !firsts.has(slot)) firsts.set(slot, next); // after a close, progress has a second one
      return { changes: [], occurrence: next, repeated: false };
    }
    link(next, held.record.id);
    if (!adopted) held.next = next;
    return { changes: isOpen(held) ? [replaced(held, next)] : [], occurrence: next, repeated: false };
  }

  /** The last saved occurrence of a slot meets what came after it. @param {Group} group @param {string} slot @param {Occurrence} saved @returns {Change[]} */
  function meet({ slots, firsts, closings }, slot, saved) {
    const first = firsts.get(slot);
    const closing = closings.find((c) => isOf(c, saved) && (!first || c.order < first.order));
    if (closing && saved.record.kind === 'progress') return [];
    if (!first) slots.set(slot, saved);
    if (!(closing && isOpen(saved)) && first && repeats(saved, first)) {
      continueAs(saved, first);
      return [];
    }
    if (first) link(first, saved.record.id);
    if (!isOpen(saved)) return [];
    if (closing) return [closed(saved, closing)];
    return first ? [replaced(saved, first)] : [];
  }

  return {
    /** @param {EventRecord[]} records @returns {Change[]} */
    adopt(records) {
      adopted = true;
      /** The last of each slot, by group. @type {Map<Group, Map<string, { record: EventRecord, project: string | null }>>} */
      const last = new Map();
      for (const record of records.filter(isWhole)) {
        const { subject } = record.correlation;
        if (!subject) continue;
        const project = record.scope.projectId || null;
        const group = groupOf(project, subject);
        const slots = last.get(group) || new Map();
        last.set(group, slots);
        if (closes(record)) dropProgress(slots, { action: closedBy(record.name) });
        else if (stands(record) || isPlainProgress(record)) slots.set(slotOf(record), { record, project });
      }
      const changes = [...last].flatMap(([group, slots]) => [...slots].flatMap(([slot, { record, project }]) => {
        const saved = occurrenceOf(record, project);
        saved.writtenAt = Date.parse(record.time.recordedAt || '') || 0;
        return meet(group, slot, saved);
      }));
      for (const group of groups.values()) {
        group.firsts.clear();
        group.closings = [];
      }
      dropEmpty();
      return changes;
    },
    decide,
    /** @param {Set<string>} ids */
    forget(ids) {
      for (const { slots } of groups.values()) {
        for (const [slot, { record }] of slots) if (ids.has(record.id)) slots.delete(slot);
      }
      dropEmpty();
    },
  };
}

module.exports = { createOccurrences };
