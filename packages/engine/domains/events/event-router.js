// @ts-check
// The event router (#1007): hands a saved record to the consumers its rule names, and says its routing state. It has no
// disk access and no rules of its own: event-hub.js calls it after the first save of a record and saves the state, and
// the rules come from who creates it (packages/engine/service/event-policies.js).
//   createEventRouter({ ruleFor, log })
//     registerConsumer(name, consume)   puts a consumer in effect for the records saved from now on; a name is taken once.
//                                       consume(record) gets a copy of its own, and nobody waits for its answer
//     route(record)                     calls the consumers and returns the new routing, null when it stays `unmapped`
// A consumer that throws or rejects is one line in the app log, without the error's message (it may have paths or
// secrets), and never an event: that one would be routed too. Nothing here throws, except a name registered twice.
// States: docs/agents/storage/events.md.

/**
 * @typedef {import('./event-hub').EventRecord} EventRecord
 * @typedef {(record: EventRecord) => unknown} Consume
 * @typedef {{ existing?: string[], consumers?: string[], discard?: boolean }} EventRule
 *   existing: what already reacts by itself: recorded by name, never called; consumers: in effect only once registered;
 *   discard: true stops the forwarding, whatever the rest says
 * @typedef {{ state: 'routed' | 'discarded', consumers: string[] }} Routing
 * @typedef {ReturnType<typeof createEventRouter>} EventRouter
 */

/** @param {{ ruleFor: (name: string) => EventRule | null, log?: (text: string) => void }} options */
function createEventRouter({ ruleFor, log = console.warn }) {
  /** @type {Map<string, Consume>} */
  const registered = new Map();

  /** @param {string} text */
  function tell(text) {
    try {
      log(text);
    } catch {
      // a log that fails changes nothing for the events
    }
  }

  /** A rule that cannot be read is no rule: the event stays visible as unmapped. @param {string} name */
  function readRule(name) {
    try {
      return ruleFor(name);
    } catch {
      tell(`The routing rule of the event ${name} could not be read.`);
      return null;
    }
  }

  /** @param {string} consumer @param {Consume} consume @param {EventRecord} record */
  function hand(consumer, consume, record) {
    const failed = () => tell(`The event consumer ${consumer} failed on ${record.name}.`);
    try {
      Promise.resolve(consume(structuredClone(record))).catch(failed);
    } catch {
      failed();
    }
  }

  return {
    /** @param {string} name @param {Consume} consume @returns {void} */
    registerConsumer(name, consume) {
      if (registered.has(name)) throw new Error(`The event consumer ${name} is already registered.`);
      registered.set(name, consume);
    },
    /** @param {EventRecord} record @returns {Routing | null} */
    route(record) {
      const rule = readRule(record.name);
      if (!rule) return null;
      if (rule.discard === true) return { state: 'discarded', consumers: [] };
      const { existing = [], consumers = [] } = rule;
      const inEffect = [...new Set(consumers)].flatMap((name) => {
        const consume = registered.get(name);
        return consume ? [{ name, consume }] : [];
      });
      for (const { name, consume } of inEffect) hand(name, consume, record);
      const names = [...new Set([...existing, ...inEffect.map(({ name }) => name)])];
      return names.length ? { state: 'routed', consumers: names } : null;
    },
  };
}

module.exports = { createEventRouter };
