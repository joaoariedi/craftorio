// @ts-check
// The events module's public entry (#999): what other modules may use of packages/engine/domains/events/.
// A file outside the module requires this entry, never one of the module's files (scripts/layers.js, the
// deep-import rule). Each export is read from its file when it is first used, and its types are the
// implementation's (typeof import), the module's contract. Recording an event needs none of it: any module
// calls packages/shared/event-record.js.

module.exports = {
  /**
   * Each event's name and the module that owns it.
   * @returns {typeof import('./event-catalog').EVENT_CATALOG}
   */
  get EVENT_CATALOG() { return require('./event-catalog').EVENT_CATALOG; },
  /**
   * Whether a caller may see a saved record, decided at each call (#1004).
   * @returns {typeof import('./event-access').canSee}
   */
  get canSee() { return require('./event-access').canSee; },
  /**
   * The entries of a catalog with a bad name or an unknown module, one text each.
   * @returns {typeof import('./event-catalog').catalogProblems}
   */
  get catalogProblems() { return require('./event-catalog').catalogProblems; },
  /**
   * Connects the router of every event hub of this process; null disconnects it (#1007).
   * @returns {typeof import('./engine-events').connectEventRouter}
   */
  get connectEventRouter() { return require('./engine-events').connectEventRouter; },
  /**
   * What a caller may see: its projects and, apart, the global events; it can be revoked (#1004).
   * @returns {typeof import('./event-access').createCallerContext}
   */
  get createCallerContext() { return require('./event-access').createCallerContext; },
  /**
   * Keeps recorded events on disk, clean and apart by project (#1002).
   * @returns {typeof import('./event-hub').createEventHub}
   */
  get createEventHub() { return require('./event-hub').createEventHub; },
  /**
   * Hands each saved event to the consumers its rule names (#1007).
   * @returns {typeof import('./event-router').createEventRouter}
   */
  get createEventRouter() { return require('./event-router').createEventRouter; },
  /**
   * The context of the server token's holder: every project and the global events (#1004).
   * @returns {typeof import('./event-access').createOwnerContext}
   */
  get createOwnerContext() { return require('./event-access').createOwnerContext; },
  /**
   * Whether a record is sealed (#1023): its content never leaves to an advice or another reader (#1103).
   * @returns {typeof import('./event-access').isSealed}
   */
  get isSealed() { return require('./event-access').isSealed; },
  /**
   * Sends the records from now on to the workspace that opens, when a host started the events (#1006).
   * @returns {typeof import('./engine-events').openWorkspaceEvents}
   */
  get openWorkspaceEvents() { return require('./engine-events').openWorkspaceEvents; },
  /**
   * Starts the event hub of this process, before any other engine part (#1006).
   * @returns {typeof import('./engine-events').startEvents}
   */
  get startEvents() { return require('./engine-events').startEvents; },
  /**
   * A hub's oldestCursor as a caller may see it (#1004).
   * @returns {typeof import('./event-access').visibleCursor}
   */
  get visibleCursor() { return require('./event-access').visibleCursor; },
  /**
   * A hub's read of a project, or of the global events, as a caller may see it (#1004).
   * @returns {typeof import('./event-access').visibleHistory}
   */
  get visibleHistory() { return require('./event-access').visibleHistory; },
  /**
   * The records of a list that a caller may see (#1004).
   * @returns {typeof import('./event-access').visibleRecords}
   */
  get visibleRecords() { return require('./event-access').visibleRecords; },
};
