// Affected tests (#212): the test files a change can break, without a model. The project's import
// graph is built from `require(...)`, `import ... from`, `import(...)` and `export ... from` of its
// JS/TS files (relative specifiers only: packages are not the project's). A test file is affected
// when it is changed itself or imports, directly or transitively, a file changed since the base (the
// merge-base of the base ref and HEAD, plus uncommitted and untracked files; #444: a branch base resolved
// as the run's worktree started from it, origin/<base> when it exists only on origin). A changed file no
// code imports (a workflow YAML, a renderer script the tests read with fs) reaches the test files
// whose code (not comments) names its path (`'views', 'run', 'run.js'`, `views/run/run.js`, or a
// basename unique in the project).
// A test file is also affected when a path it reads from disk changes (#695, test-reads.js): a file
// it reads, or a file under a folder it lists (`readdirSync(path.join(ROOT, dir, 'views'))` is
// reached by `fronts/plan/views/docs/docs.js`), whether or not other files import the changed one;
// a read that cannot be resolved adds nothing.
// #242 page tests: a page loader (a helper declaring loadApp / loadPage) runs the page's scripts, which
// no require() shows. A script a page (an index.html of the map) lists from the base layers
// (fronts/modules.json, layer < screen_layer), a JSON under its folder (the i18n catalogs), the page
// itself and the map count as imported by every loader, so they reach every page test; a screen module's file is
// read by the page tests that load that module (`loadApp({ modules: ['build/backlog'] })`), or by every
// page test that loads the whole page (pageEdges; the reason says `loads`).
// A test file the change deleted is never selected (there is nothing to run: the runner would fail
// on the missing file), while the tests that still reach a deleted source stay selected.
// A change to a shared root (package.json, a lockfile, the suite's runner scripts/test.js) selects
// the whole suite (`mode: 'all'`), and so does a project without a JS/TS graph (other languages).
// Slow tests (a test/slow/ folder or a `*.slow.test.js` name: whole simulated runs) never join
// `files`; `slow` lists those the change reaches (#736: the suite step's affected rounds run them too).
// A rename counts as a deletion and an addition (#736, `--no-renames`): the tests that read the old
// path are reached. guardFiles (#736): the project's repository-wide guard tests (test/guards.json).
// #175 `scope: 'module'` (step 3 of #172): with the engine's module map (packages/engine/modules.json,
// { modules: { <name>: { layer, paths } } }, paths relative to packages/engine), a run tests the changed
// modules' own tests (packages/engine/test/<module>/) and their direct consumers' tests, the changed test
// files, the tests reading a changed path, and the tests outside packages/engine by the import graph
// (`mode: 'module'`, moduleSelection). The map itself is a shared root; no map, or a changed engine source
// file in no module: today's selection. The whole suite runs at release (release.yaml's unit step) and
// at night (.github/workflows/unit-nightly.yml); #521: a run's selection is its gate.
// #520: the map is generated from the layer rule's (scripts/layers.js moduleMap, `npm run check` keeps it in
// sync); an engine source file in no module that requires a changed module's file adds what the import
// graph reaches from it.
// #178 (step 6 of #172): a changed module whose contract hash (packages/contract/module-contracts.json,
// `npm run contract`: its entry's exported names and types) is the same on the base and on the branch
// selects only test/<n>/contract.test.js of its consumers and of the modules it consumes; a changed hash,
// or a module with no hash, selects its consumers' whole tests as above.
// #247 (step 9 of #172), both scopes: a changed packages/contract/contract.json selects every test of the
// screens (fronts/modules.json) calling a channel whose schema hash changed, is new or is gone
// (changedChannelScreens), and only those; a changed screen file selects its <tests>/contract.test.js
// (screenTestSelection; classifyFailures counts those tests in the change).
// #243 (step 5 of phase 2 of #172), both scopes: a changed i18n catalog (packages/shared/i18n/en.json,
// pt-BR.json) selects by the keys the diff changes, not by the file: the tests of the modules owning their
// namespaces (`namespaces` in fronts/modules.json; base/i18n's common ones the shell/language tests), of the
// front modules whose code names a changed key, and the catalog guards (catalogSelection). A catalog it
// cannot tell by keys stays a seed of the import graph.
// #244 (step 6 of phase 2 of #172), `scope: 'module'`: the front's modules (fronts/modules.json) join #175's
// rule (front-module-selection.js): a changed front module file selects its module's tests (page tests
// included), its direct consumers' contract.test.js (their whole tests when its entry_hash, its public
// globals, changed; one level up only), and the tests importing or reading it; it is no seed of the import
// graph, so a base module (base/models, base/design-kit, shell/frame, base/run-kit) no longer reaches
// every page test. A front file in no module stays a seed (today's selection).
// → { mode: affected | module | all, files, reasons: { <test file>: 'imports src/x.js' }, changed, slow, why,
//     total: the project's test files that are not slow (#521; absent when the files could not be listed) }
// Used by the suite step's `scope: affected` / `module` and by agents' test requests (packages/engine/engine/suite-step.js,
// packages/engine/engine/workflow.js); scripts/affected-tests.js prints it.
// The same graph gives the static code → tests map (#219, `testMap` / `testMapMarkdown`: every source
// file and the tests that reach it; docs/agents/test-map.md and a step's `test_map: true`) and the
// existing tests related to new tests (#220, `relatedTests`: what the acceptance tests' sources reach),
// and whether a suite's failures are in or outside the change (#396, `classifyFailures`).

const fs = require('fs');
const path = require('path');
// the planted fsmonitor and hooks off (engine-git.js); the environment stays the caller's (the test runner's shell)
const { gitSync } = require('./engine-git');
const {
  escapeRegExp,
  withoutComments,
} = require('./source-text');
const {
  functionBodies,
  pageLoadsOf,
  readPattern,
  readsOf,
} = require('./test-reads');
const { globListMatcher } = require('@craftorio/shared/globs');
// #444: the base's refs in the order of worktree.js resolveBaseRef (base-ref.js: no other module, scripts/test.js loads this file)
const { baseRefCandidates, knownBaseRef } = require('./base-ref');
const { cdPrefix } = require('./filtered-command');
const { testFileOf } = require('./output-lines');

const CODE = /\.(c|m)?[jt]sx?$/;
const TEST = /\.(test|spec)\.(c|m)?[jt]sx?$/;
const SLOW = /(^|\/)slow\/|\.slow\.(test|spec)\./;
const SHARED = [
  /(^|\/)package\.json$/,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/,
  /^scripts\/test\.js$/,
  /^\.nvmrc$/,
  /^packages\/engine\/modules\.json$/, // #175: the module map the module scope selects with
];
// #495: the import rule shared with test-paths.js (no other module either); #537: real imports only
const { importSpecifiers } = require('./import-specifiers');
// #175: the engine's module map (#173) and the folder its paths are relative to
const ENGINE = 'packages/engine';
const MODULE_MAP = `${ENGINE}/modules.json`;
// #178: the modules' contract hashes (scripts/contract.js MODULES_FILE) and a module's contract test
const MODULE_HASHES = 'packages/contract/module-contracts.json';
// #242: the front's module map (its screen_layer: the first layer of the screens, below it the base
// layers) and the page loaders' functions (renderer-app-harness.js loadApp, agent-chat-page-harness.js loadPage);
// #244: the front's selection by module, and a module's contract test
const {
  CONTRACT_TEST,
  FRONT_MODULES,
  frontModuleSelection,
  noFrontSelection,
} = require('./front-module-selection');
const PAGE_LOADERS = ['loadApp', 'loadPage'];
// #247: the page's channels with their schema hashes (scripts/contract.js)
const CHANNEL_CONTRACT = 'packages/contract/contract.json';
// #243: the interface catalogs, the module owning the common namespaces and the language screen's module
const CATALOGS = [
  'packages/shared/i18n/en.json',
  'packages/shared/i18n/pt-BR.json',
];
const COMMON_NAMESPACES = 'base/i18n';
const LANGUAGE_MODULE = 'shell/language';
// a catalog key written in code: 'ns.key', or an open prefix `ns.status_${…}` / 'ns.status_' + …
const KEY_LITERAL = /(['"`])([a-z][\w-]*\.[\w.-]*)(\$\{|\1\s*\+)?/g;
const EXTENSIONS = ['', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.json', '/index.js', '/index.ts'];
const MAX_BYTES = 2e6;

const slash = (p) => String(p).split(path.sep).join('/').replace(/\\/g, '/');
const isTest = (f) => TEST.test(f) && !/(^|\/)(node_modules|fixtures)\//.test(f);
const isSlow = (f) => SLOW.test(f);

function git(root, args) {
  // core.quotePath=false: a non-ASCII file name comes back as it is, not quoted and escaped (#282)
  return gitSync(root, ['-c', 'core.quotePath=false', ...args], { env: process.env });
}
const lines = (s) => String(s || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(slash);

// The project's files (tracked and untracked, without the ignored ones).
function projectFiles(root) {
  return lines(git(root, ['ls-files', '--cached', '--others', '--exclude-standard']));
}

// #444: a branch base resolves as the run's worktree started from it (base-ref.js baseRefCandidates, the order of
// #394/#395's resolveBaseRef; `remote`: the run's worktree.remote): a base that exists only on origin is
// origin/<base>, not a name git refuses. Any other revision (HEAD, a commit, HEAD^1) as it is (base-ref.js knownBaseRef).
function resolvedBase(root, base, remote) {
  const known = (ref) => { try { git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); return true; } catch { return false; } };
  return knownBaseRef(base, known, { remote }) || base;
}

// The commit a change is compared with: the merge-base of the resolved base and HEAD (the base itself
// when they are unrelated)
function mergeBase(root, base, remote) {
  base = resolvedBase(root, base, remote);
  try { return git(root, ['merge-base', base, 'HEAD']).trim() || base; } catch { return base; }
}

// #178: the module contract hashes { <module>: <hash> } on the base (its merge-base with HEAD) and on the
// branch (the file on disk, uncommitted included); {} for a side without the file
function contractHashes(root, base, remote) {
  const parse = (text) => { try { return JSON.parse(text)?.modules || {}; } catch { return {}; } };
  let before = {};
  try { before = parse(git(root, ['show', `${mergeBase(root, base, remote)}:${MODULE_HASHES}`])); } catch { /* not on the base */ }
  return { before, after: parse(read(root, MODULE_HASHES)) };
}

// #247: the screen modules (layer screen_layer of a fronts/modules.json content) calling a channel whose
// schema hash (scripts/contract.js channelHash) differs between the contract.json contents `before` and
// `after`, is new in `after`, or is gone from `after` (the screens of `beforeModules`, the base's map, that
// still called it) → [{ screen, tests, methods (in its channels' order) }], by screen name
function changedChannelScreens({ before, after, modules, beforeModules = modules }) {
  const hashes = (c) => new Map((c?.entries || []).filter((e) => e.channel && e.method).map((e) => [e.method, e.hash]));
  const was = hashes(before);
  const now = hashes(after);
  const changed = new Set([...now].filter(([m, h]) => !was.has(m) || was.get(m) !== h).map(([m]) => m));
  const gone = new Set([...was.keys()].filter((m) => !now.has(m)));
  const out = new Map();
  const collect = (map, set) => {
    for (const [screen, m] of Object.entries(map?.modules || {})) {
      if (m.layer !== map.screen_layer) continue;
      const methods = (m.channels || []).filter((c) => set.has(c));
      if (!methods.length) continue;
      const s = out.get(screen) || out.set(screen, { screen, tests: m.tests, methods: [] }).get(screen);
      for (const c of methods) if (!s.methods.includes(c)) s.methods.push(c);
    }
  };
  collect(modules, changed);
  if (gone.size) collect(beforeModules, gone);
  return [...out.values()].sort((a, b) => (a.screen < b.screen ? -1 : a.screen > b.screen ? 1 : 0));
}

// #247: the screen tests a change selects beyond the import graph → Map(<test file> → reason):
// - a changed packages/contract/contract.json (base known): every test in the folder of each screen whose
//   channels' hashes changed (changedChannelScreens, base and branch read like contractHashes); base
//   unknown and `anyChannel` (classifyFailures): every test in the folder of every screen;
// - a changed file of a screen module: that screen's <tests>/contract.test.js (it loads no page).
// `slow`: the slow test files too (classifyFailures classes them, the selection never lists them).
function screenTestSelection(root, graph, changed, base, remote, { anyChannel = false, slow = false } = {}) {
  const out = new Map();
  const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
  const modules = parse(read(root, FRONT_MODULES));
  if (!modules?.modules) return out;
  const tests = graph.files.filter(isTest);
  const add = (f, reason) => { if (!out.has(f) && (slow || !isSlow(f)) && fs.existsSync(path.join(root, f))) out.set(f, reason); };
  if (!base && anyChannel && changed.includes(CHANNEL_CONTRACT)) {
    for (const [screen, m] of Object.entries(modules.modules)) {
      if (m.layer !== modules.screen_layer || !m.tests) continue;
      for (const f of tests) if (f.startsWith(`${m.tests}/`)) add(f, `a screen test of ${screen}: ${CHANNEL_CONTRACT} changed`);
    }
  }
  if (base && changed.includes(CHANNEL_CONTRACT)) {
    const from = mergeBase(root, base, remote);
    const show = (f) => { try { return parse(git(root, ['show', `${from}:${f}`])); } catch { return null; } };
    const after = parse(read(root, CHANNEL_CONTRACT));
    const selected = changedChannelScreens({ before: show(CHANNEL_CONTRACT), after, modules, beforeModules: show(FRONT_MODULES) || modules });
    for (const s of selected) {
      if (!s.tests) continue;
      for (const f of tests) if (f.startsWith(`${s.tests}/`)) add(f, `channel ${s.methods.join(', ')} of ${s.screen}: its schema hash changed`);
    }
  }
  const front = frontModuleOf(root);
  if (front) {
    for (const f of changed) {
      const m = front.moduleOf(f);
      const tests = m && m.layer >= front.screenLayer ? modules.modules[m.name]?.tests : null;
      if (tests) add(`${tests}/${CONTRACT_TEST}`, `contract of screen ${m.name}: ${f} changed`);
    }
  }
  return out;
}

// #243: the keys whose value differs between two catalogs (added, removed or changed), sorted
function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).sort();
}

// #243: the first of `keys` (a Set) a code text names: the key itself, or an open prefix of it
function namedKey(text, keys) {
  for (const lit of text.matchAll(KEY_LITERAL)) {
    if (keys.has(lit[2])) return lit[2];
    if (lit[3] || /[._-]$/.test(lit[2])) for (const k of keys) if (k.startsWith(lit[2])) return k;
  }
  return null;
}

// #243: the tests a changed catalog selects by its keys, not by the file → { handled: [catalog], tests:
// Map(<test file> → reason) }, null when the map declares no namespace. For each changed catalog (base
// known, the catalog on the base and on disk both JSON objects) the changed keys' namespaces select:
// - the tests of the modules owning them (`namespaces` in fronts/modules.json), "key backlog.empty:
//   namespace backlog of build/backlog"; a common namespace (base/i18n's) the shell/language tests;
// - the tests of the front modules whose code names a changed key (or an open prefix of it, `ns.x_${`);
// - a key of an engine namespace (engine_namespaces of the map): the engine tests naming it, reaching an
//   engine file naming it, or reading the catalog;
// - the catalog guards (test/guards.json, guardFiles) that reach a catalog.
// A slow test of an owner module (<package>/test/slow/<folder>, or a *.slow.test.js in its folder) goes to
// `slow` (a Set), which the suite step's affected rounds run (#736).
// A catalog it cannot tell (no base, not on the base, not JSON, no key changed (a format-only change, or
// a file named changed that is not), a namespace nobody owns) is not handled:
// it stays a seed of the import graph (today's selection, never fewer tests).
function catalogSelection(root, graph, changed, base, remote) {
  const map = jsonObject(read(root, FRONT_MODULES));
  const modules = map?.modules;
  const owners = modules ? namespaceOwners(modules) : null;
  if (!owners) return null;
  const catalogs = changed.filter((f) => CATALOGS.includes(f));
  const slow = new Set();
  if (!base || !catalogs.length) return { handled: [], tests: new Map(), slow };
  const from = mergeBase(root, base, remote);
  const tests = new Map();
  const files = graph.files.filter(isTest);
  const add = (f, reason) => { if (!tests.has(f) && !isSlow(f) && fs.existsSync(path.join(root, f))) tests.set(f, reason); };
  const addModule = (name, reason) => {
    for (const f of frontModuleTests(modules, name, files)) {
      if (!isSlow(f)) add(f, reason);
      else if (fs.existsSync(path.join(root, f))) slow.add(f);
    }
  };
  const handled = [];
  const keyed = new Set();
  for (const catalog of catalogs) {
    const keys = catalogKeys(root, from, catalog, owners);
    if (!keys) continue;
    handled.push(catalog);
    for (const k of keys) {
      keyed.add(k);
      ownerTests(k, owners, addModule);
    }
  }
  if (!handled.length) return { handled, tests, slow: new Set() };
  keyUserTests(root, graph, keyed, addModule);
  engineKeyTests(graph, map, keyed, handled, add);
  const reached = reach(graph, CATALOGS.filter((f) => graph.known.has(f)));
  for (const f of [...new Set(guardFiles(root))].sort()) if (reached.has(f)) add(f, `a catalog guard: ${handled.join(', ')} changed`);
  return { handled, tests, slow };
}

// #243: a catalog key's namespace, its prefix before the first dot (backlog.empty → backlog)
const namespaceOf = (key) => key.split('.')[0];

// #243: a JSON object parsed from `text`, null when it is not one
function jsonObject(text) {
  try { const o = JSON.parse(text); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
}

// #243: namespace → [module] from the modules' `namespaces`; null when none declares one
function namespaceOwners(modules) {
  const owners = new Map();
  for (const [name, m] of Object.entries(modules)) for (const ns of m?.namespaces || []) owners.set(ns, [...(owners.get(ns) || []), name]);
  return owners.size ? owners : null;
}

// #243: the keys a catalog changed since `from`, null when it cannot tell (not on the base, not JSON, no
// key changed, a namespace nobody owns)
function catalogKeys(root, from, catalog, owners) {
  let before = null;
  try { before = jsonObject(git(root, ['show', `${from}:${catalog}`])); } catch { /* not on the base */ }
  const after = jsonObject(read(root, catalog));
  if (!before || !after) return null;
  const keys = changedKeys(before, after);
  return !keys.length || keys.some((k) => !owners.has(namespaceOf(k))) ? null : keys;
}

// #243: the tests of the modules owning key `k`'s namespace; a common one (base/i18n) the shell/language tests
function ownerTests(k, owners, addModule) {
  const ns = namespaceOf(k);
  for (const name of owners.get(ns)) {
    if (name === COMMON_NAMESPACES) addModule(LANGUAGE_MODULE, `key ${k}: common namespace ${ns} (${COMMON_NAMESPACES}), the ${LANGUAGE_MODULE} tests`);
    else addModule(name, `key ${k}: namespace ${ns} of ${name}`);
  }
}

// #243: the tests of the front modules whose code names a changed key
function keyUserTests(root, graph, keyed, addModule) {
  const front = frontModuleOf(root);
  if (!front || !keyed.size) return;
  for (const [f, text] of graph.texts) {
    const m = isTest(f) ? null : front.moduleOf(f);
    const k = m ? namedKey(text, keyed) : null;
    if (k) addModule(m.name, `key ${k}: used by ${f} (${m.name})`);
  }
}

// #243: a key of a namespace the engine uses too (engine_namespaces): the engine tests naming it, reaching
// an engine file naming it, or reading the catalog
function engineKeyTests(graph, map, keyed, handled, add) {
  const engineNs = new Set(Array.isArray(map.engine_namespaces) ? map.engine_namespaces : []);
  const engineKeys = new Set([...keyed].filter((k) => engineNs.has(namespaceOf(k))));
  if (!engineKeys.size) return;
  const users = new Map(); // engine source file → the key it names
  for (const [f, text] of graph.texts) {
    const k = f.startsWith(`${ENGINE}/`) ? namedKey(text, engineKeys) : null;
    if (k && isTest(f)) add(f, `key ${k}: named by the test`);
    else if (k) users.set(f, k);
  }
  for (const [f, r] of reach(graph, [...users.keys()])) if (isTest(f)) add(f, `key ${users.get(r.seed)}: ${reasonOf(r, f)}`);
  for (const catalog of handled) for (const t of readersOf(graph, catalog)) if (t.startsWith(`${ENGINE}/`)) add(t, `key ${[...engineKeys][0]}: reads ${catalog}`);
}

// The files changed since `base` (a ref or commit): committed since the merge-base, uncommitted, untracked.
function changedFiles(root, base, { remote = true } = {}) {
  const from = mergeBase(root, base, remote);
  const changed = new Set(lines(git(root, ['diff', '--name-only', '--no-renames', from])));
  for (const f of lines(git(root, ['ls-files', '--others', '--exclude-standard']))) changed.add(f);
  return [...changed].sort();
}

// #736: the repository-wide guard tests (size ratchets, bare controls, i18n parity, docs checks) that
// run in every affected round: test/guards.json, a JSON array of repository-relative test files.
// Only existing test files; no file, or one that is not a list: none. #235: `file` is another list's
// path relative to root (a check step's `guards`, run at rule_check before the review).
function guardFiles(root, file = path.join('test', 'guards.json')) {
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.map((f) => slash(String(f))).filter((f) => isTest(f) && fs.existsSync(path.join(root, f)));
}

const read = (root, f) => {
  try {
    const p = path.join(root, f);
    return fs.statSync(p).size > MAX_BYTES ? '' : fs.readFileSync(p, 'utf8');
  } catch { return ''; }
};

// Comments name files without using them (a header that points to README.md): only code counts
// (withoutComments of source-text.js, the same text the layer rule and test-reads.js see).

// The project's own packages (npm workspaces, or any package.json outside node_modules): name → folder,
// so an import of `@scope/name/sub` resolves to a project file (`packages/name/sub.js`).
function localPackages(root, known) {
  const out = new Map();
  for (const f of known) {
    if (!/(^|\/)package\.json$/.test(f) || /(^|\/)node_modules\//.test(f) || f === 'package.json') continue;
    try {
      const { name } = JSON.parse(read(root, f));
      if (name) out.set(name, path.posix.dirname(f));
    } catch { /* not a package manifest */ }
  }
  return out;
}

// file → the files it imports (resolved, project-relative): relative specs, and a local package's.
// An import written inside a string (a fixture's source text) is no edge (#537).
function importsOf(file, text, known, packages = new Map()) {
  const out = new Set();
  for (const spec of importSpecifiers(text)) {
    if (!spec) continue;
    let base;
    if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    else {
      const name = [...packages.keys()].find((n) => spec === n || spec.startsWith(`${n}/`));
      if (!name) continue;
      base = path.posix.normalize(path.posix.join(packages.get(name), spec.slice(name.length + 1) || '.'));
    }
    const hit = EXTENSIONS.map((e) => base + e).find((c) => known.has(c));
    if (hit) out.add(hit);
  }
  return out;
}

// Does `text` name the project file `file`? Its path with / or as path.join arguments, or its
// basename when no other project file has it.
function names(text, file, uniqueBase) {
  const parts = file.split('/');
  const base = parts[parts.length - 1];
  if (!text.includes(base)) return false;
  const joined = text.replace(/['"`]\s*,\s*['"`]/g, '/');
  const tail = parts.slice(-2).join('/');
  if (parts.length > 1 && joined.includes(tail)) return true;
  return uniqueBase && new RegExp(`['"\`/]${escapeRegExp(base)}['"\`]`).test(text);
}

// #695: the paths the test files read from disk → [{ re (matches a file at or under it), test }]
function testReads(texts) {
  const out = [];
  for (const [f, text] of texts) {
    if (!isTest(f)) continue;
    for (const p of new Set(readsOf(f, text).map((r) => r.path))) out.push({ re: readPattern(p), test: f });
  }
  return out;
}
// #242 `page`: only the page tests loading the file's module (pageEdges); #244 `pages: false`: only the
// tests reading the file from disk, not the page tests loading it
const readersOf = (graph, file, { page = false, pages = true } = {}) => new Set(graph.reads.filter((r) => r.test !== file && (!page || r.page) && (pages || !r.page) && r.re.test(file)).map((r) => r.test));

// The project's import graph: { files, code (its JS/TS files), texts (code without comments),
// importers (file → the files that import it), baseCount (basename → how many files have it),
// reads (the paths test files read, #695) }.
// extra: files to know besides the project's (changed files git does not list yet).
function importGraph(root, files, extra = []) {
  const code = files.filter((f) => CODE.test(f) && !/(^|\/)node_modules\//.test(f));
  const known = new Set([...files, ...extra]);
  const texts = new Map(code.map((f) => [f, withoutComments(read(root, f))]));
  const packages = localPackages(root, known);
  const importers = new Map();
  for (const [f, text] of texts) {
    for (const dep of importsOf(f, text, known, packages)) {
      if (!importers.has(dep)) importers.set(dep, new Set());
      importers.get(dep).add(f);
    }
  }
  const baseCount = new Map();
  for (const f of known) { const b = f.split('/').pop(); baseCount.set(b, (baseCount.get(b) || 0) + 1); }
  const graph = { files, code, known, texts, importers, baseCount, packages, reads: testReads(texts), pageImporters: new Map() };
  pageEdges(root, graph);
  return graph;
}

// #242 the front's module map (fronts/modules.json) → { moduleOf (file → { name, layer } of its module, or
// null; one lookup per file), screenLayer }; null without a readable map or its screen_layer. A module's
// `files` are globs, a `!glob` takes files out (globListMatcher, as scripts/source-tree.js frontModulesOf).
function frontModuleOf(root) {
  let map;
  try { map = JSON.parse(fs.readFileSync(path.join(root, FRONT_MODULES), 'utf8')); } catch { return null; }
  const modules = map?.modules;
  if (!modules || typeof modules !== 'object' || !Number.isInteger(map.screen_layer)) return null;
  const list = Object.entries(modules).map(([name, m]) => ({ name, layer: Number(m?.layer), files: globListMatcher(m?.files) }));
  const seen = new Map();
  const moduleOf = (f) => {
    if (!seen.has(f)) seen.set(f, list.find((m) => m.files.test(f)) || null);
    return seen.get(f);
  };
  // #244: `modules`, the map's (tests, globals, entry_hash) for the selection by module
  return { moduleOf, screenLayer: map.screen_layer, modules };
}

// #243/#244: a front module's test files among `files` (the map's `modules`, the module's name): its
// `tests` folder, and the slow ones of <package>/test/slow/<folder> (slow tests included: the caller splits
// them with isSlow)
function frontModuleTests(modules, name, files) {
  const dir = modules?.[name]?.tests;
  if (!dir) return [];
  const slowDir = dir.replace(/\/test\/([^/]+)$/, '/test/slow/$1');
  return files.filter((f) => f.startsWith(`${dir}/`) || (isSlow(f) && f.startsWith(`${slowDir}/`)));
}

// #242 the page tests: the page loaders (helpers, not tests, declaring a PAGE_LOADERS function) run the
// page's scripts in a sandbox, which no require() shows. Two kinds of edges:
// - the base (baseEdges: what every page test loads) counts as imported by every loader (pageImporters),
//   so a change reaches every file importing a loader, transitively;
// - a screen module's files are read by the tests that load it: each test reaching a loader reads the
//   files of the modules its loader calls name (`loadApp({ modules: ['build/backlog'] })`, in the test
//   or a helper it imports), or every screen's when a call names none (the whole page) or it calls a
//   loader's function that loads the whole page (openOracle, …).
function pageEdges(root, graph) {
  const front = root ? frontModuleOf(root) : null;
  if (!front) return;
  const { moduleOf, screenLayer } = front;
  const declares = new RegExp(`\\bfunction\\s+(${PAGE_LOADERS.join('|')})\\s*\\(`);
  const loaders = [...graph.texts].filter(([f, text]) => !isTest(f) && declares.test(text)).map(([f]) => f);
  if (!loaders.length) return;
  for (const f of baseFiles(root, graph, front)) graph.pageImporters.set(f, new Set(loaders));
  const { users, imports } = loaderUsers(graph, loaders);
  const loads = new Map();
  const options = { loaders: PAGE_LOADERS, wrappers: [...wholePageWrappers(graph, loaders)] };
  const loadsOf = (f) => loads.get(f) || loads.set(f, pageLoadsOf(graph.texts.get(f) || '', options)).get(f);
  for (const test of [...users].filter(isTest)) {
    const { whole, modules } = testLoads(test, loadsOf, imports, loaders);
    if (!whole && !modules.size) continue;
    const loaded = (f) => {
      const m = moduleOf(f);
      return !!m && m.layer >= screenLayer && (whole || modules.has(m.name));
    };
    graph.reads.push({ re: { test: loaded }, test, page: true });
  }
}

// #242 what every page test loads: the pages (the index.html files of the map's modules, which the
// loaders parse), the base-layer scripts they list (`<script src>`), the JSON under those scripts'
// folders (the i18n catalogs i18n.js fetches) and fronts/modules.json. A base module's file no page
// lists (packages/contract/**) is not loaded.
function baseFiles(root, graph, { moduleOf, screenLayer }) {
  const base = (f) => { const m = moduleOf(f); return !!m && m.layer < screenLayer; };
  const pages = [...graph.known].filter((f) => path.posix.basename(f) === 'index.html' && moduleOf(f));
  const out = new Set([FRONT_MODULES, ...pages]);
  const dirs = new Set();
  for (const page of pages) {
    for (const m of read(root, page).matchAll(/<script src="([^"]+)"/g)) {
      const f = path.posix.normalize(path.posix.join(path.posix.dirname(page), m[1]));
      if (graph.known.has(f) && base(f)) { out.add(f); dirs.add(`${path.posix.dirname(f)}/`); }
    }
  }
  const data = (f) => f.endsWith('.json') && !/(^|\/)(test|node_modules)\//.test(f) && !/(^|\/)package\.json$/.test(f);
  for (const f of graph.known) if (data(f) && [...dirs].some((d) => f.startsWith(d)) && base(f)) out.add(f);
  return out;
}

// #242 the loaders' own functions that load the whole page (a call of a loader with no `modules`)
function wholePageWrappers(graph, loaders) {
  const wrappers = new Set();
  for (const f of loaders) {
    for (const [name, body] of functionBodies(graph.texts.get(f))) {
      if (!PAGE_LOADERS.includes(name) && pageLoadsOf(body, { loaders: PAGE_LOADERS }).whole) wrappers.add(name);
    }
  }
  return wrappers;
}

// #242 the files reaching a loader by their imports (users), and each user's imports among them
function loaderUsers(graph, loaders) {
  const users = new Set(loaders);
  const queue = [...loaders];
  while (queue.length) for (const g of graph.importers.get(queue.shift()) || []) if (!users.has(g)) { users.add(g); queue.push(g); }
  const imports = new Map();
  for (const [dep, by] of graph.importers) for (const g of by) if (users.has(g) && users.has(dep)) (imports.get(g) || imports.set(g, []).get(g)).push(dep);
  return { users, imports };
}

// #242 what a test loads: the modules its calls and its helpers' calls name, or the whole page
function testLoads(test, loadsOf, imports, loaders) {
  const seen = new Set([test]);
  const todo = [test];
  let whole = false;
  const modules = new Set();
  while (todo.length) {
    const f = todo.shift();
    const l = loadsOf(f);
    whole = whole || l.whole;
    for (const m of l.modules) modules.add(m);
    for (const dep of imports.get(f) || []) if (!seen.has(dep) && !loaders.includes(dep)) { seen.add(dep); todo.push(dep); }
  }
  return { whole, modules };
}

// Breadth-first from `seeds` through the files that import them → Map(file → { seed, via, named, read });
// each reached file keeps the seed it came from.
function reach(graph, seeds) {
  const { texts, importers, baseCount } = graph;
  const from = new Map();
  const queue = [];
  for (const f of seeds) { from.set(f, { seed: f, via: null }); queue.push(f); }
  while (queue.length) {
    const f = queue.shift();
    let next = importers.get(f) || new Set();
    const isSeed = f === from.get(f).seed;
    // a seed nothing imports: the test files that name its path (only tests: a module that
    // names README.md may read another project's)
    if (!next.size && isSeed) {
      const unique = baseCount.get(f.split('/').pop()) === 1;
      next = new Set([...texts.keys()].filter((g) => g !== f && isTest(g) && names(texts.get(g), f, unique)));
    }
    // #242: a base layer's file is loaded by every page loader
    const loaders = graph.pageImporters?.get(f);
    if (loaders) next = new Set([...next, ...loaders]);
    // #695: a seed is also reached by the tests that read it (or list a folder holding it)
    const readers = isSeed ? readersOf(graph, f) : new Set();
    if (readers.size) next = new Set([...next, ...readers]);
    const pageReaders = readers.size ? readersOf(graph, f, { page: true }) : readers;
    for (const g of next) {
      if (from.has(g)) continue;
      const { seed, via, named, loaded } = from.get(f);
      const imported = importers.get(f)?.has(g);
      const loads = !imported && !!(loaders?.has(g) || pageReaders.has(g));
      from.set(g, { seed, via: via || (f === seed ? null : f), named: named || (!imported && !loads), loaded: loaded || loads, read: !imported && !loads && readers.has(g) });
      queue.push(g);
    }
  }
  return from;
}

const verbOf = (r) => (r.read ? 'reads' : r.named ? 'names' : r.loaded ? 'loads' : 'imports');
const reasonOf = (r, f) => (r.seed === f ? 'changed' : `${verbOf(r)} ${r.seed}${r.via ? ` (through ${r.via})` : ''}`);

// #175: the module map → (file → its module's name, or null); null when the project has no valid map.
// A path ending in "/" is a folder, else a file; the longest matching path wins.
function moduleOfFile(root) {
  let modules;
  try { modules = JSON.parse(fs.readFileSync(path.join(root, MODULE_MAP), 'utf8'))?.modules; } catch { return null; }
  return moduleLookup(modules);
}

// #528: the lookup of a map's `modules` (file → module, or null), null when it holds no path; the module
// map's own guard (scripts/layers.js checkModuleCoverage) reads files with it too
function moduleLookup(modules) {
  if (!modules || typeof modules !== 'object') return null;
  const prefixes = [];
  for (const [name, m] of Object.entries(modules)) {
    for (const p of Array.isArray(m?.paths) ? m.paths : []) {
      const full = path.posix.normalize(path.posix.join(ENGINE, slash(p)));
      prefixes.push({ name, folder: String(p).endsWith('/'), prefix: full.replace(/\/$/, '') + (String(p).endsWith('/') ? '/' : '') });
    }
  }
  if (!prefixes.length) return null;
  prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
  return (f) => prefixes.find(({ folder, prefix }) => (folder ? f.startsWith(prefix) : f === prefix))?.name || null;
}

// #175: the module whose tests an engine test file is (packages/engine/test/<module>/, test/slow/<module>/);
// the rule #174's checker enforces (scripts/test-owner-rule.js calls this one)
function ownerOf(f) {
  const parts = slash(f).slice(ENGINE.length + '/test/'.length).split('/');
  return parts[0] === 'slow' ? parts[1] : parts[0];
}

// #175: the files the service loads by listing a folder (service/fronts.js serviceFiles: the kernel's
// service/areas|channels and each engine front's fronts/<id>/areas|channels), never required statically
const SERVICE_LOADED = new RegExp(`^${ENGINE}/(service|fronts/[^/]+)/(areas|channels)/[^/]+\\.js$`);

// #178: a module's entry, the file its contract hash covers (scripts/layers.js entryOf)
const entryFile = (m) => `${ENGINE}/domains/${m}/index.js`;

// #175/#178: consumers, module → the modules whose source files require one of its files directly (the
// service for a module holding a file it loads by listing, SERVICE_LOADED); consumes, the other way;
// deep, the pairs `${m}>${n}` where n requires a file of m other than its entry (a deep import, #176, or a
// file the service lists): the contract hash does not cover what n uses.
function moduleEdges(graph, moduleOf, isSource) {
  const consumers = new Map();
  const consumes = new Map();
  const deep = new Set();
  const edge = (m, n, file) => {
    if (!m || !n || n === m) return;
    if (!consumers.has(m)) consumers.set(m, new Set());
    consumers.get(m).add(n);
    if (!consumes.has(n)) consumes.set(n, new Set());
    consumes.get(n).add(m);
    if (file !== entryFile(m)) deep.add(`${m}>${n}`);
  };
  for (const [dep, by] of graph.importers) for (const g of by) edge(moduleOf(dep), isSource(g) ? moduleOf(g) : null, dep);
  for (const f of graph.known) if (SERVICE_LOADED.test(f)) edge(moduleOf(f), 'service', f);
  return { consumers, consumes, deep };
}

// #520: the direct consumers in no module of the changed module files `owned` (an engine source file a
// project's map leaves out; this repository's maps every one, #528): the map has no tests for
// them, so the import graph names them, the test files that import such a consumer directly (a direct
// consumer's tests, not its consumers'). → [[test file, reason]]
// #244 `within` '': the front's changed module files, whose consumers in no module (front nor engine:
// moduleOf tells both) may live anywhere (scripts/, apps/)
function unmappedConsumerTests(graph, owned, moduleOf, isSource, within = `${ENGINE}/`) {
  const unmapped = new Map();
  for (const f of owned) {
    for (const g of graph.importers.get(f) || []) {
      if (!unmapped.has(g) && isSource(g) && !moduleOf(g) && g.startsWith(within)) unmapped.set(g, f);
    }
  }
  return [...unmapped].flatMap(([g, f]) => [...(graph.importers.get(g) || [])].map((t) => [t, `imports ${g}, in no module, which requires ${f}`]));
}

// #175 `scope: 'module'`: the test files owned by each changed module (packages/engine/test/<module>/,
// "module backlog") and by the modules whose source files require one of its files directly ("consumer of
// backlog: po"; not the consumers' consumers), the changed test files ("changed"), the tests that read a
// changed path (#695, "reads …"), and the tests outside packages/engine by the import graph, as today. A
// changed file that is neither a test nor a module's source (a doc, a workflow, an app's file, a test helper
// or fixture) adds what the import graph reaches from it, engine tests included, as today. The service loads
// its areas and channels by listing folders (SERVICE_LOADED): a module holding such a file has the service
// module as a direct consumer.
// #178 `hashes` ({ before, after }, contractHashes; null when the base is unknown): a changed module whose
// contract hash is the same on both sides selects only the contract tests of its consumers that require its
// entry only ("contract of run: consumer po"); a consumer that requires another of its files keeps its whole
// tests ("consumer of run: po (requires its internal files)"); any changed module adds the contract tests of the modules it consumes ("contract of run:
// consumes workspace").
// → the selection, or { fallback: why } when it cannot be told by module: no map, or a changed engine source
// file in no module (never fewer than asked: today's selection for the whole change).
// #244 `base`, `remote`: the front's modules join the rule (frontSelection): a changed file of a front
// module is no seed of the import graph (from a base module it would reach every page test).
function moduleSelection(root, graph, changed, hashes = null, { base = null, remote = true } = {}) {
  const moduleOf = moduleOfFile(root);
  if (!moduleOf) return { fallback: `no module map (${MODULE_MAP})` };
  const isSource = (f) => !isTest(f) && !SUPPORT.test(f);
  const notEngine = changed.filter((f) => !isTest(f) && !(isSource(f) && moduleOf(f)));
  const orphan = notEngine.find((f) => isSource(f) && CODE.test(f) && f.startsWith(`${ENGINE}/`));
  if (orphan) return { fallback: `${orphan} is in no module` };
  const front = frontSelection(root, graph, changed, { base, remote, moduleOf });
  const byFront = new Set(front.handled);
  const loose = notEngine.filter((f) => !byFront.has(f));
  const engineModules = [...new Set(changed.filter(isSource).map(moduleOf).filter(Boolean))].sort();
  const modules = [...new Set([...engineModules, ...front.modules])].sort();
  const { consumers, consumes, deep } = moduleEdges(graph, moduleOf, isSource);
  const reasons = new Map();
  const add = (f, reason) => { if (!reasons.has(f) && isTest(f) && fs.existsSync(path.join(root, f))) reasons.set(f, reason); };
  for (const f of changed) add(f, 'changed');
  const engineTests = graph.files.filter((f) => f.startsWith(`${ENGINE}/test/`) && isTest(f));
  const testsOf = (m) => engineTests.filter((f) => ownerOf(f) === m);
  for (const m of engineModules) for (const f of testsOf(m)) add(f, `module ${m}`);
  const sameContract = (m) => !!hashes?.before[m] && hashes.before[m] === hashes.after[m];
  const contractOf = (n) => `${ENGINE}/test/${n}/${CONTRACT_TEST}`;
  const kept = engineModules.filter(sameContract);
  for (const m of engineModules) {
    const byConsumer = [...(consumers.get(m) || [])].sort();
    for (const n of byConsumer) {
      const throughEntry = !deep.has(`${m}>${n}`);
      if (kept.includes(m) && throughEntry) add(contractOf(n), `contract of ${m}: consumer ${n}`);
      else for (const f of testsOf(n)) add(f, `consumer of ${m}: ${n}${kept.includes(m) ? ' (requires its internal files)' : ''}`);
    }
  }
  for (const m of engineModules) for (const n of [...(consumes.get(m) || [])].sort()) add(contractOf(n), `contract of ${m}: consumes ${n}`);
  for (const [f, reason] of front.tests) add(f, reason);
  const owned = changed.filter((f) => isSource(f) && moduleOf(f));
  for (const f of owned) for (const t of readersOf(graph, f)) add(t, `reads ${f}`);
  for (const [t, reason] of unmappedConsumerTests(graph, owned, moduleOf, isSource)) add(t, reason);
  const looseFrom = reach(graph, loose);
  for (const [f, r] of looseFrom) add(f, reasonOf(r, f));
  // #244: an engine module's file in a front module too (packages/shared) reaches no test outside the engine
  // by the graph: the front's rule told its tests
  const ownedFrom = reach(graph, owned.filter((f) => !byFront.has(f)));
  for (const [f, r] of ownedFrom) if (!f.startsWith(`${ENGINE}/`)) add(f, reasonOf(r, f));
  const all = [...reasons.keys()].sort();
  const files = all.filter((f) => !isSlow(f));
  return {
    mode: 'module',
    files,
    slow: all.filter(isSlow),
    reasons: Object.fromEntries(files.map((f) => [f, reasons.get(f)])),
    why: `${files.length} test file(s) of the ${modules.length} changed module(s)${modules.length ? ` (${modules.join(', ')})` : ''} and their direct consumers, for the ${changed.length} changed file(s)${kept.length ? `; same contract hash, only the consumers' contract tests: ${kept.join(', ')}` : ''}${front.note}`,
  };
}

// #244: the front's selection by module (front-module-selection.js) from the map on disk and on the merge base;
// nothing without a map. The front's changed files are no seed of the graph: a direct consumer of one in
// no module (front nor engine, `moduleOf` the engine's) adds the tests importing it (scripts/source-tree.js
// for packages/shared/globs.js), as unmappedConsumerTests does for the engine
function frontSelection(root, graph, changed, { base, remote, moduleOf }) {
  const front = frontModuleOf(root);
  if (!front) return noFrontSelection();
  let before = null;
  if (base) try { before = jsonObject(git(root, ['show', `${mergeBase(root, base, remote)}:${FRONT_MODULES}`])); } catch { /* not on the base */ }
  const isSource = (f) => !isTest(f) && !SUPPORT.test(f);
  const isFront = (f) => isSource(f) && !CATALOGS.includes(f) && !!front.moduleOf(f);
  const readers = (f) => readersOf(graph, f, { pages: false });
  const testFiles = graph.files.filter(isTest);
  const testsOf = (m) => frontModuleTests(front.modules, m, testFiles);
  const now = jsonObject(read(root, FRONT_MODULES));
  const selection = frontModuleSelection({ root, graph, changed, front, before, now, isTest, isSource, isFront, readers, testsOf });
  const inAnyModule = (g) => moduleOf(g) || front.moduleOf(g);
  const owned = selection.handled.filter((f) => f !== FRONT_MODULES);
  for (const [t, reason] of unmappedConsumerTests(graph, owned, inAnyModule, isSource, '')) {
    if (isTest(t) && !selection.tests.has(t)) selection.tests.set(t, reason);
  }
  return selection;
}

// root: the project folder (a git checkout); base: the ref to compare with; changed: the changed
// files when already known (else from git); remote: the run's worktree.remote (changedFiles).
// scope 'module' (#175): moduleSelection, or today's selection when it falls back.
function affectedTests({ root, base, changed, remote = true, scope = 'affected' } = {}) {
  const out = { mode: 'all', files: [], reasons: {}, changed: [], slow: [], why: '' };
  let files;
  try {
    files = projectFiles(root);
    out.changed = (changed || changedFiles(root, base, { remote })).map(slash).sort();
  } catch (e) {
    out.why = `the changed files could not be listed (${e.message.split('\n')[0]}): the whole suite`;
    return out;
  }
  const code = files.filter((f) => CODE.test(f) && !/(^|\/)node_modules\//.test(f));
  if (!code.some(isTest)) { out.why = 'no JS/TS test files: no import graph for this project, the whole suite'; return out; }
  // #521: the project's test files a selection can list (the slow ones never are), to tell a selection
  // that reaches most of the suite (affectedRoundSelection runs the whole suite then)
  out.total = code.filter((f) => isTest(f) && !isSlow(f)).length;
  const shared = out.changed.filter((f) => SHARED.some((re) => re.test(f)));
  if (shared.length) { out.why = `a shared root changed (${shared.join(', ')}): the whole suite`; return out; }

  const graph = importGraph(root, files, out.changed);
  const screens = screenTestSelection(root, graph, out.changed, base, remote);
  // #243: a catalog told by its keys is no seed of the import graph (it would reach every test reading it)
  const catalogs = catalogSelection(root, graph, out.changed, base, remote);
  const seeds = catalogs ? out.changed.filter((f) => !catalogs.handled.includes(f)) : out.changed;
  const extras = [[screens, 'screen contract test file(s)'], [catalogs?.tests || new Map(), `test file(s) by the changed catalog keys (${catalogs?.handled.join(', ')})`]];
  const withExtras = (sel) => {
    for (const [map, label] of extras) {
      const extra = [...map].filter(([f]) => !sel.files.includes(f));
      if (!extra.length) continue;
      for (const [f, reason] of extra) sel.reasons[f] = reason;
      sel.files = [...sel.files, ...extra.map(([f]) => f)].sort();
      sel.why += `; ${extra.length} ${label}`;
    }
    const slow = [...(catalogs?.slow || [])].filter((f) => !(sel.slow || []).includes(f));
    if (slow.length) {
      sel.slow = [...(sel.slow || []), ...slow].sort();
      sel.why += `; ${slow.length} slow file(s) of the changed catalog keys' modules`;
    }
    return sel;
  };
  const byModule = scope === 'module' ? moduleSelection(root, graph, seeds, base ? contractHashes(root, base, remote) : null, { base, remote }) : null;
  if (byModule && !byModule.fallback) return withExtras({ ...out, ...byModule });
  const from = reach(graph, seeds);
  const reached = [...from.keys()].filter((f) => isTest(f) && fs.existsSync(path.join(root, f))).sort();
  out.slow = reached.filter(isSlow);
  out.files = reached.filter((f) => !isSlow(f));
  for (const f of out.files) out.reasons[f] = reasonOf(from.get(f), f);
  out.mode = 'affected';
  out.why = out.files.length
    ? `${out.files.length} test file(s) reach the ${out.changed.length} changed file(s)${out.slow.length ? `; ${out.slow.length} slow file(s) reach it too` : ''}`
    : `no test file reaches the ${out.changed.length} changed file(s)`;
  if (byModule) out.why += ` (by import graph: ${byModule.fallback})`;
  withExtras(out);
  return out;
}

// In or outside the change (#396): a failure is "in the change" when its test file is changed itself
// or reaches a changed file through the graph (slow tests too), "outside the change" otherwise;
// `class_reason` says why ("imports src/a.js", "reaches none of the 3 changed file(s)"). When it
// cannot be told (no file named, a file the project does not have, the changed files unknown, a
// shared root changed, no JS/TS graph; an absolute file path is made relative to `root` first)
// the failure counts as in the change: only failures known to be elsewhere are outside. A failure
// that already has a class keeps it. #247: a test the screen selection adds (screenTestSelection, the
// same edges affectedTests adds to the graph's) is in the change too; without `base`, a changed
// packages/contract/contract.json puts every screen's tests in the change.
// #684: `command`, the suite's command: a failure named relative to the folder it `cd`s into, or without
// its spec extension (Playwright), is read as the project's file (output-lines.js testFileOf).
// → copies of `failures` with { class, class_reason }; never throws.
const IN_CHANGE = 'in the change';
const OUTSIDE_CHANGE = 'outside the change';
/** @param {{ root?: string, changed?: string[] | null, failures?: any[], base?: string | null, remote?: boolean, command?: string | null }} [opts] */
function classifyFailures({ root, changed, failures = [], base = null, remote = true, command = null } = {}) {
  const inChange = (f, reason) => ({ ...f, class: IN_CHANGE, class_reason: reason });
  const all = (reason) => failures.map((f) => (f.class ? f : inChange(f, reason)));
  if (!failures.some((f) => !f.class)) return failures;
  if (!Array.isArray(changed)) return all('cannot tell: the run\'s changed files are unknown');
  const list = changed.map(slash);
  const shared = list.filter((f) => SHARED.some((re) => re.test(f)));
  if (shared.length) return all(`a shared root changed (${shared.join(', ')})`);
  let graph;
  try { graph = importGraph(root, projectFiles(root), list); } catch (e) { return all(`cannot tell: the project's files could not be listed (${e.message.split('\n')[0]})`); }
  if (!graph.code.some(isTest)) return all('cannot tell: no JS/TS import graph for this project');
  const from = reach(graph, list);
  let screens = new Map();
  try { screens = screenTestSelection(root, graph, list, base, remote, { anyChannel: true, slow: true }); } catch { /* no screen edges */ }
  return failures.map((f) => {
    if (f.class) return f;
    if (!f.file) return inChange(f, 'cannot tell: the failure names no test file');
    const file = slash(testFileOf(slash(path.isAbsolute(f.file) ? path.relative(root, f.file) : f.file), root, cdPrefix(command)?.dir));
    const r = from.get(file);
    if (r) return inChange(f, r.seed === file ? 'the test file is changed' : reasonOf(r, file));
    if (screens.has(file)) return inChange(f, screens.get(file));
    if (!graph.known.has(file)) return inChange(f, `cannot tell: ${slash(f.file)} is not a file of the project`);
    return { ...f, class: OUTSIDE_CHANGE, class_reason: `reaches none of the ${list.length} changed file(s)` };
  });
}

// One line per chosen file, for a step's output or a prompt: "test/a.test.js: imports src/a.js".
function selectionLines(sel) {
  if (!sel) return [];
  if (sel.mode === 'all') return [`the whole suite: ${sel.why}`];
  return [sel.why, ...sel.files.map((f) => `- ${f}: ${sel.reasons[f]}`)];
}

// The static code → tests map (#219, TDAD-style): for every source file of the project (JS/TS, not a
// test, not under a test or fixtures folder), the test files that import it directly or
// transitively (or name its path when nothing imports it), from the same graph as affectedTests.
// → { mode: graph | none, why, sources: { <file>: { direct: [tests importing or naming it],
//     transitive: [tests reaching it through other files] } } }
const SUPPORT = /(^|\/)(test|tests|__tests__|fixtures)\//;
function testMap({ root } = {}) {
  const out = { mode: 'none', why: '', sources: {} };
  let files;
  try { files = projectFiles(root); } catch (e) { out.why = `the project's files could not be listed (${e.message.split('\n')[0]})`; return out; }
  const graph = importGraph(root, files);
  if (!graph.code.some(isTest)) { out.why = 'no JS/TS test files: no import graph for this project'; return out; }
  for (const f of graph.code.filter((x) => !isTest(x) && !SUPPORT.test(x)).sort()) {
    const from = reach(graph, [f]);
    const tests = [...from.keys()].filter(isTest).sort();
    out.sources[f] = { direct: tests.filter((t) => !from.get(t).via), transitive: tests.filter((t) => from.get(t).via) };
  }
  out.mode = 'graph';
  out.why = `${Object.keys(out.sources).length} source file(s), ${graph.code.filter(isTest).length} test file(s)`;
  return out;
}

const MAP_DIRECT = 25;
const MAP_TRANSITIVE = 8;
// The map as Markdown (docs/agents/test-map.md, a run's test-map.md): one line per source file, the
// direct tests first (the ones to run), then those reaching it through other files.
function testMapMarkdown(map, { generatedBy = 'the orchestrator' } = {}) {
  const lines = [
    '# Code → tests map',
    '',
    `Generated by ${generatedBy} from the import graph (packages/engine/engine/affected-tests.js): do not edit.`,
    'For each source file: the test files that import it (or name its path), then those reaching it through',
    'other files. Changing a file? Run its direct tests (a ```run-tests block with the files, or `affected`',
    'for every test your change reaches), not the whole suite; (slow) tests simulate whole runs and are left',
    'to the suite step.',
    '',
  ];
  if (map.mode !== 'graph') return `${[...lines, `No map: ${map.why}.`].join('\n')}\n`;
  const list = (tests, max) => {
    const shown = tests.slice(0, max).map((t) => `\`${t}\`${isSlow(t) ? ' (slow)' : ''}`);
    if (tests.length > max) shown.push(`… ${tests.length - max} more`);
    return shown.join(', ');
  };
  for (const [src, { direct, transitive }] of Object.entries(map.sources)) {
    if (!direct.length && !transitive.length) { lines.push(`- \`${src}\`: no test reaches it`); continue; }
    const parts = [direct.length ? list(direct, MAP_DIRECT) : 'no direct test'];
    if (transitive.length) parts.push(`through other files (${transitive.length}): ${list(transitive, MAP_TRANSITIVE)}`);
    lines.push(`- \`${src}\`: ${parts.join('; ')}`);
  }
  return `${lines.join('\n')}\n`;
}

// The existing tests related to given test files (#220, tests first): the source files these tests
// import directly, then every other test file that reaches those sources. What the developer of a
// tests-first run must keep green besides the new tests.
// → { mode: affected | all, files, reasons, sources, why }
function relatedTests({ root, tests = [] } = {}) {
  const out = { mode: 'all', files: [], reasons: {}, sources: [], why: '' };
  const given = tests.map(slash);
  let files;
  try { files = projectFiles(root); } catch (e) { out.why = `the project's files could not be listed (${e.message.split('\n')[0]})`; return out; }
  const graph = importGraph(root, files, given);
  if (!graph.code.some(isTest)) { out.why = 'no JS/TS test files: no import graph for this project'; return out; }
  const sources = new Set();
  for (const t of given) {
    for (const dep of importsOf(t, withoutComments(read(root, t)), graph.known, graph.packages)) if (!isTest(dep) && !SUPPORT.test(dep)) sources.add(dep);
  }
  out.sources = [...sources].sort();
  const from = reach(graph, out.sources);
  out.files = [...from.keys()].filter((f) => isTest(f) && !isSlow(f) && !given.includes(f)).sort();
  for (const f of out.files) out.reasons[f] = reasonOf(from.get(f), f);
  out.mode = 'affected';
  out.why = out.sources.length
    ? `${out.files.length} existing test file(s) reach the ${out.sources.length} source file(s) the new tests import`
    : 'the new tests import no source file of the project';
  return out;
}

module.exports = {
  affectedTests,
  changedChannelScreens,
  changedFiles,
  classifyFailures,
  guardFiles,
  IN_CHANGE,
  isSlow,
  isTest,
  moduleLookup,
  OUTSIDE_CHANGE,
  ownerOf,
  relatedTests,
  selectionLines,
  testMap,
  testMapMarkdown,
};
