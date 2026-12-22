// @ts-check
// Who may see which recorded events (#1004): one rule over a saved record's scope, for lists, details, counts, history,
// replay and live delivery. No disk access, no exception and no log line: a denial looks like a project with no events.
//   createCallerContext({ projects, globalEvents })   what a caller may see: a list of project ids or 'all', and the events
//                                            of no project, a separate grant. Nothing by default
//     revokeProject(id), revoke()            take back one project, or everything; the next check already denies it
//   createOwnerContext()                     every project and the global events: the holder of the server's token
//   canSee(context, record)                  the rule. Call it for each record at its delivery, never once per subscription
//   mayRead(context, projectId)              whether it may read a project at all, or the global events (null)
//   visibleRecords(context, records)         the records it may see; count these, never the list received
//   visibleHistory(context, projectId, history), visibleCursor(context, projectId, cursor)   what a hub's read and its
//                                            oldestCursor may show; projectId null: the global or the instance folder
// The rule takes records as the hub saved them: cleaning may change the scope of a record as received.
// A sealed record (a top-level `sealed` other than false) is for nobody, the owner included.

/**
 * @typedef {import('./event-hub').EventRecord} EventRecord
 * @typedef {import('./event-hub').History} History
 * @typedef {{ projects?: string[] | 'all', globalEvents?: boolean }} Permissions
 * @typedef {{ revoke: () => void, revokeProject: (projectId: string) => void }} CallerContext
 * @typedef {{ everyProject: boolean, allowed: Set<string>, revoked: Set<string>, globalEvents: boolean }} Grants
 */

/** Kept apart from the context, so only one created here grants anything. A revoked one is removed. @type {WeakMap<object, Grants>} */
const grantsOf = new WeakMap();

/** @param {Permissions} [permissions] @returns {CallerContext} */
function createCallerContext(permissions) {
  const { projects, globalEvents } = permissions || {};
  /** @type {Grants} */
  const grants = {
    everyProject: projects === 'all',
    allowed: new Set(Array.isArray(projects) ? projects : []),
    revoked: new Set(),
    globalEvents: globalEvents === true,
  };
  const context = {
    revoke() { grantsOf.delete(context); },
    /** @param {string} projectId */
    revokeProject(projectId) { grants.revoked.add(projectId); },
  };
  grantsOf.set(context, grants);
  return context;
}

const createOwnerContext = () => createCallerContext({ projects: 'all', globalEvents: true });

/** Whether the context may see the events of a project, or of none (null). @param {unknown} context @param {unknown} projectId */
function mayRead(context, projectId) {
  const grants = grantsOf.get(/** @type {object} */ (context)); // undefined for anything that is no context
  if (!grants) return false;
  if (projectId === null) return grants.globalEvents;
  if (typeof projectId !== 'string' || grants.revoked.has(projectId)) return false;
  return grants.everyProject || grants.allowed.has(projectId);
}

/** @param {any} record */
const isSealed = ({ sealed }) => sealed !== undefined && sealed !== false;

/**
 * By the project id, never by scope.kind: that one is free text.
 * @param {unknown} context @param {any} record a saved record; a malformed one is for nobody @returns {boolean}
 */
const canSee = (context, record) => Boolean(record && record.scope) && !isSealed(record) && mayRead(context, record.scope.projectId);

/** @param {unknown} context @param {EventRecord[]} records @returns {EventRecord[]} */
const visibleRecords = (context, records) => records.filter((record) => canSee(context, record));

/** @param {unknown} context @param {string | null} projectId @param {History} history @returns {History} */
function visibleHistory(context, projectId, history) {
  if (!mayRead(context, projectId)) return { records: [], skipped: 0 };
  return { records: visibleRecords(context, history.records), skipped: history.skipped };
}

/** @param {unknown} context @param {string | null} projectId @param {string | null} cursor @returns {string | null} */
const visibleCursor = (context, projectId, cursor) => (mayRead(context, projectId) ? cursor : null);

module.exports = {
  canSee,
  createCallerContext,
  createOwnerContext,
  isSealed,
  mayRead,
  visibleCursor,
  visibleHistory,
  visibleRecords,
};
