// @ts-check
// The event hub of this process (#1006): the first engine part each host starts, so a failure while it opens is kept.
//   startEvents({ identity })     connects the recorder (packages/shared/event-record.js), and saves a fatal error and
//       the last records before the process ends. identity: answers instanceIdentity() of engine-guard.js, which this
//       module may not require (a higher layer); asked once, and only when a record comes with no workspace open
//   openWorkspaceEvents(root)     from now on records go to this workspace; the earlier ones stay where they were.
//       Does nothing when no host started the events (most tests, scripts)
//   connectEventRouter(router)    from now on every hub of the process routes what it saves with it (#1007); null: with
//       none. Returns what disconnects it, which leaves a router connected later alone. Works before or without a start
// Where a record goes: the open workspace's events folder; with none, the instance's; with no identity either, one
// clean line on stderr. Nothing here throws: without the hub the engine goes on.
// A fatal error is only observed (uncaughtExceptionMonitor): a listener of the error itself would keep the process
// alive, and replace Electron's dialog.
const os = require('os');
const { connectHub, recordFailure } = require('@craftorio/shared/event-record');

/**
 * @typedef {typeof import('./event-hub')} HubFile
 * @typedef {ReturnType<HubFile['createEventHub']>} Hub
 * @typedef {Parameters<Hub['receive']>[0]} EventRecord
 * @typedef {() => { id: string | null }} AskIdentity
 */

/** Loaded at the start, not by the first failure; null until then. @type {HubFile | null} */
let hubFile = null;
/** Every hub of this process, the open one last: an earlier one may still hold what its disk refused. @type {Hub[]} */
const hubs = [];
let inFatalError = false;
/** @typedef {import('./event-router').EventRouter} EventRouter */
/** Of every hub: the service connects it after the first one exists. @type {EventRouter | null} */
let connectedRouter = null;

/** @param {string} text */
const oneLine = (text) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** @param {string} text */
function say(text) {
  try {
    console.error(oneLine(text));
  } catch {
    // no stderr: nowhere else to say it
  }
}

/** The hub's own notices. During a fatal error they wait: stderr shows only the error when the process ends. @param {string} text */
function log(text) {
  if (inFatalError) setImmediate(say, text);
  else say(text);
}

/** The cleaning of a hub with no workspace. @param {HubFile} file */
const cleaning = (file) => file.cleaner({ root: null, home: os.homedir(), platform: process.platform });

/** Says what failed and why; only the code when the text cannot be cleaned. @param {string} what @param {any} error */
function sayError(what, error) {
  let why = 'unknown error';
  try {
    why = hubFile ? cleaning(hubFile).cleanText(String(error?.message || error)) : String(error?.code || why);
  } catch {
    // an error that cannot be read
  }
  say(`${what}: ${why}`);
}

/** @param {{ root?: string, instanceId?: string }} where @returns {Hub | null} */
function addHub(where) {
  if (!hubFile) return null;
  const hub = hubFile.createEventHub({ ...where, log, router: () => connectedRouter });
  hubs.push(hub);
  return hub;
}

function flushAll() {
  for (const hub of hubs) {
    try {
      hub.flushSync();
    } catch {
      // the process is ending, or the records wait for the next flush
    }
  }
}

/** A record with no folder to go to. @param {EventRecord} record */
function sayRecord(record) {
  let cause = null;
  try {
    if (hubFile) ({ cause } = cleaning(hubFile).clean(record, record.scope));
  } catch {
    // a cause that cannot be cleaned is not shown
  }
  say(`Event not saved (no workspace and no identity): ${record.name}${cause ? `: ${cause}` : ''}`);
}

/** Where records go with no workspace open, decided by the first one. @param {AskIdentity} identity @returns {(record: EventRecord) => void} */
function instanceReceiver(identity) {
  /** @type {((record: EventRecord) => void) | null} */
  let receive = null;
  const choose = () => {
    try {
      const { id } = identity();
      const hub = id ? addHub({ instanceId: id }) : null;
      if (hub) return hub.receive;
    } catch (e) {
      sayError('The identity of this engine could not be read', e);
    }
    return sayRecord;
  };
  return (record) => {
    receive ??= choose();
    receive(record);
  };
}

/** @param {unknown} error */
function onFatalError(error) {
  inFatalError = true;
  try {
    recordFailure(error, { name: 'engine.process.crashed', module: 'transport' });
    flushAll();
  } catch {
    // an error here would change the exit code
  } finally {
    inFatalError = false; // in Electron the process may go on
  }
}

/**
 * Starts the events of this process; a second call changes nothing.
 * @param {{ identity: AskIdentity }} host
 * @returns {void}
 */
function startEvents({ identity }) {
  if (hubFile) return;
  try {
    hubFile = require('./event-hub');
    process.on('uncaughtExceptionMonitor', onFatalError);
    process.on('exit', flushAll);
    connectHub(instanceReceiver(identity));
  } catch (e) {
    sayError('The recorded events could not start', e);
  }
}

/**
 * Sends the records from now on to this workspace.
 * @param {string} root
 * @returns {void}
 */
function openWorkspaceEvents(root) {
  if (!hubFile) return;
  try {
    flushAll();
    const hub = addHub({ root });
    if (hub) connectHub(hub.receive);
  } catch (e) {
    sayError('The recorded events could not change to the workspace', e);
  }
}

/**
 * Routes what every hub of the process saves from now on.
 * @param {EventRouter | null} router
 * @returns {() => void}
 */
function connectEventRouter(router) {
  connectedRouter = router;
  return () => {
    if (connectedRouter === router) connectedRouter = null;
  };
}

module.exports = {
  connectEventRouter,
  openWorkspaceEvents,
  startEvents,
};
