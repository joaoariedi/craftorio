// @ts-check
// The same thing read once per answer (#975): a screen's answer asks the same run, project default or workflow for
// each of its items, and each read stats or parses files. Inside `readOnce(fn)`, `once(key, read)` reads each key
// once; what was read is forgotten when `fn` returns (at its first `await` for an async one), so the next answer
// reads again and nothing stale is ever kept. Outside it `once` just reads. `key`: "<what> <which>".
// For code that only reads: a value is shared by its askers, who never change it.

'use strict';

/** @type {Map<string, any> | null} */
let read = null;

/** @type {<T>(fn: () => T) => T} */
function readOnce(fn) {
  if (read) return fn();
  read = new Map();
  try { return fn(); } finally { read = null; }
}

/** @type {<T>(key: string, get: () => T) => T} */
function once(key, get) {
  if (!read) return get();
  if (!read.has(key)) read.set(key, get());
  return read.get(key);
}

/** What was read under `key` changed inside this answer: the next asker reads it again. @param {string} key */
function forget(key) { read?.delete(key); }

module.exports = {
  forget,
  once,
  readOnce,
};
