// @ts-check
// The routing policies of the recorded events (#1007): the owner's signed table, one entry per event. An event that is
// not here stays `unmapped` in the history; nothing is lost by leaving it out.
//   EVENT_POLICIES   { <event>: { notice, oracle } }
//     notice   `existing`: the notice of today stays, and no second one is sent; `unmapped`: none was decided yet;
//              `none`: decided, there is none
//     oracle   `existing`: the wake-up of today stays; `recommends`, `shadow`: the consumer of ORACLE_CONSUMERS; `none`
//   ruleFor(name)    the event's rule for the router (packages/engine/domains/events/event-router.js), null with no policy
// To add a policy: add the event to EVENT_CATALOG (packages/engine/domains/events/event-catalog.js), then its line here, in
// order. The code that records the event does not change. No policy discards an event: that takes a rule with
// `discard: true`, which ruleFor would have to answer.
// To add a consumer: an area calls `ctx.registerEventConsumer(name, consume)` (areas/events.js), with a name that ruleFor
// answers in `consumers`. Until it does, the name is not in effect, and the record does not list it.
// This file requires nothing, so that routing works without the Oracle's files.

/**
 * @typedef {{ notice: 'existing' | 'unmapped' | 'none', oracle: 'recommends' | 'shadow' | 'existing' | 'none' }} EventPolicy
 */

/** @type {Record<string, EventPolicy>} */
const EVENT_POLICIES = {
  'ci.check.failed': { notice: 'existing', oracle: 'shadow' },
  'engine.process.interrupted': { notice: 'unmapped', oracle: 'none' },
  'project.clone.failed': { notice: 'unmapped', oracle: 'recommends' },
  'project.install.failed': { notice: 'unmapped', oracle: 'recommends' },
  'provider.auth.failed': { notice: 'existing', oracle: 'none' },
  'release.deploy.completed': { notice: 'unmapped', oracle: 'none' },
  'release.deploy.failed': { notice: 'unmapped', oracle: 'none' },
  'roadmap.memory.waiting': { notice: 'existing', oracle: 'none' },
  'roadmap.refine.failed': { notice: 'existing', oracle: 'recommends' },
  'roadmap.refine.question': { notice: 'existing', oracle: 'none' },
  'roadmap.start.failed': { notice: 'existing', oracle: 'recommends' },
  'run.review.returned': { notice: 'none', oracle: 'shadow' },
  'run.workflow.failed': { notice: 'existing', oracle: 'existing' },
};

/** The consumer each Oracle column waits for. @type {Partial<Record<EventPolicy['oracle'], string>>} */
const ORACLE_CONSUMERS = {
  recommends: 'oracle-recommendation',
  shadow: 'oracle-shadow',
};

/** @param {string} name @returns {{ existing: string[], consumers: string[] } | null} */
function ruleFor(name) {
  if (!Object.hasOwn(EVENT_POLICIES, name)) return null;
  const { notice, oracle } = EVENT_POLICIES[name];
  const existing = [];
  if (notice === 'existing') existing.push('existing-notice');
  if (oracle === 'existing') existing.push('existing-oracle');
  const consumer = ORACLE_CONSUMERS[oracle];
  return { existing, consumers: consumer ? [consumer] : [] };
}

module.exports = {
  EVENT_POLICIES,
  ruleFor,
};
