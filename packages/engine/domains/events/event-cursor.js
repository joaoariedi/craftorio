// @ts-check
// The order of saved events, and the cursor of a reader (#1005). No disk access: event-hub.js reads the files.
//   inOrder(records)              the records by place: their position or, saved before #1005, their occurredAt on its scale
//   highestPlace(records)         the last place taken, 0 for none
//   nextPosition(last)            the position of an event accepted now, after the last one given
//   encodeCursor(entries), decodeCursor(text)   the reader's text and back, by project (null: the global events); null for
//                                 a text that is no cursor of this version
//   linesAfter(lines, mark)       the lines that follow the marked one; null when it is no longer there
//   markAfter(lines, after, isSeen, mark)   the mark of the last line seen among `after`, the end of `lines`
// A cursor marks lines, never a position: a late write, or another process, saves an older event after a newer one was
// read. It is no permission: anyone can write one.
const { createHash } = require('crypto');

/**
 * @typedef {import('./event-hub').EventRecord} EventRecord
 * @typedef {{ digest: string, nth: number }} Mark a line, and which one of those with the same bytes
 * @typedef {{ projectId: string | null, at: number, events: Mark | null, waits: Mark | null }} CursorEntry at: when its
 *   files were read; events, waits: the last line seen in each file, null for none
 */

const VERSION = 1;
const PER_MS = 1000; // positions in a millisecond

/** @param {EventRecord} record */
function placeOf({ position, time }) {
  if (Number.isSafeInteger(position)) return Number(position);
  return (Date.parse(time?.occurredAt) || 0) * PER_MS;
}

/** @param {EventRecord[]} records @returns {EventRecord[]} */
const inOrder = (records) => [...records].sort((a, b) => placeOf(a) - placeOf(b));

/** @param {EventRecord[]} records */
const highestPlace = (records) => records.map(placeOf).filter(Number.isSafeInteger).reduce((highest, place) => Math.max(highest, place), 0);

/** Greater than the last one, also when the clock moves back. @param {number} last */
const nextPosition = (last) => Math.max(last + 1, Date.now() * PER_MS);

// --- Cursor ---

/** @param {CursorEntry[]} entries @returns {string} */
const encodeCursor = (entries) => Buffer.from(JSON.stringify({ v: VERSION, entries })).toString('base64url');

/** @param {any} mark */
const isMark = (mark) => mark === null || (typeof mark?.digest === 'string' && Number.isSafeInteger(mark.nth) && mark.nth > 0);
/** @param {any} entry */
const isEntry = (entry) => Boolean(entry) && (entry.projectId === null || typeof entry.projectId === 'string')
  && Number.isFinite(entry.at) && isMark(entry.events) && isMark(entry.waits);

/** @param {unknown} text @returns {Map<string | null, CursorEntry> | null} */
function decodeCursor(text) {
  try {
    const { v, entries } = JSON.parse(Buffer.from(String(text), 'base64url').toString('utf8'));
    if (v !== VERSION || !Array.isArray(entries) || !entries.every(isEntry)) return null;
    return new Map(entries.map((entry) => [entry.projectId, entry]));
  } catch {
    return null;
  }
}

/** @param {Buffer} line */
const digestOf = (line) => createHash('sha256').update(line).digest('base64url');

/** @param {Buffer[]} lines @param {Mark | null} mark @returns {Buffer[] | null} */
function linesAfter(lines, mark) {
  if (!mark) return lines;
  let seen = 0;
  const marked = lines.findIndex((line) => {
    if (digestOf(line) === mark.digest) seen += 1;
    return seen === mark.nth;
  });
  return marked < 0 ? null : lines.slice(marked + 1);
}

/**
 * @param {Buffer[]} lines @param {Buffer[]} after @param {(line: Buffer) => boolean} isSeen false for a line the mark must
 *   not tell of @param {Mark | null} mark the one before, kept when no line was seen @returns {Mark | null}
 */
function markAfter(lines, after, isSeen, mark) {
  let last = lines.length - 1;
  const start = lines.length - after.length;
  while (last >= start && !isSeen(lines[last])) last -= 1;
  if (last < start) return mark;
  return { digest: digestOf(lines[last]), nth: lines.slice(0, last + 1).filter((line) => line.equals(lines[last])).length };
}

module.exports = {
  decodeCursor,
  encodeCursor,
  highestPlace,
  inOrder,
  linesAfter,
  markAfter,
  nextPosition,
};
