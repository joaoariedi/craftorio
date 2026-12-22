// Machine-wide slots (#199): at most one holder of a named slot at once across every run, app and
// agent on this machine. Used for Electron screenshots: several runs in parallel each starting the
// app (the `type: screenshots` step, the evidence agent's and the test writer's `npm run
// screenshot`) made the machine stop responding. The others wait.
//
// A slot is a file <dir>/<name>.slot created exclusively, holding { pid, host, token, started,
// holder }. It is freed by its holder (release), or taken over when its process is gone (same host)
// or it is older than maxHoldMs (a holder that hung). dir: CRAFTORIO_LOCKS_DIR, else the OS temp
// folder (shared by every workspace and every run's scratch workspace on this machine).
// A child process started by the holder (the screenshots step runs `npm run screenshot`) inherits
// the slot: the holder passes its token in SCREENSHOT_SLOT_ENV, and the child does not wait for it.
// The `suite` slot (#455): one whole-suite round at a time per machine, or up to CRAFTORIO_SUITE_SEATS (see Seats below) (the suite step, an agent's
// full `npm test`), with its own inherit variable SUITE_SLOT_ENV and a hold limit above the
// suite's largest timeout (SUITE_MAX_HOLD_MS). Each name has its defaults in SLOT_DEFAULTS.
// The line (#645): first come, first served. Who has to wait leaves a numbered place next to the slot,
// <dir>/<name>.<number>-<token>.wait holding { pid, host, asked, holder }, and only the first in the line
// may take a freed slot, so a run that frees it and asks again at once goes behind those waiting. The
// order is `asked` (ms, when it first asked: a recovered run gives its own, `askedAt`), then the number.
// A waiting process touches its place at each try: one whose process is gone (same host), or not touched
// for PLACE_STALE_MS (another machine, a reused pid, a process that hung), is dropped by the next reader;
// a waiter whose place was dropped while its computer slept puts it back with the same `asked`.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const SCREENSHOT_SLOT = 'screenshot';
const SCREENSHOT_SLOT_ENV = 'CRAFTORIO_SCREENSHOT_SLOT';
const MAX_HOLD_MS = 15 * 60e3;
const WAIT_MS = 20 * 60e3;
const SUITE_SLOT = 'suite';
const SUITE_SLOT_ENV = 'CRAFTORIO_SUITE_SLOT';
// suite-step's MAX_TIMEOUT_MS (3 h) plus a margin for its grace and reruns (not imported: a cycle)
const SUITE_MAX_HOLD_MS = 3 * 60 * 60e3 + 15 * 60e3;
// #640: the onboarding's project map and refactor ranking (service/areas/project-onboarding.js), held
// once per job; above the two Oracle / Product Owner turns (15 min each) with a margin
const ANALYSIS_SLOT = 'analysis';
const ANALYSIS_SLOT_ENV = 'CRAFTORIO_ANALYSIS_SLOT';
const ANALYSIS_MAX_HOLD_MS = 45 * 60e3;

const PLACE_STALE_MS = 60e3; // well above the polls (1 s)

// Seats: how many may hold a slot at once (1 unless said). The suite slot takes CRAFTORIO_SUITE_SEATS, read by the
// engine's own process (owner, 2026-12-11: two issues testing at once when the machine has the memory); a seat past the
// first is taken only while the machine has at least CRAFTORIO_SUITE_SEAT_FREE_MB free (default 8000): a whole suite
// can take several GB, and too little memory kills test processes in the middle (false failures).
const posIntEnv = (k, d) => { const n = Number(process.env[k]); return Number.isInteger(n) && n > 0 ? n : d; };
const SEAT_FREE_MB = () => posIntEnv('CRAFTORIO_SUITE_SEAT_FREE_MB', 8000);

const SLOT_DEFAULTS = {
  [ANALYSIS_SLOT]: { maxHoldMs: ANALYSIS_MAX_HOLD_MS, env: ANALYSIS_SLOT_ENV },
  [SCREENSHOT_SLOT]: { maxHoldMs: MAX_HOLD_MS, env: SCREENSHOT_SLOT_ENV },
  [SUITE_SLOT]: { maxHoldMs: SUITE_MAX_HOLD_MS, env: SUITE_SLOT_ENV, seats: () => Math.min(4, posIntEnv('CRAFTORIO_SUITE_SEATS', 1)) },
};
const defaultsOf = (name) => SLOT_DEFAULTS[name] || SLOT_DEFAULTS[SCREENSHOT_SLOT];

// The machine-wide folder, whatever CRAFTORIO_LOCKS_DIR says (a suite step sets its own): the E2E
// suite's Electron launches take the slot here, so they wait for every other run's captures
const machineSlotDir = () => path.join(os.tmpdir(), 'craftorio', 'locks');
const slotDir = () => process.env.CRAFTORIO_LOCKS_DIR || machineSlotDir();
const slotFile = (name, dir = slotDir()) => path.join(dir, `${name}.slot`);
// seat 1 is the slot's own file (what slotHolder reads), seat n > 1 is <name>.seat<n>.slot
const seatFile = (name, n, dir = slotDir()) => (n === 1 ? slotFile(name, dir) : path.join(dir, `${name}.seat${n}.slot`));
const seatsOf = (name, seats) => posInt(seats ?? (typeof defaultsOf(name).seats === 'function' ? defaultsOf(name).seats() : defaultsOf(name).seats)) || 1;
const posInt = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const freeMB = () => Math.round(os.freemem() / 1048576);

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const readSlot = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// Who holds one seat's file now, null when it is free (a stale holder is removed)
function holderOf(file, maxHoldMs) {
  if (!fs.existsSync(file)) return null;
  const held = readSlot(file);
  let mtime = Date.now();
  try { mtime = fs.statSync(file).mtimeMs; } catch { return null; }
  const stale = !held
    ? Date.now() - mtime > 10e3 // unreadable for a while: a half-written file
    : (held.host === os.hostname() && !pidAlive(held.pid)) || Date.now() - held.started > maxHoldMs;
  if (!stale) return held || { pid: null };
  try { fs.unlinkSync(file); } catch { /* another waiter removed it */ }
  return null;
}

/** Who holds the slot now ({ pid, host, token, started, holder }), null when it is free (a stale holder is removed). Seat 1. */
function slotHolder(name, { dir = slotDir(), maxHoldMs = defaultsOf(name).maxHoldMs } = {}) {
  return holderOf(slotFile(name, dir), maxHoldMs);
}

const PLACE_FILE = /^(\d+)-[0-9a-f]+\.wait$/;

/** Who waits for the slot, the first in the line first: [{ file, number, asked, pid, holder }]; the places left behind are removed. */
function slotLine(name, { dir = slotDir() } = {}) {
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return []; }
  const line = [];
  for (const f of files) {
    const number = f.startsWith(`${name}.`) && PLACE_FILE.exec(f.slice(name.length + 1))?.[1];
    if (!number) continue;
    const file = path.join(dir, f);
    let touched = 0;
    try { touched = fs.statSync(file).mtimeMs; } catch { continue; }
    // null: being written right now
    const p = readSlot(file);
    if ((p?.host === os.hostname() && !pidAlive(p.pid)) || Date.now() - touched > PLACE_STALE_MS) {
      try { fs.unlinkSync(file); } catch { /* another reader removed it */ }
      continue;
    }
    line.push({ file, number: Number(number), asked: p?.asked ?? touched, pid: p?.pid ?? null, holder: p?.holder || '' });
  }
  return line.sort((a, b) => a.asked - b.asked || a.number - b.number || (a.file < b.file ? -1 : 1));
}

// the places before `place` (a place's file); the whole line for who has none yet
function aheadOf(name, { dir, place }) {
  const line = slotLine(name, { dir });
  const i = line.findIndex((p) => p.file === place);
  return i < 0 ? line : line.slice(0, i);
}

// A place at the end of the line: { file, keep (at each try: still waiting), leave }
function joinLine(name, { dir = slotDir(), holder = '', asked }) {
  fs.mkdirSync(dir, { recursive: true });
  const number = Math.max(0, ...slotLine(name, { dir }).map((p) => p.number)) + 1;
  const file = path.join(dir, `${name}.${number}-${crypto.randomBytes(4).toString('hex')}.wait`);
  const write = () => fs.writeFileSync(file, JSON.stringify({ pid: process.pid, host: os.hostname(), asked, holder }));
  write();
  return {
    file,
    keep() {
      const now = new Date();
      try { fs.utimesSync(file, now, now); } catch {
        try { write(); } catch { /* the next try puts it back */ }
      }
    },
    leave() { try { fs.unlinkSync(file); } catch { /* gone */ } },
  };
}

/** The wait in words, from onWait's second argument: "next in line", "place 3 in line, after <who>, <who>". */
const lineText = (queue) => (queue?.place > 1 ? `place ${queue.place} in line, after ${queue.ahead.join(', ')}` : 'next in line');

// One try: { release, token } when taken, { held } when someone else has it or is before this one in the
// line (`place`: the caller's place, its file; also build-cache.js's Cargo target slots, #200)
function tryTake(name, { dir = slotDir(), maxHoldMs = defaultsOf(name).maxHoldMs, holder = '', inherit = process.env[defaultsOf(name).env], place = null, seats, freeMb = freeMB, minFreeMb = SEAT_FREE_MB() } = {}) {
  const n = seatsOf(name, seats);
  const held = [];
  let free = 0;
  for (let i = 1; i <= n; i++) {
    const current = holderOf(seatFile(name, i, dir), maxHoldMs);
    // the slot of the process that started this one
    if (current && inherit && current.token === inherit) return { release: () => {}, token: inherit, inherited: true };
    if (current) held.push(current);
    else if (!free && (i === 1 || held.length === 0 || freeMb() >= minFreeMb)) free = i;
  }
  if (!free) return { held: held[0] || { pid: null } };
  const [first] = aheadOf(name, { dir, place });
  if (first) return { held: first };
  fs.mkdirSync(dir, { recursive: true });
  const file = seatFile(name, free, dir);
  const token = crypto.randomBytes(8).toString('hex');
  try {
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, host: os.hostname(), token, started: Date.now(), holder, ...(free > 1 ? { seat: free } : {}) }), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') return { held: readSlot(file) || { pid: null } };
    throw e;
  }
  const release = () => { if (readSlot(file)?.token === token) { try { fs.unlinkSync(file); } catch { /* gone */ } } };
  return { release, token, ...(free > 1 ? { seat: free } : {}) };
}

/**
 * @typedef {{ dir?: string, seats?: number, freeMb?: () => number, minFreeMb?: number, waitMs?: number, pollMs?: number, onWait?: (holder?: any, queue?: { place: number, ahead: string[], asked: number }) => void, holder?: string, maxHoldMs?: number, inherit?: string, askedAt?: number | null }} WaitOptions
 */

// One wait in the line, shared by the two waits below: attempt() → the slot once it is this one's turn,
// else null; it throws after waitMs. leave() gives the place up, however the wait ended.
function waitInLine(name, /** @type {WaitOptions} */ { dir, waitMs = WAIT_MS, onWait = () => {}, holder, maxHoldMs, inherit, askedAt, seats, freeMb, minFreeMb }) {
  const t0 = Date.now();
  const asked = askedAt || t0;
  let place = null;
  let told = 0;
  return {
    attempt() {
      place?.keep();
      const r = tryTake(name, { dir, holder, maxHoldMs, inherit, place: place?.file, seats, ...(freeMb ? { freeMb } : {}), ...(minFreeMb ? { minFreeMb } : {}) });
      if (r.release) return { ...r, waitedMs: Date.now() - t0 };
      place ??= joinLine(name, { dir, holder, asked });
      const ahead = aheadOf(name, { dir, place: place.file });
      if (told !== ahead.length + 1) {
        told = ahead.length + 1;
        onWait(r.held, { place: told, ahead: ahead.map((p) => p.holder || `pid ${p.pid ?? '?'}`), asked });
      }
      if (Date.now() - t0 > waitMs) throw new Error(`the ${name} slot is still held by pid ${r.held?.pid ?? '?'} after ${Math.round(waitMs / 1000)} s`);
      return null;
    },
    leave: () => place?.leave(),
  };
}

/**
 * Waits for this one's turn and takes the slot → { release, token, waitedMs, inherited }. onWait(holder,
 * { place, ahead, asked }) is called when it has to wait and each time its place in the line changes
 * (place 1: next; ahead: who waits before it). askedAt (ms): when it first asked, for a wait a restart cut.
 * Throws after waitMs or when the signal aborts.
 */
async function acquireSlot(name, /** @type {WaitOptions & { signal?: AbortSignal }} */ { pollMs = 1000, signal, ...opts } = {}) {
  const wait = waitInLine(name, opts);
  try {
    for (;;) {
      const got = wait.attempt();
      if (got) return got;
      if (signal?.aborted) throw new Error('Cancelled');
      await new Promise((res) => setTimeout(res, pollMs));
    }
  } finally {
    wait.leave();
  }
}

/** acquireSlot for a process that has nothing else to do while it waits (scripts/screenshot.js). */
function acquireSlotSync(name, /** @type {WaitOptions} */ { pollMs = 1000, ...opts } = {}) {
  const nap = new Int32Array(new SharedArrayBuffer(4));
  const wait = waitInLine(name, opts);
  try {
    for (;;) {
      const got = wait.attempt();
      if (got) return got;
      Atomics.wait(nap, 0, 0, pollMs);
    }
  } finally {
    wait.leave();
  }
}

module.exports = {
  acquireSlot,
  acquireSlotSync,
  ANALYSIS_MAX_HOLD_MS,
  ANALYSIS_SLOT,
  ANALYSIS_SLOT_ENV,
  lineText,
  machineSlotDir,
  MAX_HOLD_MS,
  pidAlive,
  SCREENSHOT_SLOT,
  SCREENSHOT_SLOT_ENV,
  seatFile,
  slotDir,
  slotFile,
  slotHolder,
  slotLine,
  SUITE_MAX_HOLD_MS,
  SUITE_SLOT,
  SUITE_SLOT_ENV,
  tryTake,
};
