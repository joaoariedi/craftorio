// @ts-check
// The memory guard's history (#1033): its events (memory.hold, process.killed) in the workspace index (guard_events,
// packages/engine/domains/workspace/store.js), which settings:machineProfile reads instead of the runs' logs. New ones are
// recorded as the engine emits them (service/areas/index-db.js).
// importGuardEvents(runsDir): those of the last 7 days an older version left only in the runs' logs, read once per index,
// in slices that let the engine answer in between. Cut short, it starts again at the next start: an event already
// recorded is not recorded twice.

'use strict';

const fs = require('fs');
const path = require('path');
const { eachEvent } = require('../../engine/run-log');
const { CONSTANTS, MEMORY_EVENTS } = require('../machine/machine-profile');
const { storeFor } = require('./store');

const DAY_MS = 864e5;
const BATCH_SIZE = 32;
/** @type {WeakMap<object, Promise<boolean>>} One scan per open index, including the delayed startup scan. */
const imports = new WeakMap();
const GUARD_LINE = new RegExp(`"type"\\s*:\\s*"(${[...MEMORY_EVENTS].map((type) => type.replace('.', '\\.')).join('|')})"`);

/**
 * @param {string} runsDir
 * @param {{ pauseMs?: number }} [options] pauseMs: the wait after each log, so that what the screens ask for goes first
 * @returns {Promise<boolean>} whether the index has the whole history now (false: no index, or closed meanwhile)
 */
async function importGuardEvents(runsDir, { pauseMs = 0 } = {}) {
  const store = storeFor(runsDir);
  if (!store) return false;
  const pending = imports.get(store);
  if (pending) return pending;
  if (store.guardEventsImported()) return true;
  const scan = importLogs(runsDir, store, pauseMs).finally(() => imports.delete(store));
  imports.set(store, scan);
  return scan;
}

/** @param {string} runsDir @param {NonNullable<ReturnType<typeof storeFor>>} store @param {number} pauseMs */
async function importLogs(runsDir, store, pauseMs) {
  // Avoid a WAL commit per event. Never keep a transaction open across an await.
  /** @type {{ id: string, event: Record<string, any> }[]} */
  const batch = [];
  function flush() {
    store.transaction(() => {
      for (const { id, event } of batch) store.putGuardEvent(id, event);
    });
    batch.length = 0;
  }
  const from = Date.now() - CONSTANTS.SUGGEST_DAYS * DAY_MS;
  for (const id of await fs.promises.readdir(runsDir)) {
    const file = path.join(runsDir, id, 'events.jsonl');
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat || stat.mtimeMs < from) continue;
    /** @type {Record<string, any>[]} */
    const found = [];
    await eachEvent(file, (e) => { found.push(e); }, (line) => GUARD_LINE.test(line)).catch(() => {}); // deleted meanwhile
    if (storeFor(runsDir) !== store) return false; // the workspace was closed or changed meanwhile
    for (const event of found) {
      if (!MEMORY_EVENTS.has(event.type)) continue;
      batch.push({ id, event });
      if (batch.length === BATCH_SIZE) {
        flush();
        await new Promise((resolve) => setImmediate(resolve));
        if (storeFor(runsDir) !== store) return false;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  if (storeFor(runsDir) !== store) return false;
  if (batch.length) flush();
  store.markGuardEventsImported();
  return true;
}

module.exports = { importGuardEvents };
