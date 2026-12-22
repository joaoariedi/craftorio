// @ts-check
// What an issue calls its design or its contract is a precondition, not a detail (#609). Without a model:
// - refreshClone(dir, branch): the clone of the project's documents repository brought up to date before the agents
//   read it, its default branch (input docs_branch) by the rule of the project's own (engine/branch-update.js
//   updateBranch: fetched, fast-forwarded only when clean, checked out and behind; one update per folder at a time, so
//   two runs starting together share it). Never touches the person's work: otherwise it says why and from when its
//   files are. → { status: 'updated' | 'current' | 'stale' | 'none', reason?, as_of?, from?, to? }; 'none' without a
//   remote or that branch; never throws.
// - namedPaths(text): the files and folders a run's task (its issues' bodies) names as its design or contract: a
//   backticked path on a line that says "design", "contract" or "documents repository"; `where` is 'docs' when the
//   line places it in the documents repository (by those words, or by its name, `docsName`: "of acme/docs"), else
//   'repo'; `within` is the folder named before it on the same line ("`designs/cart/`: `mockup.html`"). A path with a
//   folder is named without its line or anchor (`:12`, `:12-20`, `:12:5`, `#L12`, `#section`, #945), once however many
//   lines cite it. Not looked for:
//   - a mention marked as new (`(new)` after it, #804 in bold or as `(to create)` too, "new file", "create" or "add"
//     right before it, or the target of "move … to", "rename … to", "split … into"), and the `## Expected files`
//     sections (the files the change touches, expected-files.js);
//   - #945 anywhere in the text, what the issues create (createdBy): a path marked `(new)` under `## Expected files` or
//     in a checklist task, or one a checklist task says to create, add, save or write (taskCreates; never one it only
//     reads or changes: "add a case to …", "create the card from …"); with it its bare file name, what is inside a
//     created folder, and a folder where every path the issues list is created;
//   - a placeholder (`<name>`, `*`), a URL, a bare name with a line (`cart.js:12`, it reads like a URL's scheme), and
//     #945 a bare name without a known file extension (`attachments.item`, a run's input);
//   - #945 a folder of one segment with no folder before it on its line (`images/`): it does not say where it lives.
// - missingNamed({ text, docsRepo, repo, docsFolder }): those of namedPaths not on disk, with the folder each was looked
//   for in ({ path, where, kind, looked_in }); a name is also there when it is inside its `within` folder. A path in the documents repository is not looked for when the project has none
//   (docsRepo empty), nor a repository path without its folder. #704 each path is looked for where it lives
//   (placeOf): one the issue places in the documents repository that is code (in the code checkout, or starting
//   with a folder only the code has, `packages/…`) is looked for in the code checkout (`where: 'repo'`); `kind`
//   'document' (the documents repository, or under the documents folder: docs_folder, docs/work) or 'code'. #945 not
//   looked for either: the documents folder itself (a location; what is inside it is), and a code path whose first
//   folder neither repository has (`attachments/item/`, a folder of the run: it belongs to another place); one whose
//   first folder only the documents repository has is looked for there, as a document.
// - contractMissingOf(ctx): the run summary's `contract_missing` (workflow.js finish), {} when the run went on
//   with everything the issue names.
// - describeMissing(missing): what is missing, in English, for the run's log and its end.
// The run's gate on them: packages/engine/engine/run/issue-preconditions.js; the mockups an issue links or only names:
// issue-mockups.js (#938).

'use strict';

const fs = require('fs');
const path = require('path');
const { withoutLine } = require('@craftorio/shared/city-impact');
const { HEADING } = require('@craftorio/shared/issue-links');
const { tryGit } = require('./git-exec');
const { updateBranch } = require('./branch-update');
const { expectedEntries, plainMarks, touches } = require('./expected-files');
const { DOCS_FOLDER: DOCS_WORK } = require('./work-item');

// when the clone's files were last brought from its remote: its last fetch, else its HEAD commit
async function asOf(dir) {
  const fetchHead = await tryGit(['rev-parse', '--git-path', 'FETCH_HEAD'], dir);
  if (fetchHead) {
    try { return fs.statSync(path.resolve(dir, fetchHead)).mtime.toISOString(); } catch { /* never fetched */ }
  }
  return (await tryGit(['log', '-1', '--format=%cI', 'HEAD'], dir)) || null;
}

// why updateBranch left the clone where it was, in the run's log
const plain = (/** @type {unknown} */ s) => String(s || '').split('\n')[0].replace(/[()]/g, '');
const STALE = {
  'fetch-failed': (u) => `fetch failed: ${plain(u.reason)}`,
  diverged: (u, branch) => `its ${branch} has diverged from origin/${branch}`,
  dirty: () => 'it has local changes',
  'other-branch': (u, branch) => `it is not on its ${branch}`,
  'not-moved': (u, branch) => `its ${branch} could not be fast-forwarded`,
};
const NONE = { 'not-git': 'not a git repository', 'no-remote': 'it has no remote', 'no-branch': 'it has no such branch' };

/**
 * @param {string} dir
 * @param {string} [branch] the documents repository's default branch (input docs_branch); else the one checked out
 * @returns {Promise<{ status: 'updated' | 'current' | 'stale' | 'none', reason?: string, as_of?: string | null, from?: string, to?: string }>}
 */
async function refreshClone(dir, branch = '') {
  if (!dir || !fs.existsSync(dir)) return { status: 'none', reason: 'the folder does not exist' };
  const name = String(branch || '').trim() || (await tryGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], dir));
  if (!name) return { status: 'none', reason: 'it is on no branch' };
  let u;
  try {
    u = await updateBranch(dir, name);
  } catch (e) {
    u = { state: 'fetch-failed', reason: e?.message };
  }
  if (u.state === 'moved') return { status: 'updated', from: u.from || '', to: u.to || '' };
  if (u.state === 'equal' || u.state === 'ahead') return { status: 'current' };
  if (NONE[u.state]) return { status: 'none', reason: NONE[u.state] };
  return { status: 'stale', reason: (STALE[u.state] || STALE['not-moved'])(u, name), as_of: await asOf(dir) };
}

const EXPECTED = /^expected files\b/i;
const CONTRACT_LINE = /\b(design|designs|contract|contracts|mockup|mockups)\b|\bdoc(ument)?s repo(sitory)?\b/i;
const DOCS_LINE = /\bdoc(ument)?s repo(sitory)?\b/i;
// a path marked as new: `(new)` after it, or "new file", "create" or "add" right before it, or the "to" / "into"
// of a "move … to", "rename … to" or "split … into" (where the change puts something, not where it is)
const NEW_BEFORE = /(\bnew (file|folder|directory)|\b(create|creates|add|adds)( the)?( new)?( file| folder| directory)?|\b(move|moves|rename|renames|split|splits)\b.*\b(to|into))\s*$/i;
const CODE = /`([^`\n]+)`(\s*\(new\))?/gi;

// #945 the endings of a bare name that is a file (documents, designs, contracts and data, code); any other is an
// identifier, `attachments.item`. Left out: the ones that read like a field (`.env`, `.key`, `.map`, `.doc`)
const FILE_NAME = new RegExp(`[^.]\\.(${[
  'adoc|docx|htm|html|markdown|md|mdx|odt|pdf|pptx|rst|rtf|txt',
  'avif|drawio|excalidraw|fig|gif|ico|jpeg|jpg|png|psd|sketch|svg|webp|xd',
  'avsc|csv|feature|gql|graphql|ini|json|json5|jsonc|jsonl|ndjson|prisma|proto|raml|sql|thrift|toml|tsv|wsdl|xlsx|xml|xsd|yaml|yml',
  'astro|bat|c|cc|cjs|cmd|cpp|cs|cshtml|css|cts|dart|ejs|erb|go|gradle|h|hbs|hpp|ipynb|java|js|jsp|jsx|kt|kts|less|lua|mjs|mts',
  'php|ps1|py|pyi|razor|rb|rs|sass|scala|scss|sh|svelte|swift|tf|ts|tsx|twig|vb|vue',
].join('|')})$`, 'i');
// #945 where in a file a mention points: `#section` or `#L12`, then `:12`, `:12-20` or `:12:5`
const withoutPlace = (/** @type {string} */ p) => withoutLine(p.replace(/#[^/]*$/, ''));

// a backticked token that is a path: a folder (`a/b/`), a/b, both without the line or anchor they point at, or a bare
// name with a file's extension; no placeholder, glob, URL, command or space
function asPath(token) {
  const p = String(token).trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!p || /[\s<>*{}$|]/.test(p) || /^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith('-') || p.startsWith('/')) return null;
  if (p.split('/').includes('..')) return null;
  if (p.includes('/')) return withoutPlace(p);
  return FILE_NAME.test(p) ? p : null;
}

// #945 a checklist task, and how one says it creates a path: the path is what it creates or adds ("create the contract
// `api/cart.json`"), or where it creates, saves or writes something (PLACES: "save the mockup in `designs/cart/`").
// "Add … to" and "create … in" may name a file that is there, so neither counts unless the thing itself is a path.
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[[ x]\]\s+(.*)$/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const PLACES = { create: ['at'], add: ['at'], save: ['as', 'at', 'in', 'into', 'to', 'under'], write: ['at', 'in', 'into', 'to', 'under'] };
const PLACES_OF_A_PATH = { ...PLACES, create: ['at', 'in', 'under'], add: ['at', 'in', 'under'] };
const ARTICLES = new Set(['a', 'an', 'the']);
const FILLER = new Set([...ARTICLES, 'new', 'file', 'files', 'folder', 'folders', 'directory']);
const JOINS = new Set([...FILLER, '§', ',', '&', '+', 'and', 'or']);
// what comes right before a verb that orders something, past the start of the task or a sign ("Contract: create"); after
// any other word it is a name ("a save button", "the write error") or what something else does
const ORDERS = new Set(['also', 'and', 'must', 'should', 'then', 'to']);
const NOT = new Set(['cannot', 'don\'t', 'don’t', 'never', 'not', 'without']);
// a word that ends what the verb creates: past it, the path is one the task reads or changes
const ENDS = new Set([
  'about', 'according', 'after', 'against', 'and', 'are', 'as', 'asks', 'at', 'because', 'before', 'but', 'by', 'cf', 'check',
  'describes', 'find', 'follow', 'follows', 'for', 'from', 'has', 'if', 'in', 'inside', 'into', 'is', 'like', 'match', 'matches',
  'of', 'on', 'or', 'per', 'read', 'reads', 'reflects', 'see', 'show', 'shows', 'since', 'so', 'than', 'that', 'then', 'to',
  'under', 'use', 'uses', 'via', 'when', 'where', 'which', 'while', 'with', 'within',
]);

/**
 * Whether the words after the verb only name one thing, so nothing in them points at a path the task reads: no sign
 * (`-`, `,`, `:`), no word of ENDS, no second article ("the screen the contract …") and no "-ing" that describes the
 * thing ("tests covering"; "the landing page" is a name). `copies`: "of" goes on naming it ("a copy of the mockup").
 * @param {string[]} words @param {boolean} copies
 */
function namesOneThing(words, copies) {
  return words.every((w, i) => {
    const before = words[i - 1] || '';
    if (w === 'of') return copies;
    if (!/^[\p{L}\d][\p{L}\d'’-]*$/u.test(w) || ENDS.has(w)) return false;
    if (ARTICLES.has(w)) return !i || before === 'of';
    return !i || !w.endsWith('ing') || ARTICLES.has(before);
  });
}

// the words before a path without their filler, and the place word they end with ("… in the folder"), '' for none; a
// colon is filler only after the verb or a filler word ("create the file:", never "create the card:", which shows it)
function splitPlace(/** @type {string[]} */ words, /** @type {string[]} */ places) {
  let end = words.length;
  while (end && (FILLER.has(words[end - 1]) || (words[end - 1] === ':' && (end === 1 || FILLER.has(words[end - 2]))))) end--;
  return end && places.includes(words[end - 1]) ? { place: words[end - 1], rest: words.slice(0, end - 1) } : { place: '', rest: words.slice(0, end) };
}

/**
 * #945 whether a checklist task says it creates the path that comes right after `before`, the task's text up to it.
 * @param {string} before
 */
function taskCreates(before) {
  const text = before.replace(/`([^`\n]+)`/g, (_, token) => (asPath(token) ? ' § ' : ' it ')).replace(/\([^()]*\)/g, ' ').replace(/[*_]/g, ' ');
  const words = text.toLowerCase().match(/[\p{L}\d'’-]+|\S/gu) || [];
  const at = words.reduce((last, w, i) => (Object.hasOwn(PLACES, w) && (!i || ORDERS.has(words[i - 1]) || /^[^\p{L}\d§]/u.test(words[i - 1])) ? i : last), -1);
  if (at < 0 || words.slice(Math.max(0, at - 2), at).some((w) => NOT.has(w))) return false;
  const verb = words[at];
  const said = words.slice(at + 1);
  const first = said.indexOf('§');
  const { place, rest } = splitPlace(first < 0 ? said : said.slice(0, first), PLACES[verb]);
  // "create the card described in": the place belongs to the description
  if (place && /ed$|^(drawn|given|shown)$/.test(rest[rest.length - 1] || '')) return false;
  // "save a copy of the mockup in" creates; "write a summary of the contract" reads it
  if (!namesOneThing(rest, !!place && (verb === 'save' || verb === 'write'))) return false;
  if (first < 0) return true;
  // "create `a.js`, `b.js` and", "create `mockup.html` in"; "create `a.js`:" shows what follows
  const more = said.slice(first + 1);
  return !more.includes(':') && splitPlace(more, PLACES_OF_A_PATH[verb]).rest.every((w) => JOINS.has(w));
}

// the checklist tasks of a text, each with the indented lines that continue it
function tasksOf(/** @type {string} */ text) {
  /** @type {string[]} */
  const tasks = [];
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    const task = TASK.exec(line);
    if (task) tasks.push(task[1]);
    else if (open && /^\s+\S/.test(line) && !LIST_ITEM.test(line)) tasks[tasks.length - 1] += ` ${line.trim()}`;
    else { open = false; continue; }
    open = true;
  }
  return tasks;
}

/**
 * #945 what the text's issues create, as a test of a path they name (`within`: the folder named before it on its line).
 * @param {string} text
 * @returns {(p: string, within: string) => boolean}
 */
function createdBy(text) {
  const bare = (/** @type {string} */ p) => p.replace(/\/$/, '');
  const listed = expectedEntries(text).map((e) => ({ path: bare(withoutPlace(e.path)), isNew: e.isNew }));
  for (const task of tasksOf(text)) {
    for (const m of task.matchAll(CODE)) {
      const p = asPath(m[1]);
      if (p && (m[2] || taskCreates(task.slice(0, m.index)))) listed.push({ path: bare(p), isNew: true });
    }
  }
  const created = listed.filter((e) => e.isNew).map((e) => e.path);
  const isCreated = (/** @type {string} */ p) => {
    if (created.some((c) => touches(c, p))) return true;
    const inside = listed.filter((e) => touches(p, e.path));
    return inside.length > 0 && inside.every((e) => e.isNew);
  };
  return (p, within) => isCreated(bare(p)) || (!!within && isCreated(bare(`${within}${p}`)))
    || (!p.includes('/') && created.some((c) => path.posix.basename(c) === p));
}

// whether a line names the documents repository by its name: `craftorio-docs` or `owner/craftorio-docs`, a word of its own
const saysRepo = (line, name) => !!name && new RegExp(`(^|[^\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(line);

/**
 * @param {string} text
 * @param {{ docsName?: string }} [options] the documents repository's name, without its owner
 * @returns {Array<{ path: string, where: 'docs' | 'repo', within?: string }>}
 */
function namedPaths(text, { docsName = '' } = {}) {
  /** @type {Array<{ path: string, where: 'docs' | 'repo', within?: string }>} */
  const out = [];
  const plain = plainMarks(text); // #804 `**(new)**` and `(to create)` read as `(new)`
  const created = createdBy(plain);
  let expected = false;
  for (const line of plain.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) { expected = EXPECTED.test(heading[1]); continue; }
    if (expected || !CONTRACT_LINE.test(line)) continue;
    const where = DOCS_LINE.test(line) || saysRepo(line, docsName) ? 'docs' : 'repo';
    let folder = '';
    for (const m of line.matchAll(CODE)) {
      const marked = !!m[2] || NEW_BEFORE.test(line.slice(0, m.index));
      const p = marked ? null : asPath(m[1]);
      if (!p) continue;
      const oneFolder = p.indexOf('/') === p.length - 1; // `images/`
      const skipped = (oneFolder && !folder) || created(p, folder) || out.some((o) => o.path === p && o.where === where);
      if (!skipped) out.push({ path: p, where, ...(folder ? { within: folder } : {}) });
      if (p.endsWith('/') && !oneFolder) folder = p;
    }
  }
  return out;
}

const there = (root, p) => !!root && fs.existsSync(path.join(root, ...p.replace(/\/$/, '').split('/')));
const found = (root, p, within) => there(root, p) || (!!within && there(root, `${within}${p}`));
// the folder a path starts with (`packages/` of `packages/engine/x.js`), '' for a bare file name
const topFolder = (p) => (p.includes('/') ? p.split('/')[0] : '');
// #704 a document path: under the documents folder (docs_folder, `docs/work` by default)
const docsFolders = (docsFolder = '') => [DOCS_WORK, String(docsFolder || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')].filter(Boolean);
const isDocumentPath = (p, docsFolder = '') => docsFolders(docsFolder).some((f) => p === f || p.startsWith(`${f}/`));
// #945 a path that belongs to another place than `root`: it does not have the folder the path starts with, at its root or
// in the folder named before it (a bare name or `captures/` is in that folder, so that folder's own start counts)
function isElsewhere(p, within, root) {
  const oneName = !p.replace(/\/$/, '').includes('/');
  const top = oneName ? topFolder(within || '') : topFolder(p);
  return !!top && !there(root, top) && (oneName || !within || !there(root, `${within}${top}`));
}

/**
 * #704 where a path the issue places in the documents repository lives: 'code' when it exists in the code checkout,
 * or when it is nowhere and starts with a folder of the code that the documents repository does not have
 * (`packages/…`); else 'document'. A path under the documents folder is always a document.
 * @param {string} p @param {string | undefined} within @param {{ docsRepo: string, repo: string, docsFolder: string }} roots
 * @returns {'code' | 'document'}
 */
function placeOf(p, within, { docsRepo, repo, docsFolder }) {
  const full = within ? `${within}${p}` : p;
  if (isDocumentPath(full, docsFolder) || found(docsRepo, p, within)) return 'document';
  if (found(repo, p, within)) return 'code';
  const top = topFolder(full);
  return top && there(repo, top) && !there(docsRepo, top) ? 'code' : 'document';
}

/**
 * Those of namedPaths not on disk. #704 each looked for where it lives: a code path the issue places in the documents
 * repository is looked for in the code checkout (placeOf); `kind` says which it is, a document or code.
 * @param {{ text: string, docsRepo?: string, repo?: string, docsFolder?: string }} where
 * @returns {Array<{ path: string, where: 'docs' | 'repo', kind: 'code' | 'document', looked_in: string }>}
 */
function missingNamed({ text, docsRepo = '', repo = '', docsFolder = '' }) {
  const out = [];
  const exists = (root) => !!root && fs.existsSync(root);
  const roots = { docsRepo: exists(docsRepo) ? docsRepo : '', repo: exists(repo) ? repo : '', docsFolder };
  for (const { within, ...n } of namedPaths(text, { docsName: docsRepo ? path.basename(docsRepo) : '' })) {
    if (n.where === 'docs' && !roots.docsRepo) continue; // no documents repository: what the issue places there is not looked for
    if (docsFolders(docsFolder).includes(n.path.replace(/\/$/, ''))) continue; // #945 a location, not a design
    let where = n.where === 'docs' && placeOf(n.path, within, roots) === 'code' ? 'repo' : n.where;
    const isDocument = where === 'docs' || isDocumentPath(within ? `${within}${n.path}` : n.path, docsFolder);
    if (!isDocument && roots.repo && isElsewhere(n.path, within, roots.repo)) {
      if (!roots.docsRepo || isElsewhere(n.path, within, roots.docsRepo)) continue;
      where = 'docs'; // #945 only the documents repository has its first folder
    }
    const root = where === 'docs' ? roots.docsRepo : roots.repo;
    if (!root || found(root, n.path, within)) continue;
    /** @type {'code' | 'document'} */
    const kind = isDocument || where === 'docs' ? 'document' : 'code';
    if (out.some((o) => o.path === n.path && o.where === where)) continue; // named on a line of each place
    out.push({ ...n, where, kind, looked_in: root });
  }
  return out;
}

/**
 * The run summary's `contract_missing` (what the run went on without, ctx.contract_missing), else nothing
 * @param {Record<string, any>} ctx
 */
function contractMissingOf(ctx) {
  const missing = ctx?.contract_missing;
  return Array.isArray(missing) && missing.length ? { contract_missing: missing } : {};
}

/** @param {Array<Record<string, any>>} missing a mockup's says why (`message`, issue-mockups.js) */
const describeMissing = (missing) => missing.map((m) => `${m.path} (${m.message || `looked for in ${m.looked_in}`})`).join('; ');

module.exports = {
  contractMissingOf,
  createdBy,
  describeMissing,
  missingNamed,
  namedPaths,
  NEW_BEFORE,
  refreshClone,
};
