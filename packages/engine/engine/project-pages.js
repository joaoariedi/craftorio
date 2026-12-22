// @ts-check
// The pages of a project read from its files (#576): which files are screens, which pages load a script or a
// stylesheet, and the screens a change shows. The rule by name and by text is packages/shared/ui-files.js (pure);
// this module reads the disk for it. Used by the project's run defaults (its UI folders), the light path, the
// `ui_files` filters and the screenshots step. Reads only, and tolerant: what cannot be read is unknown.
// - readSmall(file): a file's text; null when it is no regular file, '' when larger than MAX_READ_BYTES;
// - findUiFolders(folder): the folders holding the project's UI files, e.g. ['web/'], ['apps/desktop/']; './' for
//   pages at the root; a page made on the server gives its views folder (`app/views/`, `src/main/webapp/`);
// - changedUiFiles(dir, files, folders): the UI files of a change: uiFiles with the markup read in `dir`, and the
//   scripts and stylesheets that a known page loads, wherever they are. Without `dir`, uiFiles by name;
// - changedPages(dir, files, folders) → { pages, every }: the pages a change shows: itself, or those that load the
//   file; `every` true when some file's pages cannot be told, so `pages` is every known one; [] for no UI change;
// - visualImpact(dir, base, files, folders, { remote }) → [{ file, verdict, reason, ui }] (#1100): what each changed file
//   does to a screen, read from its diff against the base (resolved as the run's worktree started from it, `remote` its
//   worktree.remote; base-ref.js knownBaseRef): visual, non-visual or uncertain (counted as visual), with a reason;
//   only the UI review decision reads it, changedUiFiles keeps meaning "a runtime dependency of the UI";
// - pageRoute(page, cwd): the address of a page served as a file (`/pages/menu.html`), null when its file does not
//   say it (a view that a controller renders).
// What a page loads is every script and stylesheet path written in it, followed through the relative imports of
// those files. A path from the site's root, or written in a template, matches by its end: where the site serves
// its files from is not known.

'use strict';

const fs = require('fs');
const path = require('path');
const {
  classifyScript,
  NON_UI_DIRS,
  normFolder,
  outputsMarkup,
  SCRIPT_FILE,
  scriptOutline,
  SERVER_PAGE,
  STYLE_FILE,
  UI_FILE,
  uiFiles,
  uiFolders,
  usesReach,
} = require('@craftorio/shared/ui-files');
const { knownBaseRef } = require('./base-ref');
const { gitSync } = require('./engine-git');
const { listFiles } = require('./test-ids');

// a larger file is not read (a bundle, not hand-written)
const MAX_READ_BYTES = 512 * 1024;
const MAX_DEPTH = 4;
// the pages made on the server sit deeper (src/main/webapp/WEB-INF/views/users.jsp)
const MAX_SERVER_DEPTH = 8;
// folders that hold several apps: the UI folder is one level deeper (apps/web/)
const CONTAINERS = new Set(['apps', 'packages', 'services']);
// folders that hold a server's pages: the UI folder stops there, so its controllers and models stay out
const VIEW_DIRS = new Set(['components', 'pages', 'public', 'templates', 'views', 'webapp', 'www', 'wwwroot']);
// the folders a site is served from
const WEB_ROOTS = ['public', 'src/main/webapp', 'static', 'www', 'wwwroot'];
// the files that are a whole page, not a component
const PAGE_EXTS = ['.astro', '.cshtml', '.ejs', '.erb', '.handlebars', '.hbs', '.html', '.jsp', '.php', '.razor', '.twig'];
// folders whose files a controller renders or a page includes: no address of their own
const RENDERED_DIRS = /(?:^|\/)(?:includes?|layouts?|partials|templates|views|web-inf)\//i;
// (from the start of a run of path characters only: a minified line is read once)
const ASSET_PATH = /(?<![\w@~./-])[\w@~./-]+\.(?:css|js|less|mjs|sass|scss|ts)(?![\w-])/gi;
const TEMPLATE_TAG = /\{[{%]/;

/** @param {string} file @returns {string | null} */
function readSmall(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return null;
    return stat.size > MAX_READ_BYTES ? '' : fs.readFileSync(file, 'utf8');
  } catch { return null; }
}

// whether a page made on the server outputs markup, null when the file is not there
/** @param {string} dir @returns {(file: string) => boolean | null} */
const markupIn = (dir) => (file) => {
  const text = readSmall(path.join(dir, file));
  return text == null ? null : outputsMarkup(file, text);
};

// the UI folder of a page in the folder `rel` ('' for the root)
/** @param {string} rel @param {boolean} server */
function uiFolderOf(rel, server) {
  if (!rel) return './';
  const parts = rel.split('/');
  const view = server ? parts.findIndex((p) => VIEW_DIRS.has(p.toLowerCase())) : -1;
  const depth = view >= 0 ? view + 1 : CONTAINERS.has(parts[0]) && parts[1] ? 2 : 1;
  return `${parts.slice(0, depth).join('/')}/`;
}

/** @param {string} folder @returns {string[]} */
function findUiFolders(folder) {
  const found = new Set();
  const markup = markupIn(folder);
  const walk = (/** @type {string} */ rel, /** @type {number} */ depth) => {
    let entries;
    try { entries = fs.readdirSync(path.join(folder, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!NON_UI_DIRS.has(e.name) && !e.name.startsWith('.') && depth < MAX_SERVER_DEPTH) walk(child, depth + 1);
        continue;
      }
      const server = SERVER_PAGE.test(e.name);
      if (!UI_FILE.test(e.name) || (!server && depth > MAX_DEPTH)) continue;
      const ui = uiFolderOf(rel, server);
      if (!found.has(ui) && (!server || markup(child))) found.add(ui);
    }
  };
  walk('', 0);
  return [...found].sort();
}

// the known pages: the whole pages under the UI folders (none: the repository), its builds, tests and docs aside
/** @param {string} dir @param {any} folders @returns {string[]} */
function knownPages(dir, folders) {
  const dirs = uiFolders(folders);
  const files = (dirs.length ? dirs : ['']).flatMap((d) => listFiles(dir, d, PAGE_EXTS, undefined, d ? undefined : NON_UI_DIRS));
  return uiFiles([...new Set(files)].sort(), folders, markupIn(dir));
}

/** @param {string} from a file @param {string} ref a path written in it */
const resolved = (from, ref) => path.posix.join(path.posix.dirname(from), ref);

// the script and stylesheet paths written in a file of `dir`, each file read once (the pages share their scripts)
/** @param {string} dir @returns {(file: string) => string[]} */
function assetReader(dir) {
  /** @type {Map<string, string[]>} */
  const read = new Map();
  return (file) => {
    const known = read.get(file);
    if (known) return known;
    const refs = (readSmall(path.join(dir, file)) || '').match(ASSET_PATH) || [];
    read.set(file, refs);
    return refs;
  };
}

// the scripts and stylesheets a page loads → whether a file is one of them
/** @param {string} dir @param {string} page @param {(file: string) => string[]} assets @returns {(file: string) => boolean} */
function loadedBy(dir, page, assets) {
  const text = readSmall(path.join(dir, page)) || '';
  const template = SERVER_PAGE.test(page) || TEMPLATE_TAG.test(text);
  const loaded = new Set();
  const ends = new Set();
  for (const ref of assets(page)) {
    if (ref.startsWith('//')) continue; // another site's
    const fromRoot = /^~?\//.test(ref);
    if (!fromRoot) loaded.add(resolved(page, ref));
    if (fromRoot || (template && !ref.startsWith('.'))) {
      const end = ref.replace(/^~?\//, '');
      ends.add(end);
      for (const root of ['', ...WEB_ROOTS]) loaded.add(path.posix.join(root, end));
    }
  }
  // a Set visits what is added while it is read: the imports of the imports too
  for (const file of loaded) {
    for (const ref of assets(file)) if (ref.startsWith('.')) loaded.add(resolved(file, ref));
  }
  return (file) => loaded.has(file) || [...ends].some((end) => file.endsWith(`/${end}`));
}

const isAsset = (/** @type {string} */ f) => SCRIPT_FILE.test(f) || STYLE_FILE.test(f);

// whether a file of `dir` is a UI file: uiFiles with the markup read there, or a script or stylesheet a known page
// loads (the pages read once, on the first asset asked about)
/** @param {string} dir @param {any} folders @returns {(file: string) => boolean} */
function uiTester(dir, folders) {
  const markup = markupIn(dir);
  /** @type {((file: string) => boolean)[] | null} */
  let loads = null;
  return (file) => {
    if (uiFiles([file], folders, markup).length) return true;
    if (!isAsset(normFolder(file))) return false;
    if (!loads) {
      const read = assetReader(dir);
      loads = knownPages(dir, folders).map((p) => loadedBy(dir, p, read));
    }
    return loads.some((has) => has(normFolder(file)));
  };
}

/** @param {string | null | undefined} dir @param {any} files @param {any} folders @returns {string[]} */
function changedUiFiles(dir, files, folders) {
  if (!dir) return uiFiles(files, folders);
  const ui = uiTester(dir, folders);
  return [files ?? []].flat().filter((f) => ui(f));
}

// #1100: a runtime dependency of the UI is not visual impact. Each changed file → { file, verdict, reason, ui } (ui: a
// UI file for changedUiFiles): `visual` a page, component, template or stylesheet, or a script line that renders;
// `non-visual` outside the UI, or a script whose changed declarations reach no code that renders, followed through
// the file and, by `git grep`, through the UI files that use its exports (MAX_HOPS files deep); `uncertain` (counted
// as visual) what cannot be read: no checkout or base, a diff that fails, a deleted, binary, minified or too large
// file, a dynamic import, uses too many to follow, an error. No model, no network; never throws.
const MAX_HOPS = 3;
const MAX_NAMES = 200;
// files no screen shows, whatever folder they are in
const NOT_SHOWN = (/** @type {string} */ f) => /\.(spec|test)\.[cm]?[jt]sx?$/i.test(f) || f.split('/').slice(0, -1).some((d) => NON_UI_DIRS.has(d));

/** @param {string} dir @param {string[]} args */
const gitText = (dir, args) => gitSync(dir, ['-c', 'core.quotePath=false', ...args], { timeout: 10000 });

// the commit the change is read from: the merge-base of the base's ref (base-ref.js knownBaseRef, the rule of
// affected-tests.js changedFiles, with the worktree's remote) and HEAD; null when the ref does not resolve or has no
// merge-base with HEAD (uncertain)
/** @param {string} dir @param {string} base @param {boolean} remote */
function changeBase(dir, base, remote) {
  const known = (/** @type {string} */ ref) => { try { return !!gitText(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim(); } catch { return false; } };
  const ref = knownBaseRef(base, known, { remote });
  if (!ref) return null;
  try { return gitText(dir, ['merge-base', ref, 'HEAD']).trim() || null; } catch { return null; }
}

/**
 * @param {string | null | undefined} dir @param {string | null | undefined} base @param {any} files @param {any} folders
 * @param {{ remote?: boolean }} [opts] remote: the run's worktree.remote (false: a local run, its local base first)
 * @returns {{ file: string, verdict: 'visual' | 'non-visual' | 'uncertain', reason: string, ui: boolean }[]}
 */
function visualImpact(dir, base, files, folders, { remote = true } = {}) {
  /** @type {string[]} */
  const list = [files ?? []].flat().map(String);
  const there = !!dir && fs.existsSync(String(dir));
  const ui = there ? uiTester(String(dir), folders) : (/** @type {string} */ f) => uiFiles([f], folders).length > 0;
  /** @type {string | null | undefined} */
  let from;
  const outlines = new Map();
  const outline = (/** @type {string} */ f) => {
    if (!outlines.has(f)) outlines.set(f, scriptOutline(readSmall(path.join(String(dir), f)) || '', f));
    return outlines.get(f);
  };
  return list.map((file) => {
    const f = normFolder(file);
    let isUi = false;
    try {
      isUi = ui(file);
      const verdict = (/** @type {'visual' | 'non-visual' | 'uncertain'} */ v, /** @type {string} */ reason) => ({ file, verdict: v, reason, ui: isUi });
      if (!isUi) return verdict('non-visual', 'not a UI file: outside the UI folders and loaded by no page');
      if (STYLE_FILE.test(f)) return verdict('visual', 'a stylesheet');
      if (UI_FILE.test(f)) return verdict('visual', 'a page, a component or a template');
      if (!SCRIPT_FILE.test(f)) return verdict('uncertain', 'not a script: what it does to a screen cannot be read');
      if (!there) return verdict('uncertain', 'no checkout to read its change in');
      const root = String(dir);
      if (from === undefined) from = base ? changeBase(root, String(base), remote !== false) : null;
      if (!from) return verdict('uncertain', 'the base of the change cannot be read');
      const after = readSmall(path.join(root, f));
      if (after == null) return verdict('uncertain', 'the file is deleted or cannot be read');
      if (!after && fs.statSync(path.join(root, f)).size) return verdict('uncertain', 'the file is too large to read');
      const tracked = gitText(root, ['ls-files', '--', f]).trim();
      const diff = tracked ? gitText(root, ['diff', '--no-color', '--no-ext-diff', '--no-renames', '-U3', from, '--', f])
        : `@@ -0,0 +1 @@\n${after.split(/\r?\n/).map((l) => `+${l}`).join('\n')}`;
      if (!diff.trim()) return verdict('non-visual', 'no change against the base');
      let before = '';
      try { before = gitText(root, ['show', `${from}:${f}`]); } catch { /* added */ }
      const own = classifyScript({ file: f, diff, before, after });
      if (own.verdict) return verdict(own.verdict, own.reason);
      if (!own.touched.length) return verdict('non-visual', own.reason);
      const reach = followUses(root, f, own.touched, ui, outline);
      if (reach.verdict) return verdict(reach.verdict, reach.reason);
      const names = own.touched.slice(0, 4).map((n) => `\`${n}\``).join(', ') + (own.touched.length > 4 ? ` and ${own.touched.length - 4} more` : '');
      return verdict('non-visual', `only logic changes (${names}): no code that renders uses it`);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return { file, verdict: 'uncertain', reason: `its change cannot be read (${why.split('\n')[0]})`, ui: isUi };
    }
  });
}

// #1100: the uses of a script's changed declarations, in the file then in the UI files that use its exports
/**
 * @param {string} root @param {string} file @param {string[]} touched @param {(f: string) => boolean} ui
 * @param {(f: string) => ReturnType<typeof scriptOutline>} outline
 * @returns {{ verdict: 'visual' | 'uncertain' | null, reason: string }}
 */
function followUses(root, file, touched, ui, outline) {
  const done = new Set([file]);
  const searched = new Set();
  /** @type {{ file: string, names: string[] }[]} */
  let wave = [{ file, names: touched }];
  // the exported names that write an argument in place: a dropped call to one in another file still counts
  /** @type {Set<string>} */
  const writers = new Set();
  for (let hop = 0; wave.length; hop++) {
    /** @type {Set<string>} */
    const exported = new Set();
    for (const at of wave) {
      const o = outline(at.file);
      const reach = usesReach(o, at.names, at.file, [...writers]);
      if (reach.verdict) return reach;
      reach.names.filter((n) => o.exported.has(n) && !searched.has(n)).forEach((n) => exported.add(n));
      reach.writers.filter((n) => o.exported.has(n)).forEach((n) => writers.add(n));
    }
    if (!exported.size) break;
    if (hop >= MAX_HOPS || searched.size + exported.size > MAX_NAMES) return { verdict: 'uncertain', reason: `the uses of \`${[...exported][0]}\` go too far to follow` };
    exported.forEach((n) => searched.add(n));
    // the files that name any of them, in one search; git grep exits 1 when none does
    let hits = '';
    try { hits = gitText(root, ['grep', '-l', '-w', '-F', '--untracked', ...[...exported].flatMap((n) => ['-e', n])]); } catch { /* none */ }
    wave = hits.split(/\r?\n/).map((l) => normFolder(l.trim())).filter((hit) => hit && !done.has(hit) && !NOT_SHOWN(hit) && (SCRIPT_FILE.test(hit) || UI_FILE.test(hit)) && ui(hit))
      .map((hit) => { done.add(hit); return { file: hit, names: [...exported] }; });
  }
  return { verdict: null, reason: '' };
}

/** @param {string} dir @param {any} files @param {any} folders @returns {{ pages: string[], every: boolean }} */
function changedPages(dir, files, folders) {
  const changed = changedUiFiles(dir, files, folders).map(normFolder);
  if (!changed.length) return { pages: [], every: false };
  const read = assetReader(dir);
  const known = knownPages(dir, folders).map((page) => ({ page, has: loadedBy(dir, page, read) }));
  const shown = changed.map((f) => known.filter((k) => k.page === f || k.has(f)).map((k) => k.page));
  const every = shown.some((pages) => !pages.length);
  return { pages: known.map((k) => k.page).filter((p) => every || shown.some((pages) => pages.includes(p))), every };
}

/** @param {string} page @param {string} [cwd] the folder the preview runs in @returns {string | null} */
function pageRoute(page, cwd) {
  if (!/\.(html|jsp|php)$/i.test(page) || RENDERED_DIRS.test(page)) return null;
  const strip = (/** @type {string} */ p, /** @type {string} */ root) => (root && p.startsWith(`${root}/`) ? p.slice(root.length + 1) : p);
  const served = strip(page, normFolder(cwd));
  return `/${strip(served, WEB_ROOTS.find((r) => served.startsWith(`${r}/`)) || '')}`;
}

module.exports = {
  changedPages,
  changedUiFiles,
  findUiFolders,
  pageRoute,
  readSmall,
  visualImpact,
};
