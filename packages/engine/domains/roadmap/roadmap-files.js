// @ts-check
// #640 A planned roadmap item's expected files against the project's main branch, after a merge and right before a
// start: checkItemFiles(item, { repo, base, ask }) reads the paths of the item's issues (`## Expected files`, always
// from the issues' text, never from an earlier map) and compares each with the committed tree of `base` (never the
// folder's checkout nor its uncommitted files):
// - still there (a file, or a folder with a file under it), or marked `(new)`: kept as it is;
// - moved or renamed (followed through git's history, `-M`, to its last name; a whole folder to its new folder, with
//   its trailing slash): its new path replaces it in the map, a `moved` change says so;
// - split (a folder whose files went to several folders) or rewritten (a file deleted in a commit that adds a file
//   beside it or with its name: git could not pair them): a `split` change with the candidates; `ask({ path,
//   candidates })`, the only model call, may answer the paths to use (kept as the change's `chosen`); with no answer
//   the path is to review;
// - gone (deleted, or never there; a glob nothing matches): a `gone` change, to review.
// → { files, changes: [{ kind, from, to }], review }: roadmap-schedule.js uses `files` instead of the issues' lists,
// and an item with paths to `review` never starts beside another. The issue's own text is never rewritten.
// #967: only the paths a line lists count (expected-files.js listedEntries, the refinement's parser); one its
// description names is context: never in the map, never asked about.
// #698: an item with no `## Expected files` is checked with the paths its text names elsewhere (expected-files.js
// textEntries), only the ones on the base or marked `(new)`; one that names no path at all gets
// `question: { text: FILES_QUESTION }` (no files: it waits for nobody), which the service asks once.
// fileMapField: the map an edit keeps from the stored item (roadmap.js cleanItem). The service's side (when it runs,
// the base it reads, the running runs' changed files): service/roadmap-files.js.

'use strict';

const path = require('path');
const { present } = require('../../engine/expected-files');
const { LOG_ARGS, parseLog } = require('@craftorio/shared/architecture-model');
const { gitSync } = require('../../engine/engine-git');
const { listedEntries, textEntries } = require('../../engine/expected-files');
const { itemIssues } = require('../backlog/issues');

// #698: what an item that names no file asks (the service asks the Product Owner once, service/roadmap-files.js)
const FILES_QUESTION = 'Which files will this change?';

const GIT_TIMEOUT_MS = 60e3;
// the commits of a base: the order git made them (a parent before its child), renames paired (the city's LOG_ARGS,
// the format parseLog reads)
const HISTORY_ARGS = ['log', '--topo-order', '--reverse', '--diff-filter=ACDR', ...LOG_ARGS];
// tree and history by repository and commit, for the items of one dispatch (a few bases at most)
const MEMO_SIZE = 8;
const memo = new Map();

const MAX_BUFFER = 1 << 28;
// an engine git (engine-git.js gitSync: no fsmonitor, no hook, the allowlisted environment), its output. Synchronous on
// purpose, like affected-tests.js changedFiles: a dispatch reads the roadmap, checks its files and advances it with no
// turn of the event loop in between, so no other dispatch (the start-up one, a run that ended) interleaves with it; the
// reads are small (rev-parse each dispatch; ls-tree and log once per base commit, remembered below).
/** @param {string} repo @param {string[]} args @returns {Promise<string>} */
const git = async (repo, args) => gitSync(repo, ['-c', 'core.quotepath=off', ...args], { timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER });

async function remembered(key, read) {
  if (!memo.has(key)) {
    if (memo.size >= MEMO_SIZE) memo.delete(memo.keys().next().value);
    memo.set(key, read().catch((e) => { memo.delete(key); throw e; }));
  }
  return memo.get(key);
}

/** The commit a ref names in `repo`, or null (no such ref, not a repository). @param {string} repo @param {string} ref */
async function commitOf(repo, ref) {
  if (!ref || String(ref).startsWith('-')) return null;
  try { return (await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim() || null; } catch { return null; }
}

const treeOf = (repo, commit) => remembered(`tree|${repo}|${commit}`, async () => new Set(String(await git(repo, ['ls-tree', '-r', '--name-only', commit])).split('\n').filter(Boolean)));
const historyOf = (repo, commit) => remembered(`log|${repo}|${commit}`, async () => parseLog(await git(repo, [...HISTORY_ARGS, commit])));

const dirOf = (p) => { const d = path.posix.dirname(p); return d === '.' ? '' : `${d}/`; };
const isGlob = (p) => /[*?]/.test(p);



/**
 * Where each of `starts` went, through the commits (oldest first): Map today's path → its first path, for the paths
 * in `tree`. `guessFor` (a single file): a deletion in a commit that adds a file beside it or with its name pairs
 * them as a guess (a rewrite git could not pair) → Map guessed path → first path.
 */
function follow(starts, commits, tree, guessFor = false) {
  const now = new Map(); // a path at this point of history → the start it came from
  const guess = new Map();
  for (const { changes } of commits) {
    const added = changes.filter((c) => c.status === 'A' || c.status === 'C').map((c) => c.paths.at(-1));
    for (const { status, paths } of changes) {
      const [from, to = from] = paths;
      if (status === 'R' && now.has(from)) { now.set(to, now.get(from)); now.delete(from); continue; }
      if (status === 'R' && guess.has(from)) { guess.set(to, guess.get(from)); guess.delete(from); continue; }
      if ((status === 'A' || status === 'C' || status === 'R') && starts.has(to)) { now.set(to, to); continue; }
      if (status !== 'D') continue;
      const origin = now.get(from);
      now.delete(from);
      guess.delete(from);
      if (!guessFor || !origin) continue;
      for (const a of added.filter((f) => dirOf(f) === dirOf(from) || path.posix.basename(f) === path.posix.basename(from))) guess.set(a, origin);
    }
  }
  const kept = (m) => new Map([...m].filter(([p]) => tree.has(p)));
  return { moved: kept(now), guessed: kept(guess) };
}

// the folder a file under `dir` lives in now: its new folder when the path under it stayed the same
function newFolder(dir, origin, today) {
  const rel = origin.slice(dir.length);
  return today.endsWith(`/${rel}`) ? today.slice(0, today.length - rel.length) : dirOf(today);
}

// the outermost folders only: a folder moved with its subfolders is one folder
const outermost = (dirs) => [...new Set(dirs)].filter((d, _, all) => d && !all.some((o) => o !== d && d.startsWith(o)));

/** What became of a path missing from the base: { kind, to } (kind null: none certain, `to` the candidates). */
async function traced(entry, { repo, commit, tree }) {
  if (isGlob(entry)) return { kind: 'gone', to: [] };
  const commits = await historyOf(repo, commit);
  if (entry.endsWith('/')) {
    const starts = new Set(commits.flatMap((c) => c.changes.flatMap((x) => x.paths)).filter((p) => p.startsWith(entry)));
    const { moved } = follow(starts, commits, tree);
    const dirs = outermost([...moved].map(([today, origin]) => newFolder(entry, origin, today)));
    if (!dirs.length) return { kind: 'gone', to: [] };
    return { kind: dirs.length > 1 ? 'split' : 'moved', to: dirs.sort() };
  }
  const { moved, guessed } = follow(new Set([entry]), commits, tree, true);
  if (moved.size === 1) return { kind: 'moved', to: [...moved.keys()] };
  if (moved.size) return { kind: 'split', to: [...moved.keys()].sort() };
  if (guessed.size) return { kind: 'split', to: [...guessed.keys()].sort() };
  return { kind: 'gone', to: [] };
}

// the model's answer for a split path: the paths it names (a list of strings), else null
async function answered(ask, entry, candidates) {
  if (typeof ask !== 'function') return null;
  const answer = await ask({ path: entry, candidates });
  const list = Array.isArray(answer) ? answer.map((p) => String(p).trim()).filter(Boolean) : [];
  return list.length ? list : null;
}

/**
 * The item's expected files against the committed tree of `base` (a branch, ref or commit of `repo`).
 * @param {any} item a roadmap item (its issues' bodies, or its own `body`)
 * @param {{ repo: string, base: string, ask?: (q: { path: string, candidates: string[] }) => Promise<string[] | null> }} options
 * @returns {Promise<{ files: string[], changes: Array<{ kind: 'moved'|'split'|'gone', from: string, to: string[], chosen?: string[] }>, review: string[], question?: { text: string } }>}
 */
async function checkItemFiles(item, { repo, base, ask }) {
  const commit = await commitOf(repo, base);
  if (!commit) throw new Error(`The base ${base} is not a commit of ${repo}.`);
  const tree = await treeOf(repo, commit);
  const text = itemIssues(item).map((i) => i?.body || '').join('\n');
  const section = listedEntries(text);
  // #698: no `## Expected files`: the paths the text names elsewhere, only the ones on the base or marked new (a path
  // the text only mentions is never one to review)
  const entries = section.length ? section : textEntries(text).filter((e) => e.isNew || present(e.path, tree));
  if (!entries.length) return { files: [], changes: [], review: [], question: { text: FILES_QUESTION } };
  /** @type {string[]} */
  const files = [];
  /** @type {Array<{ kind: 'moved'|'split'|'gone', from: string, to: string[], chosen?: string[] }>} */
  const changes = [];
  /** @type {string[]} */
  const review = [];
  const add = (list) => { for (const f of list) if (!files.includes(f)) files.push(f); };
  for (const { path: entry, isNew } of entries) {
    if (isNew || present(entry, tree)) { add([entry]); continue; }
    const { kind, to } = await traced(entry, { repo, commit, tree });
    const change = { kind: /** @type {'moved'|'split'|'gone'} */ (kind), from: entry, to };
    changes.push(change);
    if (kind === 'moved') { add(to); continue; }
    const chosen = kind === 'split' ? await answered(ask, entry, to) : null;
    // the answer stays in the map (`chosen`): the service asks no more for the same path and candidates
    if (chosen) { add(chosen); Object.assign(change, { chosen }); } else review.push(entry);
  }
  return { files, changes, review };
}

/**
 * The file map an edited item keeps (roadmap.js cleanItem): the stored one, never what the screen sends.
 * @param {any} old the item before the save
 * @returns {{ fileMap?: any }}
 */
const fileMapField = (old) => (old?.fileMap ? { fileMap: old.fileMap } : {});

module.exports = {
  checkItemFiles,
  commitOf,
  fileMapField,
  FILES_QUESTION,
  present,
  treeOf,
};
