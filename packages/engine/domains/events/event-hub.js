// @ts-check
// The event hub (#1002): keeps the records of packages/shared/event-record.js on disk, clean and apart by project.
//   createEventHub({ root, instanceId, home, platform, log, router })   touches no disk; its functions need no `this`:
//     receive(record)        accepts a record, for the recorder's connectHub; no disk work, returns nothing
//     flush()                resolves when all that was accepted is written or has failed; never rejects
//     flushSync()            the same at once, only for a fatal exit
//     oldestCursor(id)       the newest recordedAt among the waits that expired in the project's folder (null: the folder
//                            of the events with no project); null when none did. A reader older than it missed some
//     readProject(id), readGlobal(), readInstance()   { records, skipped }: the saved records, `events.jsonl` first,
//                            and how many damaged lines were skipped
//     readAfter(context, { projects, globalEvents }, cursor)   { records, skipped, cursor, resync }: what the caller may see
//                            and was saved after the cursor (null: everything), in order, and the cursor to continue from.
//                            resync `expired` or `malformed`: nothing is answered, read again with no cursor
// Folders: <root>/events/projects/<projectId>/ and <root>/events/global/; with no workspace, ~/.craftorio/events/<instanceId>/.
// Each has waits.jsonl (kind `wait`) and events.jsonl (every other kind), one record per line. An update is
// one more line with the same id; only the daily check of old waits rewrites a file (waits.jsonl).
// Repeats with a subject are one occurrence (#1003, occurrences.js), whose count alone is written at most once a minute
// (always by flush and flushSync). The saved occurrences of a folder are read in the batch, before its first write.
// Identity (#1005): the recorder's id never changes, and an occurrence continued after a restart takes the saved one.
// Position: a number set when the event is accepted, always growing, that an update keeps; it orders an answer. A clock set
// back is noticed at the folder's first read: what waits moves above what is saved. Lines from before have none.
// Cursor (event-cursor.js): the last line read in each file, not a position, as a late write may save an older event.
// Cleaning comes before the queue: secrets, home paths, link credentials and queries; outside a project's folder also
// ids and workspace paths. A record that cannot be cleaned is kept without its free texts.
// The queue is limited also while the disk fails: evidence goes first, then repeats of one scope are joined, then one
// `shared.queue.overflowed` record per folder counts the rest. A failed write stays queued for the next batch or flush.
// Routing (#1007, event-router.js): the first save of a record is handed to the router, never inside the save (a fatal exit
// runs no consumer); the state it answers is one more update. Updates and records continued after a restart are not handed.
const { randomUUID } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { escapeRegExp } = require('../../engine/source-text');
const { redact, scrub } = require('../evidence/findings');
const { writeFileAtomic } = require('../workspace-files/atomic-state');
const { DEFAULT_SETTINGS, readSettings } = require('../workspace-files/settings');
const { mayRead, visibleHistory } = require('./event-access');
const {
  decodeCursor,
  encodeCursor,
  highestPlace,
  inOrder,
  linesAfter,
  markAfter,
  nextPosition,
} = require('./event-cursor');
const { createOccurrences } = require('./occurrences');

/**
 * @typedef {Parameters<Parameters<typeof import('@craftorio/shared/event-record').connectHub>[0]>[0] & { position?: number }} EventRecord
 *   a record of schema 1; position: the hub's (#1005), absent in the lines saved before it
 * @typedef {EventRecord['evidence']} Evidence
 * @typedef {EventRecord['scope']} Scope
 * @typedef {{ records: EventRecord[], skipped: number }} History
 * @typedef {{ records: EventRecord[], skipped: number, cursor: string | null, resync: 'expired' | 'malformed' | null }} News
 * @typedef {import('./event-cursor').CursorEntry} CursorEntry
 * @typedef {import('./occurrences').Occurrence} Occurrence
 * @typedef {{
 *   record: EventRecord, file: string, project: string | null, writing: boolean, occurrence: Occurrence | null,
 *   update: boolean, due: number, sampled: boolean, first: boolean, routed: Entry | null,
 * }} Entry project: the id received, which a record outside a project's folder loses; never written. update: a new state
 *   of a record held before. due: from when a batch that was not asked for writes it. sampled: its evidence is counted.
 *   first: its save is the record's first one, still to be routed. routed: its routing state, when it has no occurrence
 * @typedef {{ path: string, projectId: string | null, occurrences: ReturnType<typeof createOccurrences>, read: boolean, checkedAt: number }} Folder
 *   read: its saved occurrences are known; checkedAt: the last check of its waits
 * @typedef {{
 *   root?: string | null, instanceId?: string | null, home?: string, platform?: string, log?: (text: string) => void,
 *   router?: () => import('./event-router').EventRouter | null,
 * }} HubOptions
 */

// The recorder's limits, which it does not export
const QUEUE_LIMIT = 1000; // records in memory, the ones being written included
const EVIDENCE_KEPT = 200; // of them, the ones that keep their evidence
const TEXT_CUT = [2000]; // the length of a cause, an id or an error's code that the recorder cut
const EVIDENCE_CUT = [...TEXT_CUT, 4000, 1000, 200]; // and of a text of truncated evidence

const BATCH_MS = 50; // how long records wait for others before a write
const COUNT_MS = 60 * 1000; // how long a change of only the count waits after the occurrence's last write
const DAY_MS = 864e5; // between two checks of a folder's waits
const NEWLINE = 10;
const EVENTS_FILE = 'events.jsonl';
const WAITS_FILE = 'waits.jsonl';
const CURSOR_FILE = 'oldest-cursor.json'; // { recordedAt }, written when waits expire
// An id that is a plain folder name on every system: no separator, no dot at either end
const PROJECT_ID = /^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9_-])?$/i;
const INSTANCE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** @returns {Scope} */
const noScope = () => ({ kind: 'global', projectId: null, itemId: null, runId: null });
const noCorrelation = () => ({ id: null, subject: null, parentEventId: null, channel: null });

/** @param {Evidence} evidence */
const hasEvidence = ({ facts, refs }) => refs.length > 0 || Object.keys(facts).length > 0;

// --- Cleaning ---

/** A copy of plain data with each text and each key changed. @param {any} value @param {(text: string) => string} ofText @param {(key: string) => string} [ofKey] @returns {any} */
function mapTexts(value, ofText, ofKey = (key) => key) {
  if (typeof value === 'string') return ofText(value);
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => mapTexts(v, ofText, ofKey));
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [ofKey(key), mapTexts(v, ofText, ofKey)]));
}

/** A text of a length the recorder cuts at loses its last word: half a credential matches no pattern. @param {number[]} lengths */
const withoutCutWord = (lengths) => (/** @type {string} */ text) => (lengths.includes(text.length) ? text.replace(/(?<!\S)\S+$/, '') : text);

// A link from its `://` to the next one, then its query and fragment
const LINK = /:\/\/((?:(?!:\/\/)[^\s"?#])*)([?#][^\s"]*)?/g;
// The user and password: up to the last `@` before the path, or, when what follows `:` is no port, up to the last `@`
// (a password may hold `/`, `?` or `#`)
const LINK_USER = /^(?:[^/?#]*@|[^/?#@:[]*:(?!\d*(?:[/?#]|$)).*@)/;

/** @param {string} text */
const cleanLinks = (text) => text.replace(LINK, (_link, /** @type {string} */ address, /** @type {string} */ query = '') => (
  `://${`${address}${query}`.replace(LINK_USER, '').replace(/[?#].*$/, '')}`));

/**
 * The source of a pattern for a folder's path, with `/`, `\` or escaped `\\`, also encoded as in a file:// link; null
 * for a root or no folder. A longer name (`/home/anabela` for `/home/ana`) does not match. A drive is also found as
 * Git Bash, WSL and Cygwin write it: `/c`, `/mnt/c`, `/cygdrive/c`.
 * @param {string | null} folder @returns {string | null}
 */
function pathSource(folder) {
  if (!folder || !/^(?:[\\/]|[a-z]:)/i.test(folder)) return null;
  const names = folder.split(/[\\/]+/).filter(Boolean);
  if (names.every((name) => /^[a-z]:$/i.test(name))) return null;
  const forms = names.map((name, i) => {
    const written = [...new Set([name, encodeURI(name), encodeURIComponent(name)])].map(escapeRegExp);
    if (i === 0 && /^[a-z]:$/i.test(name)) written.push(`[\\\\/](?:(?:mnt|cygdrive)[\\\\/]+)?${name[0]}`);
    return `(?:${written.join('|')})`;
  });
  return `${/^[\\/]/.test(folder) ? '[\\\\/]' : ''}${forms.join('[\\\\/]+')}(?![\\p{L}\\p{N}_]|[.-][\\p{L}\\p{N}_])`;
}

/**
 * The rest of a path inside the workspace: to the closing quote when the path is quoted; else to a space, unless
 * the next word has a separator too (a folder name with a space).
 * @param {string} folder the folder's pattern
 */
function insideSource(folder) {
  const rest = '(?:[^\\s"\'`]|["\'`](?=[\\\\/\\p{L}\\p{N}])| (?=[^\\s"\'`]*[\\\\/]))*';
  return `(?:(?<=(["'\`]))${folder}(?:(?!\\1)[^\\r\\n])*(?=\\1)|${folder})${rest}`;
}

/**
 * The cleaning of a record, for one home and one workspace.
 * @param {{ root: string | null, home: string, platform: string }} machine
 * @returns {{ clean: (record: EventRecord, scope: Scope) => EventRecord, cleanText: (text: string) => string, withoutHome: (text: string) => string }}
 *   cleanText: a text of no record and no project; withoutHome: only the home path changed
 */
function cleaner({ root, home, platform }) {
  const flags = platform === 'win32' ? 'giu' : 'gu';
  const homeSource = pathSource(home);
  const rootSource = pathSource(root);
  const homePath = homeSource && new RegExp(homeSource, flags);
  const insideRoot = rootSource && new RegExp(insideSource(rootSource), flags);

  const withoutHome = (/** @type {string} */ text) => (homePath ? text.replace(homePath, '~') : text);
  // the workspace first: it is often inside the home
  const withoutPlaces = (/** @type {string} */ text) => withoutHome(insideRoot ? text.replace(insideRoot, '<workspace>') : text);
  const cleanText = (/** @type {string} */ text) => withoutPlaces(cleanLinks(redact(text)));
  /** @param {EventRecord} record @param {Scope} scope @returns {EventRecord} */
  const clean = (record, scope) => {
    // the workspace's folder names tell projects apart
    const places = scope.projectId ? withoutHome : withoutPlaces;
    const ofText = (/** @type {string} */ text) => places(cleanLinks(text));
    // the cut word goes first: redacting changes a text's length. `scrub` leaves the text of the keys it keeps
    const cleanTexts = (/** @type {any} */ value, /** @type {number[]} */ cutAt) => (
      mapTexts(scrub(mapTexts(value, withoutCutWord(cutAt))), ofText, (key) => ofText(redact(key))));

    const { evidence } = record;
    const cutAt = evidence.truncated ? EVIDENCE_CUT : TEXT_CUT;
    const facts = cleanTexts(evidence.facts, cutAt);
    const refs = cleanTexts(evidence.refs, cutAt);
    const changed = JSON.stringify([facts, refs]) !== JSON.stringify([evidence.facts, evidence.refs]);
    return {
      ...record,
      scope,
      correlation: cleanTexts(record.correlation, TEXT_CUT),
      time: { ...record.time },
      cause: cleanTexts(record.cause, TEXT_CUT),
      evidence: { facts, refs, truncated: evidence.truncated, redacted: evidence.redacted || changed },
      actions: cleanTexts(record.actions, TEXT_CUT),
      context: cleanTexts(record.context, TEXT_CUT),
    };
  };
  return { clean, cleanText, withoutHome };
}

/** A record with none of its free texts, which are not even read. @param {EventRecord} record @param {Scope} scope @returns {EventRecord} */
const withoutTexts = ({ schema, id, kind, name, module, time, count, routing, resolution }, scope) => ({
  schema,
  id,
  kind,
  name,
  module,
  scope,
  correlation: noCorrelation(),
  time: { ...time },
  count,
  cause: null,
  evidence: { facts: {}, refs: [], truncated: true, redacted: true },
  actions: [],
  context: { screen: null },
  routing,
  resolution,
});

// --- Queue ---

/** The record that counts the ones with no room, starting with this one. @param {EventRecord} record @returns {EventRecord} */
const overflowOf = ({ schema, scope: { projectId }, time, count, evidence, position }) => ({
  schema,
  id: `evt_${randomUUID()}`,
  kind: 'failure',
  name: 'shared.queue.overflowed',
  module: 'shared',
  scope: projectId ? { kind: 'project', projectId, itemId: null, runId: null } : noScope(),
  correlation: noCorrelation(),
  time: { ...time },
  count,
  cause: null,
  evidence: { facts: {}, refs: [], truncated: evidence.truncated || hasEvidence(evidence), redacted: false },
  actions: [],
  context: { screen: null },
  routing: { state: 'unmapped', consumers: [] },
  resolution: { state: 'open', by: null, at: null, previousId: null },
  position,
});

/** What two records must share to be joined. @param {Entry} entry */
const keyOf = ({ file, project, occurrence, record: { kind, module, name, scope, correlation: { subject, id } } }) => (
  JSON.stringify([file, project, kind, module, name, scope, subject && [subject, id], occurrence && occurrence.record.id]));

/** @param {Pick<Entry, 'record' | 'file' | 'project'> & Partial<Entry>} fields @returns {Entry} */
const entryOf = (fields) => ({
  writing: false, occurrence: null, update: false, due: 0, sampled: false, first: !fields.update, routed: null, ...fields,
});

/** A later state of the same occurrence, which has all of this one, waits too. @param {Entry} entry */
const isOutdated = (entry) => entry.occurrence !== null && entry.occurrence.entry !== entry;

/** @param {Entry} held @param {Entry} repeat */
function join({ record: held }, { record: repeat }) {
  held.count += repeat.count;
  held.time.lastSeenAt = repeat.time.lastSeenAt;
  if (repeat.evidence.truncated || hasEvidence(repeat.evidence)) held.evidence.truncated = true;
}

/** The records in memory: those waiting and those being written. */
function createQueue() {
  /** @type {Set<Entry>} */
  const entries = new Set();
  let evidenceHeld = 0;
  let updates = 0; // they take no room: their occurrence is in memory anyway, and a lost one would lose its count
  /** Where repeats go, by key: from the time the queue is full until the next write. @type {Map<string, Entry> | null} */
  let joinable = null;

  const isFull = () => entries.size - updates >= QUEUE_LIMIT;

  /** Counts the evidence of a record, or drops it. @param {Entry} entry */
  function sample(entry) {
    const { record } = entry;
    if (entry.sampled || !hasEvidence(record.evidence)) return;
    entry.sampled = evidenceHeld < EVIDENCE_KEPT;
    if (entry.sampled) evidenceHeld += 1;
    else record.evidence = { facts: {}, refs: [], truncated: true, redacted: record.evidence.redacted };
  }

  /** @param {Entry} entry */
  function add(entry) {
    sample(entry);
    entries.add(entry);
    if (entry.update) updates += 1;
    if (entry.occurrence) entry.occurrence.entry = entry;
  }

  /** Returns whether it was held. @param {Entry} entry */
  function remove(entry) {
    if (!entries.delete(entry)) return false;
    if (entry.sampled) evidenceHeld -= 1;
    if (entry.update) updates -= 1;
    if (entry.occurrence && entry.occurrence.entry === entry) entry.occurrence.entry = null;
    return true;
  }

  /** Leaves only the latest state of each occurrence, for states that are not in the file. @param {Entry[]} among */
  function dropOutdated(among) {
    for (const entry of among.filter((e) => entries.has(e) && isOutdated(e))) {
      const latest = entry.occurrence && entry.occurrence.entry;
      if (!latest) continue;
      latest.due = Math.min(latest.due, entry.due);
      latest.first ||= entry.first;
      remove(entry);
    }
  }

  /**
   * Joins the repeats that wait. A record being written takes none: its line may already be in the file. Nor does the
   * routing state of a record with no occurrence: it repeats nothing.
   */
  function joinRepeats() {
    /** @type {Map<string, Entry>} */
    const byKey = new Map();
    for (const entry of [...entries].filter((e) => !e.writing && (e.occurrence || !e.update))) {
      const key = keyOf(entry);
      const held = byKey.get(key);
      if (held) {
        join(held, entry);
        remove(entry);
      } else byKey.set(key, entry);
    }
    return byKey;
  }

  /** Joins the entry to its repeat, or adds it. @param {Map<string, Entry>} byKey @param {Entry} entry */
  function joinOrAdd(byKey, entry) {
    const key = keyOf(entry);
    const held = byKey.get(key);
    if (held) join(held, entry);
    else {
      byKey.set(key, entry);
      add(entry);
    }
  }

  /** Whether one more record can be kept as it is, after the repeats are joined. */
  function hasRoom() {
    if (!joinable && isFull()) joinable = joinRepeats();
    return !isFull();
  }

  return {
    /** A new state: of an occurrence, in the place of the one that waits, unless that one is being written. @param {Entry} entry */
    change(entry) {
      const { occurrence, record, due } = entry;
      if (!occurrence) {
        entries.add(entry);
        updates += 1;
        return;
      }
      const held = occurrence.entry;
      const evidenceChanged = record.evidence !== occurrence.record.evidence;
      occurrence.record = record;
      if (held && !held.writing) {
        held.record = record;
        held.due = Math.min(held.due, due);
        if (evidenceChanged) sample(held);
        return;
      }
      if (evidenceChanged) sample(entry);
      entries.add(entry);
      updates += 1;
      occurrence.entry = entry;
    },
    dropOutdated,
    /** @param {Entry} entry */
    has: (entry) => entries.has(entry),
    hasRoom,
    /** All that is held, in the order received. @returns {Entry[]} */
    held: () => [...entries],
    /** @param {Entry} entry */
    hold(entry) {
      const room = hasRoom();
      if (!joinable) add(entry);
      else if (room || joinable.has(keyOf(entry))) joinOrAdd(joinable, entry);
      else joinOrAdd(joinable, entryOf({ record: overflowOf(entry.record), file: path.join(path.dirname(entry.file), EVENTS_FILE), project: null }));
    },
    /** The batch ended: what it could not write takes repeats again. @param {Entry[]} batch */
    release(batch) {
      for (const entry of batch) entry.writing = false;
      dropOutdated(batch);
      joinable = null;
    },
    remove,
    /** Marks what a batch writes. @param {(entry: Entry) => boolean} isDue @returns {Entry[]} */
    take(isDue) {
      // each batch that fails may leave one more overflow record per folder: they become one again
      if (entries.size - updates > QUEUE_LIMIT) joinRepeats();
      joinable = null;
      const taken = [...entries].filter((entry) => !entry.writing && isDue(entry));
      for (const entry of taken) entry.writing = true;
      return taken;
    },
  };
}

// --- Files ---

/** @param {Entry} entry */
function lineOf({ record, update }) {
  // an update may have waited a minute: a reader that goes by recordedAt must still find it new
  if (update) record.time.recordedAt = new Date().toISOString();
  return `${JSON.stringify(record)}\n`;
}

/** The entries by file, in their order. @param {Entry[]} entries @returns {Map<string, Entry[]>} */
function byFile(entries) {
  /** @type {Map<string, Entry[]>} */
  const files = new Map();
  for (const entry of entries) {
    const ofFile = files.get(entry.file);
    if (ofFile) ofFile.push(entry);
    else files.set(entry.file, [entry]);
  }
  return files;
}

/** The bytes to add to a file. @param {string[]} lines @param {boolean} cut the file's last line has no end */
const bytesOf = (lines, cut) => Buffer.from(`${cut ? '\n' : ''}${lines.join('')}`);

/**
 * The entries whose record is whole in the file, when the disk took only the first bytes. A line may lack its end: the
 * next write adds it.
 * @param {Entry[]} entries @param {string[]} lines @param {boolean} cut @param {number} written
 */
function savedOf(entries, lines, cut, written) {
  let end = cut ? 1 : 0;
  return entries.filter((_entry, i) => {
    end += Buffer.byteLength(lines[i]);
    return end - 1 <= written;
  });
}

/**
 * Adds the entries in one write, so another process's lines never fall inside one. Returns the ones that were saved:
 * a disk that fills up may take only a part.
 * @param {string} file @param {Entry[]} entries
 */
async function append(file, entries) {
  const lines = entries.map(lineOf);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.promises.open(file, 'a+');
  try {
    const { size } = await handle.stat();
    const last = Buffer.alloc(1, NEWLINE);
    if (size) await handle.read(last, 0, 1, size - 1);
    const cut = last[0] !== NEWLINE;
    return savedOf(entries, lines, cut, (await handle.write(bytesOf(lines, cut))).bytesWritten);
  } finally {
    await handle.close();
  }
}

/** The same at once. @param {string} file @param {Entry[]} entries */
function appendSync(file, entries) {
  const lines = entries.map(lineOf);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, 'a+');
  try {
    const { size } = fs.fstatSync(fd);
    const last = Buffer.alloc(1, NEWLINE);
    if (size) fs.readSync(fd, last, 0, 1, size - 1);
    const cut = last[0] !== NEWLINE;
    return savedOf(entries, lines, cut, fs.writeSync(fd, bytesOf(lines, cut)));
  } finally {
    fs.closeSync(fd);
  }
}

/** A saved line, null when it is damaged. @param {string} line @returns {EventRecord | null} */
function parseLine(line) {
  try {
    const record = JSON.parse(line);
    return typeof record.id === 'string' && typeof record.name === 'string' && record.scope ? record : null;
  } catch {
    return null; // cut by a crash, or not a record
  }
}

/** Nothing, for a file that does not exist. @param {unknown} e @returns {Buffer} */
function noBytes(e) {
  if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return Buffer.alloc(0);
  throw e;
}
/** @param {string} file @returns {Promise<Buffer>} */
const bytesIn = (file) => fs.promises.readFile(file).catch(noBytes);
/** @param {string} file @returns {Buffer} */
function bytesInSync(file) {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    return noBytes(e);
  }
}

/** @param {Buffer} bytes */
const linesOf = (bytes) => bytes.toString('utf8').split('\n').filter((line) => line.trim());

/** The same lines as they are, each with its end. @param {Buffer} bytes @returns {Buffer[]} */
function rawLinesOf(bytes) {
  const lines = [];
  for (let start = 0; start < bytes.length;) {
    const end = bytes.indexOf(NEWLINE, start) + 1 || bytes.length;
    lines.push(bytes.subarray(start, end));
    start = end;
  }
  return lines;
}

/** The records of a folder that belong to the project, or to none. @param {string | null} folder @param {string | null} projectId @returns {Promise<History>} */
async function readFolder(folder, projectId) {
  if (!folder) return { records: [], skipped: 0 };
  return historyOf(await bytesIn(path.join(folder, EVENTS_FILE)), await bytesIn(path.join(folder, WAITS_FILE)), projectId);
}

/** @param {Buffer} events @param {Buffer} waits @param {string | null} projectId @returns {History} */
function historyOf(events, waits, projectId) {
  const parsed = [...linesOf(events), ...linesOf(waits)].map(parseLine);
  // a record written twice (a synchronous flush during a batch, a retried write) counts once, as last written
  /** @type {Map<string, EventRecord>} */
  const byId = new Map();
  for (const record of parsed) {
    // checked again: two ids that differ only in case share a folder on Windows
    if (record && (record.scope.projectId || null) === projectId) byId.set(record.id, record);
  }
  return { records: [...byId.values()], skipped: parsed.filter((record) => !record).length };
}

// --- Reads after a cursor ---

/** @param {'expired' | 'malformed'} resync @returns {News} */
const resyncFor = (resync) => ({ records: [], skipped: 0, cursor: null, resync });

/** The lines that have their end: one still being written is left for a later read. @param {Buffer} bytes */
const wholeLinesOf = (bytes) => rawLinesOf(bytes).filter((line) => line.at(-1) === NEWLINE && line.toString('utf8').trim());

/**
 * What a folder has after the cursor's entry, and the next entry; null when the entry expired. A denied project answers
 * as one with no events.
 * @param {unknown} context
 * @param {{ projectId: string | null, held: CursorEntry | null, events: Buffer, waits: Buffer, oldest: string | null }} source
 *   held: the cursor's entry @param {number} at when the read started
 * @returns {History & { entry: CursorEntry } | null}
 */
function newsOf(context, { projectId, held, events, waits, oldest }, at) {
  if (!mayRead(context, projectId)) return { records: [], skipped: 0, entry: { projectId, at, events: null, waits: null } };
  if (held && oldest && held.at < Date.parse(oldest)) return null;
  const [eventMark, waitMark] = [held && held.events, held && held.waits];
  const [eventLines, waitLines] = [wholeLinesOf(events), wholeLinesOf(waits)];
  const [newEvents, newWaits] = [linesAfter(eventLines, eventMark), linesAfter(waitLines, waitMark)];
  if (!newEvents || !newWaits) return null;
  const { records, skipped } = visibleHistory(context, projectId, historyOf(Buffer.concat(newEvents), Buffer.concat(newWaits), projectId));
  const visible = new Set(records.map(({ id }) => id));
  // a damaged line was counted in `skipped`: marked too, so it is counted once
  const isSeen = (/** @type {Buffer} */ line) => {
    const record = parseLine(line.toString('utf8'));
    return !record || visible.has(record.id);
  };
  const entry = { projectId, at, events: markAfter(eventLines, newEvents, isSeen, eventMark), waits: markAfter(waitLines, newWaits, isSeen, waitMark) };
  return { records, skipped, entry };
}

// --- Expired waits ---

/** A wait's age counts from its end; one still open, from the last time it was seen. @param {EventRecord} record */
const lastMomentOf = ({ time, resolution }) => Date.parse((resolution?.state === 'ended' && resolution.at) || time?.lastSeenAt);

/**
 * Splits waits.jsonl: the bytes that stay, the ids that leave with all their lines, and the newest recordedAt of those.
 * @param {Buffer} waits @param {(record: EventRecord) => boolean} isExpired
 */
function withoutExpired(waits, isExpired) {
  const lines = rawLinesOf(waits).map((bytes) => ({ bytes, record: parseLine(bytes.toString('utf8')) }));
  /** @type {Map<string, EventRecord>} */
  const byId = new Map();
  for (const { record } of lines) if (record) byId.set(record.id, record);
  const expired = [...byId.values()].filter((record) => record.kind === 'wait' && isExpired(record));
  const ids = new Set(expired.map(({ id }) => id));
  const kept = Buffer.concat(lines.filter(({ record }) => !record || !ids.has(record.id)).map(({ bytes }) => bytes));
  return { kept, ids, newest: newestOf(expired.map(({ time }) => time?.recordedAt)) };
}

/** The latest of the times that are valid, null when none is. @param {unknown[]} times @returns {string | null} */
function newestOf(times) {
  const valid = times.flatMap((time) => (typeof time === 'string' && Number.isFinite(Date.parse(time)) ? [time] : []));
  return valid.reduce((/** @type {string | null} */ newest, time) => (newest && Date.parse(newest) >= Date.parse(time) ? newest : time), null);
}

/** The cursor saved in a folder. @param {string} folder @returns {string | null} */
function savedCursor(folder) {
  const text = bytesInSync(path.join(folder, CURSOR_FILE)).toString('utf8');
  try {
    return newestOf([JSON.parse(text).recordedAt]);
  } catch {
    return null; // none, or damaged: the next waits that expire write it again
  }
}

/**
 * The hub of a workspace, or of an instance while no workspace is open (`root` null).
 * @param {HubOptions} [options] home: the user's home folder; log: takes one line for the app log; router: answers the
 *   router connected now, asked after each save
 */
function createEventHub({
  root = null, instanceId = null, home = os.homedir(), platform = process.platform, log = console.warn, router = () => null,
} = {}) {
  const { clean, withoutHome } = cleaner({ root, home, platform });
  const queue = createQueue();
  /** @type {Map<string, Folder>} */
  const folders = new Map();
  /** @type {NodeJS.Timeout | null} */
  let timer = null;
  let timerAt = 0;
  /** The last batch asked for; it never rejects. @type {Promise<void>} */
  let batch = Promise.resolve();
  let batchStarted = true;
  let batchTakesAll = false; // the batch not started yet was asked for by a flush, not only by the timer
  let failing = false;
  let lastPosition = 0;

  const isProject = (/** @type {unknown} */ id) => typeof id === 'string' && PROJECT_ID.test(id);
  const projectFolder = (/** @type {string} */ id) => (root && isProject(id) ? path.join(root, 'events', 'projects', id) : null);
  const globalFolder = root ? path.join(root, 'events', 'global') : null;
  const instanceFolder = home && instanceId && INSTANCE_ID.test(instanceId) ? path.join(home, '.craftorio', 'events', instanceId) : null;

  /** @param {string} text never an error's message: it has paths */
  function tell(text) {
    try {
      log(text);
    } catch {
      // a log that fails changes nothing for the events
    }
  }
  /** Tells the app log once, until a batch works. @param {string} why */
  function failed(why) {
    if (failing) return;
    failing = true;
    tell(`Recorded events could not be saved: ${why}.`);
  }
  const codeOf = (/** @type {any} */ e) => (e && e.code) || 'unknown error';
  const failedWrite = (/** @type {unknown} */ e) => failed(`the disk refused them (${codeOf(e)}). They wait in memory for the next try`);

  /** @param {string} folderPath @param {string | null} projectId @returns {Folder} */
  function folderAt(folderPath, projectId) {
    const folder = folders.get(folderPath) || { path: folderPath, projectId, occurrences: createOccurrences(), read: false, checkedAt: 0 };
    folders.set(folderPath, folder);
    return folder;
  }
  const folderOf = (/** @type {Entry} */ { file }) => /** @type {Folder} */ (folders.get(path.dirname(file)));

  /** Queues the new state of an occurrence. @param {Folder} folder @param {import('./occurrences').Change} change */
  function change(folder, { occurrence, record, countOnly }) {
    const now = Date.now();
    const due = countOnly ? Math.min(occurrence.writtenAt || now, now) + COUNT_MS : 0;
    const file = path.join(folder.path, fileFor(record));
    queue.change(entryOf({ record, file, project: occurrence.project, occurrence, update: true, due }));
    wakeIn(Math.max(due - now, BATCH_MS));
  }

  /** Queues the routing state of a record with no occurrence. @param {Entry} state */
  function changeRouting(state) {
    queue.change(state);
    wakeIn(BATCH_MS);
  }

  /** Routes records just saved for the first time, and queues the state of each one that has a new one. @param {Entry[]} entries */
  function deliver(entries) {
    const connected = router();
    if (!connected) return;
    for (const entry of entries) {
      const routing = connected.route(entry.record);
      if (!routing) continue;
      const { occurrence, file, project } = entry;
      const { record } = occurrence || entry; // an occurrence may have changed since it was saved
      const state = { ...record, time: { ...record.time }, routing };
      if (occurrence) change(folderOf(entry), { occurrence, record: state, countOnly: false });
      else {
        entry.routed = entryOf({ record: state, file, project, update: true });
        changeRouting(entry.routed);
      }
    }
  }

  /** The saved entries leave the queue, so a retry or a join never counts them again. @param {Entry[]} entries @param {Entry[]} saved */
  function settle(entries, saved) {
    /** @type {Entry[]} */
    const toRoute = [];
    for (const entry of saved) {
      const wasHeld = queue.remove(entry);
      const { occurrence, record, routed } = entry;
      if (wasHeld && entry.first) toRoute.push(entry);
      // as below: synchronous flushes wrote the record and its routing state while the record was on its way
      if (!wasHeld && routed && !queue.has(routed)) changeRouting(routed);
      if (!occurrence) continue;
      occurrence.writtenAt = Date.now();
      // a synchronous flush wrote a later state while this one was on its way: that state goes last again
      if (!wasHeld && !occurrence.entry && occurrence.record !== record) change(folderOf(entry), { occurrence, record: occurrence.record, countOnly: false });
    }
    if (toRoute.length) setImmediate(deliver, toRoute); // not here: the process may be ending
    if (saved.length < entries.length) throw Object.assign(new Error('The disk took only a part of the records.'), { code: 'ENOSPC' });
  }

  // --- Before a folder's write: its saved occurrences and its old waits ---

  const isCheckDue = (/** @type {Folder} */ folder) => Math.abs(Date.now() - folder.checkedAt) >= DAY_MS;
  const retentionDays = () => Number((root ? readSettings({ settings: path.join(root, 'settings.json') }) : DEFAULT_SETTINGS).notificationRetentionDays);

  /** Removes the old waits, and returns what is left in the file. @param {Folder} folder @param {Buffer} waits the file as read */
  function expireWaits(folder, waits) {
    folder.checkedAt = Date.now();
    const days = retentionDays();
    if (!(days > 0)) return waits;
    const limit = Date.now() - days * DAY_MS;
    // a wait with news to write is not old, whatever its saved lines say
    const current = new Set(queue.held().map(({ record }) => record.id));
    const { kept, ids, newest } = withoutExpired(waits, (record) => lastMomentOf(record) < limit && !current.has(record.id));
    const file = path.join(folder.path, WAITS_FILE);
    // another process added a line since the read: the next check removes them
    if (!ids.size || fs.statSync(file).size !== waits.length) return waits;
    if (newest) writeFileAtomic(path.join(folder.path, CURSOR_FILE), JSON.stringify({ recordedAt: newestOf([savedCursor(folder.path), newest]) }));
    writeFileAtomic(file, kept);
    folder.occurrences.forget(ids);
    return kept;
  }

  /** The files to read before the folder is written. @param {Folder} folder */
  function unread(folder) {
    if (!folder.read) return [WAITS_FILE, EVENTS_FILE];
    return isCheckDue(folder) ? [WAITS_FILE] : [];
  }

  /** What waits for a folder never written before goes above what is saved there, in the same order. @param {Folder} folder @param {EventRecord[]} saved */
  function moveAbove(folder, saved) {
    const highest = highestPlace(saved);
    const waiting = queue.held().filter((entry) => folderOf(entry) === folder).map(({ record }) => record);
    const first = waiting.reduce((lowest, { position = Infinity }) => Math.min(lowest, position), Infinity);
    const shift = Math.max(highest + 1 - first, 0);
    for (const record of waiting) record.position = Number(record.position) + shift;
    lastPosition = Math.max(lastPosition + shift, highest);
  }

  /** All at once, as a synchronous flush may have done it since the files were read. @param {Folder} folder @param {Buffer[]} read the files of `unread` */
  function prepare(folder, [waits, events]) {
    let left = waits;
    if (waits && isCheckDue(folder)) {
      try {
        left = expireWaits(folder, waits);
      } catch (e) {
        tell(`Old recorded waits could not be removed (${codeOf(e)}). The next daily check tries again.`); // no reason to hold the events back
      }
    }
    if (folder.read || !events) return;
    folder.read = true;
    queue.dropOutdated(queue.held().filter((entry) => folderOf(entry) === folder)); // none of them was ever written
    const { records } = historyOf(events, left, folder.projectId);
    moveAbove(folder, records); // before the saved occurrences, which keep their positions, join the queue
    for (const saved of folder.occurrences.adopt(records)) change(folder, saved);
    // what continues a saved record is not a first save (#1007)
    const savedIds = new Set(records.map(({ id }) => id));
    for (const entry of queue.held()) if (folderOf(entry) === folder && savedIds.has(entry.record.id)) entry.first = false;
  }

  /** @param {EventRecord} record */
  const fileFor = ({ kind }) => (kind === 'wait' ? WAITS_FILE : EVENTS_FILE);

  /**
   * Whether cleaning left a subject that still tells it from any other: only the home path may have changed. Two paths
   * inside the workspace, for one, are the same `<workspace>` in the global folder.
   * @param {string | null} received @param {string | null} cleaned
   */
  const tellsApart = (received, cleaned) => cleaned === received || (received !== null && cleaned === withoutHome(received));

  /** @param {EventRecord} record @returns {void} */
  function receive(record) {
    // by the id, never by scope.kind: that one is free text
    const { projectId } = record.scope;
    const ownFolder = projectId ? projectFolder(projectId) : null;
    const folderPath = ownFolder || (root ? globalFolder : instanceFolder);
    if (!folderPath) {
      failed('there is no workspace and no valid instance id');
      return;
    }
    const scope = ownFolder ? { ...record.scope } : noScope();
    /** @type {EventRecord} */
    let cleaned;
    try {
      cleaned = clean(record, scope);
    } catch {
      cleaned = withoutTexts(record, scope); // the error is not logged: it may hold the text
    }
    cleaned.time.recordedAt = new Date().toISOString();
    lastPosition = nextPosition(lastPosition);
    cleaned.position = lastPosition;
    const folder = folderAt(folderPath, ownFolder ? projectId : null);
    const { changes, occurrence, repeated } = tellsApart(record.correlation.subject, cleaned.correlation.subject)
      ? folder.occurrences.decide(cleaned, projectId, queue.hasRoom)
      : { changes: [], occurrence: null, repeated: false };
    for (const changed of changes) change(folder, changed);
    if (repeated) return;
    queue.hold(entryOf({ record: cleaned, file: path.join(folderPath, fileFor(cleaned)), project: projectId, occurrence }));
    wakeIn(BATCH_MS);
  }

  /** @param {boolean} takesAll also the counts that wait for their minute */
  async function writeBatch(takesAll) {
    const now = Date.now();
    const isDue = (/** @type {Entry} */ { due }) => takesAll || due <= now;
    const all = queue.take(isDue);
    let worked = true;
    /** @type {Set<Folder>} */
    const ready = new Set();
    for (const folder of new Set(all.map(folderOf))) {
      try {
        prepare(folder, await Promise.all(unread(folder).map((name) => bytesIn(path.join(folder.path, name)))));
        ready.add(folder);
      } catch (e) {
        worked = false;
        failedWrite(e);
      }
    }
    // what the saved occurrences changed goes in this batch too
    all.push(...queue.take((entry) => isDue(entry) && ready.has(folderOf(entry))));
    for (const [file, entries] of byFile(all.filter((entry) => ready.has(folderOf(entry))))) {
      const left = entries.filter(queue.has); // a synchronous flush may have written them meanwhile
      try {
        if (left.length) settle(left, await append(file, left));
      } catch (e) {
        worked = false;
        failedWrite(e);
      }
    }
    queue.release(all);
    if (worked && all.length) failing = false;
    wakeForCounts(now);
  }

  function stopTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  /** The next batch starts in this time at the latest. @param {number} ms */
  function wakeIn(ms) {
    const at = Date.now() + ms;
    if (timer && timerAt <= at) return;
    stopTimer();
    timerAt = at;
    timer = setTimeout(() => {
      timer = null;
      startBatch();
    }, ms);
    if (ms > BATCH_MS) timer.unref?.(); // counts that wait do not keep the app open: its stop flushes them
  }

  /**
   * The counts that were not due when the batch started, also the ones that fell due while it wrote. What was due and
   * failed has no time of its own: it goes with the next batch.
   * @param {number} startedAt
   */
  function wakeForCounts(startedAt) {
    const next = queue.held().reduce((first, { due }) => (due > startedAt ? Math.min(first, due) : first), Infinity);
    if (next < Infinity) wakeIn(Math.max(next - Date.now(), 1));
  }

  /** A batch that has not started yet takes what is held when it starts, so it answers for this call too. @returns {Promise<void>} */
  function startBatch() {
    if (batchStarted) {
      batchStarted = false;
      batch = batch.then(() => {
        const takesAll = batchTakesAll;
        batchStarted = true;
        batchTakesAll = false;
        return writeBatch(takesAll);
      });
    }
    return batch;
  }

  function flush() {
    stopTimer();
    batchTakesAll = true;
    return startBatch();
  }

  /** @returns {void} */
  function flushSync() {
    const now = Date.now();
    stopTimer();
    /** @type {Set<Folder>} */
    const ready = new Set();
    for (const folder of new Set(queue.held().map(folderOf))) {
      try {
        prepare(folder, unread(folder).map((name) => bytesInSync(path.join(folder.path, name))));
        ready.add(folder);
      } catch (e) {
        failedWrite(e);
      }
    }
    for (const [file, entries] of byFile(queue.held().filter((entry) => ready.has(folderOf(entry))))) {
      try {
        settle(entries, appendSync(file, entries));
      } catch (e) {
        failedWrite(e);
      }
    }
    queue.release([]); // what was written takes no more repeats
    wakeForCounts(now);
  }

  /** null: the events with no project. @param {string | null} projectId */
  const readableFolder = (projectId) => (projectId === null ? globalFolder || instanceFolder : projectFolder(projectId));

  /** @param {string | null} projectId */
  async function oldestCursor(projectId) {
    const folder = readableFolder(projectId);
    return folder ? savedCursor(folder) : null;
  }

  /**
   * @param {unknown} context a caller context (event-access.js) @param {{ projects: string[], globalEvents: boolean }} asked
   * @param {string | null} cursor of an earlier answer; null reads everything @returns {Promise<News>}
   */
  async function readAfter(context, { projects, globalEvents }, cursor) {
    const at = Date.now(); // before the files are read: what is saved meanwhile is newer than the cursor
    const entries = cursor === null ? new Map() : decodeCursor(cursor);
    if (!entries) return resyncFor('malformed');
    /** @type {(string | null)[]} */
    const asked = [...new Set(projects)].filter((id) => typeof id === 'string');
    if (globalEvents) asked.push(null);
    const sources = await Promise.all(asked.map(async (projectId) => {
      // a denied project is not even read: an error of its files would tell that it exists
      const folder = mayRead(context, projectId) ? readableFolder(projectId) : null;
      const [events, waits] = await Promise.all([EVENTS_FILE, WAITS_FILE].map((name) => (folder ? bytesIn(path.join(folder, name)) : Buffer.alloc(0))));
      // after the events, so that a retention between the two is noticed
      return { projectId, held: entries.get(projectId) || null, events, waits, oldest: folder && savedCursor(folder) };
    }));
    // the access is checked again here, with no wait before the answer
    const news = sources.map((source) => newsOf(context, source, at));
    const found = news.flatMap((one) => (one ? [one] : []));
    if (found.length < news.length) return resyncFor('expired');
    return {
      records: inOrder(found.flatMap(({ records }) => records)),
      skipped: found.reduce((sum, { skipped }) => sum + skipped, 0),
      cursor: encodeCursor(found.map(({ entry }) => entry)),
      resync: null,
    };
  }

  return {
    flush,
    flushSync,
    oldestCursor,
    readAfter,
    readGlobal: () => readFolder(globalFolder, null),
    readInstance: () => readFolder(instanceFolder, null),
    /** @param {string} projectId */
    readProject: (projectId) => readFolder(projectFolder(projectId), projectId),
    receive,
  };
}

module.exports = {
  cleaner,
  createEventHub,
};
