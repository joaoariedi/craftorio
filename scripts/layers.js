// Layering rules (issue #345): the areas of the sources (the workspaces, scripts/source-tree.js; a `src/`
// tree with the same folders is read the same way)
// and the directions they may require each other.
// From the bottom: shared (packages/shared/, pure dual-load modules) requires nothing of the app; the
// low-level utilities (ENGINE_ROOT_UTILITIES) only shared; the engine those two; the domain modules
// (packages/engine/domains/<name>/, phase 1 of docs/reorganisation-study-2026-10.md; a loose file at the root of
// src/ counted as one too) the engine too; the service all of these; the desktop entry and the server what is below
// them; the renderer only shared, and nothing else requires it. The desktop entry is apps/desktop/host/ (phase 1
// of docs/reorganisation-study-2026-10.md): the Electron host, required by nothing else.
// Every relative `require` of every source file is read, and every `require` of a workspace package
// (`@craftorio/shared/…`, resolved to its file), lazy ones (inside a function) included, comments skipped
// (the graph and its cycles: scripts/require-graph.js). A require is allowed when AREAS lets the requiring area reach the
// required one, or when EXCEPTIONS lists it with its reason. The exceptions may only shrink: one
// that no file has any more fails ('leave-list') until it leaves the list. A require cycle fails
// too, however its requires are written. Where a new module goes: docs/agents/code-map.md
// ("Where a new module goes"). Checked by test/layers-345.test.js.
//
// The front modules (#240): the modules of fronts/modules.json follow their layers for requires and for
// the page globals they read; FRONT_FROZEN is empty since #245 (see frontLayerProblems).
// A module with an entry (#246) offers only the globals its entry lists: another module reading one it
// does not offer fails ('unoffered-global', naming both files and modules); today's such reads are
// frozen in UNOFFERED_FROZEN, which only shrinks (see unofferedProblems).
//
// The module entries and the deep-import ratchet (issue #176): see DEEP_IMPORTS_FILE below. The suite's
// module map (#520, packages/engine/modules.json) is generated from this file: see MODULE_MAP_FILE.
//
//   node scripts/layers.js             report, exit 1 when a require breaks the rules
//   node scripts/layers.js --modules   each engine module's entry, deep imports in and checked files
//   node scripts/layers.js --write-map writes packages/engine/modules.json (npm run check: in sync)

const fs = require('fs');
const path = require('path');
const { cycles, requireGraph } = require('./require-graph');
const {
  frontEngineDirs,
  fronts,
  sourceFiles,
  uiKit,
} = require('./source-tree');

const ROOT = path.join(__dirname, '..');

// The low-level utilities the engine may require: domain files that require nothing but each other
// and packages/shared/ (area `utility`). A domain file that needs more is a domain module (area `root`).
const ENGINE_ROOT_UTILITIES = [
  'packages/engine/domains/workspace/legacy-env.js',
  'packages/engine/domains/agents/learnings-inbox.js',
  'packages/engine/domains/cli/cli-config-dirs.js',
  'packages/engine/domains/cli/cli-models-cache.js',
  'packages/engine/domains/evidence/coverage-summary.js',
  'packages/engine/domains/evidence/evidence.js',
  'packages/engine/domains/evidence/result-summary.js',
  'packages/engine/domains/local/local-preview.js',
  'packages/engine/domains/machine/install-commands.js',
  'packages/engine/domains/machine/machine-profile.js',
  'packages/engine/domains/machine/platform-paths.js',
  'packages/engine/domains/machine/pool.js',
  'packages/engine/domains/machine/shell.js',
  'packages/engine/domains/machine/tool-download.js',
  'packages/engine/domains/machine/worker-client.js',
  'packages/engine/domains/project/lock-entries.js',
  'packages/engine/domains/project/npm-workspaces.js',
  'packages/engine/domains/run/run-owner.js',
  'packages/engine/domains/security/review-gate.js',
  'packages/engine/domains/security/security-findings.js',
  'packages/engine/domains/security/security-parsers.js',
  'packages/engine/domains/security/security-tools.js',
  'packages/engine/domains/security/security-workflow.js',
  'packages/engine/domains/security-store/security-store.js',
  'packages/engine/domains/session/app-sessions.js',
  'packages/engine/domains/session/session-cache.js',
  'packages/engine/domains/workspace-files/atomic-state.js',
  'packages/engine/domains/workspace-files/settings.js',
  'packages/engine/domains/workspace/app-root.js',
  'packages/engine/domains/workspace/json-schema.js',
  'packages/engine/domains/workspace/settings.js',
  'packages/engine/domains/workspace/state-file.js',
  'packages/engine/domains/writing/slop-check.js',
];

// area -> the areas it may require (its own included) and what it holds. A file's area: areaOf.
const AREAS = {
  shared: { may: ['shared'], what: 'pure modules both sides use (dual-load: require and a renderer <script>)' },
  utility: { may: ['utility', 'shared'], what: 'the low-level files of ENGINE_ROOT_UTILITIES' },
  engine: { may: ['engine', 'utility', 'shared'], what: 'the workflow engine (packages/engine/engine/)' },
  root: { may: ['root', 'engine', 'utility', 'shared'], what: 'the domain modules (packages/engine/domains/<name>/, and any loose file at the root of src/)' },
  service: { may: ['service', 'root', 'engine', 'utility', 'shared'], what: 'the app\'s operations, no Electron and no transport (packages/engine/service/)' },
  desktop: { may: ['desktop', 'server', 'service', 'root', 'engine', 'utility', 'shared'], what: 'the Electron host (apps/desktop/host/: main.js, the preloads, the windows and their guards)' },
  server: { may: ['server', 'service', 'root', 'utility', 'shared'], what: 'the HTTP server and the control channel (packages/engine/server/, packages/engine/control/)' },
  kit: { may: ['kit', 'shared'], what: 'the UI kit (packages/ui-kit/): the shell, the run kernel and the controls every page starts from' },
  renderer: { may: ['renderer', 'kit', 'shared'], what: 'an app\'s own page files (apps/<app>/renderer/: the desktop page, the browser\'s api-http.js)' },
};
// Phase 3: one area per front (`front:${id}`), which may require the kit and shared, never another
// front, so the layering check tells a front reaching into another one apart (the fronts mostly reach
// each other through script globals, which scripts/dep-map.js lists next to the channel crossings).
// Phase 4 (#590, docs/agents/engine/fronts.md): a front's engine side (`fronts/<id>/engine/`: its channels,
// areas and domains) is the area `front-engine:<id>`, which may require the engine kernel (the
// service's common and schemas, the engine, the domains, the utilities) and shared, never another
// front's engine code and never the UI; nothing requires it (the kernel never requires a front, and
// the front's UI reaches its own engine code only through window.api).
for (const f of fronts(ROOT)) {
  AREAS[`front:${f.id}`] = { may: [`front:${f.id}`, 'kit', 'shared'], what: `the ${f.id} front (${f.dir}/): its screens, their CSS and its Home card` };
  AREAS[`front-engine:${f.id}`] = { may: [`front-engine:${f.id}`, 'service', 'root', 'engine', 'utility', 'shared'], what: `the ${f.id} front's engine side (packages/engine/fronts/${f.id}/, T4): its channels, areas and domain modules` };
}
// a front's engine-side folder (scripts/source-tree.js frontEngineDirs), by the front's folder
const FRONT_ENGINE = Object.fromEntries(frontEngineDirs(ROOT, { all: true }).map((f) => [f.dir, f.engine]));

// The area folders (a workspace's folders, or src/'s before phase 2) and their area (domains: a domain module, or a utility when
// ENGINE_ROOT_UTILITIES lists the file, see areaOf). scripts/dep-map.js reads this list too.
const FOLDERS = { bin: 'server', control: 'server', domains: 'root', engine: 'engine', host: 'desktop', renderer: 'renderer', server: 'server', service: 'service', shared: 'shared' };
// The workspaces (phases 2 and 3 of docs/reorganisation-study-2026-10.md) and their area: a whole package
// (packages/shared; the UI kit is `kit` and each front its own `front:<id>`, both read from
// scripts/source-tree.js so a new front needs no edit here), or its folders by FOLDERS
// (packages/engine/<folder>/, apps/<app>/<folder>/: any app's renderer/ is the `renderer` area).
const PACKAGES = {
  'apps/desktop': null,
  'packages/engine': null,
  'packages/shared': 'shared',
  ...(uiKit(ROOT) ? { [uiKit(ROOT).dir]: 'kit' } : {}),
  ...Object.fromEntries(fronts(ROOT).map((f) => [f.dir, `front:${f.id}`])),
};

// The area of a workspace's file (pkg: its first two path parts, a key of PACKAGES), or null.
function packageAreaOf(file, parts, pkg) {
  // a package's tests and features are not sources; a front's engine folder is its own area (phase 4)
  // the desktop app's composition (the fronts it ships, phase 3) is read by its host (main.js passes it to the service, phase 4)
  if (file === 'apps/desktop/composition.js') return 'desktop';
  if (PACKAGES[pkg]) {
    if (parts[2] === 'test' || parts[2] === 'features') return null;
    if (FRONT_ENGINE[pkg] && file.startsWith(`${FRONT_ENGINE[pkg]}/`)) return `front-engine:${PACKAGES[pkg].slice('front:'.length)}`;
    return PACKAGES[pkg];
  }
  if (parts.length < 4 || parts[2] === 'test') return null;
  // T4: a front's engine side kept in the engine package (packages/engine/fronts/<id>/)
  if (pkg === 'packages/engine' && parts[2] === 'fronts') return parts.length > 4 && AREAS[`front-engine:${parts[3]}`] ? `front-engine:${parts[3]}` : null;
  if (parts[2] === 'domains') return ENGINE_ROOT_UTILITIES.includes(file) ? 'utility' : 'root';
  return FOLDERS[parts[2]] || null;
}

// The area of a file (path from the repository root, with /), or null when no area holds it.
function areaOf(file) {
  const parts = file.split('/');
  const pkg = parts.length > 2 ? `${parts[0]}/${parts[1]}` : null;
  if (pkg && pkg in PACKAGES) return packageAreaOf(file, parts, pkg);
  // any other app (apps/web, phase 3): its page folder is the renderer area; nothing else there requires
  if (parts[0] === 'apps' && parts.length > 3) return FOLDERS[parts[2]] === 'renderer' ? 'renderer' : null;
  if (parts[0] !== 'src' || parts.length < 2) return null;
  if (parts.length === 2 || parts[1] === 'domains') return ENGINE_ROOT_UTILITIES.includes(file) ? 'utility' : 'root';
  return FOLDERS[parts[1]] || null;
}

// Requires the table does not allow, each with why it stays for now. Only remove entries: a new
// direction moves the shared code down instead (docs/agents/code-map.md, "Where a new module goes").
const EXCEPTIONS = [
  { from: 'packages/engine/engine/git-exec.js', to: 'packages/engine/domains/workspace/workspace.js', reason: 'a lazy read of the workspace\'s git credentials (gitAuthArgs) for the engine\'s git commands (moved out of worktree.js, #425)' },
  { from: 'packages/engine/engine/run/costs.js', to: 'packages/engine/domains/usage/usage.js', reason: 'the cost limits read the usage ledger of earlier runs (usage.js reads the runs list)' },
  { from: 'packages/engine/engine/run/project-map-steps.js', to: 'packages/engine/domains/project/project-map.js', reason: 'the project map\'s machine steps (#372) read the project\'s city with its git facts (packages/engine/domains/project/architecture-facts.js readCity) and save its plan in the workspace (packages/engine/domains/oracle/oracle-architecture.js writePlan), as the Architecture tab\'s channels do' },
  { from: 'packages/engine/engine/run/sessions.js', to: 'packages/engine/domains/agents/skills.js', reason: 'a turn\'s prompt resolves its skills in the workspace and the project (skills.js reads the projects)' },
  { from: 'packages/engine/engine/run/sessions.js', to: 'packages/engine/domains/usage/usage.js', reason: 'totalTokens of the usage module counts a session\'s tokens' },
  { from: 'packages/engine/engine/run/setup.js', to: 'packages/engine/domains/agents/skills.js', reason: 'a run leaves out the agents\' skills that no longer exist (resolveSkill)' },
  { from: 'packages/engine/engine/run/supervision.js', to: 'packages/engine/domains/supervisor/supervisor.js', reason: 'the engine calls the AI supervisor when a step fails; supervisor.js uses the engine\'s providers' },
  { from: 'packages/engine/engine/run/turns.js', to: 'packages/engine/domains/usage/usage.js', reason: 'sessionCost of the usage module prices each turn' },
  { from: 'packages/engine/engine/workflow.js', to: 'packages/engine/domains/agents/skills.js', reason: 'the templates\' skill_dir(name) resolves a skill\'s folder (workspace first, then bundled)' },
];

function allowed(from, to) {
  const area = areaOf(from);
  const target = areaOf(to);
  return !!area && !!target && AREAS[area].may.includes(target);
}

// Why a require breaks the table, in words.
function rule(from, to) {
  const area = areaOf(from);
  const target = areaOf(to);
  if (!area || !target) return `${!area ? from : to} is in no area: add its folder to FOLDERS or PACKAGES of scripts/layers.js`;
  return `the ${area} area may require only ${AREAS[area].may.join(', ')}, not the ${target} area (scripts/layers.js; move the shared code down, or list the exception with its reason)`;
}

// The requires the table forbids and no exception lists: 'forbidden' problems.
function forbiddenProblems(edges, exceptions) {
  const listed = (e) => exceptions.some((x) => x.from === e.from && x.to === e.to);
  return edges
    .filter((e) => !allowed(e.from, e.to) && !listed(e))
    .map((e) => ({ file: e.from, line: e.line, kind: 'forbidden', message: `${e.from}:${e.line} requires ${e.to}: ${rule(e.from, e.to)}` }));
}

// The ratchet: an exception no require needs any more (gone, or the table allows it now) must
// leave the list: 'leave-list' problems, line 0.
function staleExceptionProblems(edges, exceptions) {
  const problems = [];
  for (const x of exceptions) {
    const still = edges.some((e) => e.from === x.from && e.to === x.to);
    if (still && !allowed(x.from, x.to)) continue;
    problems.push({
      file: x.from,
      line: 0,
      kind: 'leave-list',
      message: `${x.from} -> ${x.to} is listed in EXCEPTIONS of scripts/layers.js but ${still ? 'the table allows it now' : 'no such require is left'}: remove it from the list`,
    });
  }
  return problems;
}

// Each require cycle between files: a 'cycle' problem at its first file's require into the cycle.
function cycleProblems(edges) {
  return cycles(edges).map((comp) => {
    const edge = edges.find((e) => e.from === comp[0] && comp.includes(e.to));
    return {
      file: comp[0],
      line: edge ? edge.line : 0,
      kind: 'cycle',
      message: `require cycle between ${comp.join(', ')} (lazy requires included): move what both use into a lower module`,
    };
  });
}

// Module entries (issue #176): each engine module (packages/engine/domains/<name>/) may have one
// typed public entry, its index.js. Once it has one, another module requires the entry only: a
// require of one of its other files from another module is a deep import. The deep imports left
// are counted per pair of modules in DEEP_IMPORTS_FILE (from the root), and a count may only go
// down: a pair over its count fails ('deep-import', naming both files), a pair under it fails until
// the file is lowered ('deep-import-count'), as EXCEPTIONS does.
const DOMAINS_DIR = 'packages/engine/domains';
const DEEP_IMPORTS_FILE = 'scripts/deep-imports.json';

// The module of a source file: its domain folder's name, or its area for a file out of the domains
// (the engine, the service, a front's engine side…); null when no area holds it (tests).
function moduleOf(file) {
  const parts = file.split('/');
  if (file.startsWith(`${DOMAINS_DIR}/`) && parts.length > 4) return parts[3];
  return areaOf(file);
}

// The engine modules: the folders of DOMAINS_DIR, in name order ([] when it is missing).
function domainModules(root) {
  const dir = path.join(root, DOMAINS_DIR);
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
}

// The entry file of a module, or null when the module has none (yet).
function entryOf(root, mod) {
  const rel = `${DOMAINS_DIR}/${mod}/index.js`;
  return fs.existsSync(path.join(root, rel)) ? rel : null;
}

// The requires from one module into another module's internal files: [{ from, to, line, pair }],
// pair 'from-module -> to-module'. withEntry: only the modules that have an entry.
function deepImports(root, edges, { withEntry = true } = {}) {
  const entries = {};
  const entry = (mod) => (mod in entries ? entries[mod] : (entries[mod] = entryOf(root, mod)));
  return edges.flatMap((e) => {
    if (!e.to.startsWith(`${DOMAINS_DIR}/`)) return [];
    const fromMod = moduleOf(e.from);
    const toMod = moduleOf(e.to);
    if (!fromMod || !toMod || fromMod === toMod) return [];
    const target = entry(toMod);
    if (e.to === target || (withEntry && !target)) return [];
    return [{ ...e, pair: `${fromMod} -> ${toMod}` }];
  });
}

// The counted deep imports per pair (DEEP_IMPORTS_FILE), {} when the file is missing.
function readDeepImportCounts(root) {
  const file = path.join(root, DEEP_IMPORTS_FILE);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

// The deep-import rule and its ratchet: 'deep-import' problems for a pair over its count (each of
// its requires, naming both files), 'deep-import-count' (line 0) for a pair under its count.
function deepImportProblems(root, edges, counts) {
  const byPair = {};
  for (const d of deepImports(root, edges)) (byPair[d.pair] ||= []).push(d);
  const problems = [];
  for (const [pair, list] of Object.entries(byPair)) {
    const allowedCount = counts[pair] || 0;
    if (list.length <= allowedCount) continue;
    for (const d of list) {
      problems.push({
        file: d.from,
        line: d.line,
        kind: 'deep-import',
        message: `${d.from}:${d.line} requires ${d.to}, an internal file of another module: require ${entryOf(root, moduleOf(d.to))} instead (${pair}: ${list.length} deep imports, ${allowedCount} counted in ${DEEP_IMPORTS_FILE})`,
      });
    }
  }
  for (const [pair, allowedCount] of Object.entries(counts)) {
    const now = (byPair[pair] || []).length;
    if (now >= allowedCount) continue;
    problems.push({
      file: DEEP_IMPORTS_FILE,
      line: 0,
      kind: 'deep-import-count',
      message: `${pair} has ${now} deep imports but ${DEEP_IMPORTS_FILE} counts ${allowedCount}: lower its count${now ? '' : ' (remove the pair)'}`,
    });
  }
  return problems;
}

// The front modules' layers (#240, step 2 of phase 2 of #172): fronts/modules.json gives each front
// module a layer (0 the models … 4 the screens, 5 the pages; scripts/front-modules.js). A module uses only
// the public globals of the layers below it, and requires only their files; screens (any two modules of
// the same layer) never use each other. Layer 0 is the exception: the dual-load shared models
// (packages/shared/) require each other whatever their module. The page globals a script reads come from
// scripts/dep-map.js globalUseEdges (a name the script declares, a parameter, a destructured name, a
// property or an object key is no use). A use against the layers left would be frozen in FRONT_FROZEN, file
// by file with the reason (empty since #245: app.js split); the list may only shrink: a frozen use no file has any more fails ('leave-list')
// until it leaves the list. How to fix a use: docs/agents/renderer/loading-and-composition.md.
const FRONT_DOC = 'docs/agents/renderer/loading-and-composition.md';
const FRONT_FROZEN = [];

// May a front module of layer `from` use one of layer `to`? Only a lower layer, or layer 0 from layer 0
// (scripts/front-modules.js: the module report and the metrics count the same uses against the layers).
const frontAllowed = (from, to) => require('./front-modules').frontAllowed(from, to);

// The front uses against the layers (requires among `edges`, page globals `found` by scripts/dep-map.js
// globalUseEdges) that FRONT_FROZEN does not list: 'front-layer' problems naming both files, the global and
// both modules; and the frozen entries no use needs any more: 'leave-list'. [] without fronts/modules.json.
function frontLayerProblems(found, edges, frozen) {
  if (!found) return [];
  const { modules, moduleOf } = found;
  const layer = (f) => modules[moduleOf[f]].layer;
  const against = (u) => moduleOf[u.from] && moduleOf[u.to] && moduleOf[u.from] !== moduleOf[u.to] && !frontAllowed(layer(u.from), layer(u.to));
  const uses = [
    ...edges.map((e) => ({ from: e.from, to: e.to, line: e.line, name: null })),
    ...found.edges,
  ].filter(against);
  const sameUse = (x, u) => x.from === u.from && x.to === u.to;
  const isFrozen = (u) => frozen.some((x) => sameUse(x, u) && (u.name === null ? !!x.require : (x.globals || []).includes(u.name)));
  const problems = [];
  for (const u of uses.filter((x) => !isFrozen(x))) {
    const [a, b] = [moduleOf[u.from], moduleOf[u.to]];
    const what = u.name === null ? `requires ${u.to}` : `reads the global ${u.name} of ${u.to}`;
    const why = layer(u.from) === layer(u.to)
      ? `two modules of one layer never use each other${layer(u.from) === 4 ? ' (screens)' : ''}`
      : 'a module uses only the layers below it';
    problems.push({
      file: u.from,
      line: u.line,
      kind: 'front-layer',
      message: `${u.from}:${u.line} ${what}: the front module ${a} (layer ${layer(u.from)}) uses ${b} (layer ${layer(u.to)}), but ${why} (scripts/layers.js; move the shared piece down, register it, or navigate through the frame: ${FRONT_DOC})`,
    });
  }
  for (const x of frozen) {
    const left = [...(x.require ? [null] : []), ...(x.globals || [])].filter((name) => !uses.some((u) => sameUse(x, u) && u.name === name));
    for (const name of left) {
      problems.push({
        file: x.from,
        line: 0,
        kind: 'leave-list',
        message: `${x.from} -> ${x.to} ${name === null ? 'require' : name} is frozen in FRONT_FROZEN of scripts/layers.js but no such use against the layers is left: remove it from the list`,
      });
    }
  }
  return problems;
}

// The front modules' public globals (#246, step 8 of phase 2 of #172): a module with an `entry` in
// fronts/modules.json offers only the globals its entry lists (scripts/front-modules.js readEntry); another
// module reading one it does not offer is a violation. A read the layers already refuse is a 'front-layer'
// problem only; a module without an entry is not checked yet. A read left would be frozen in
// UNOFFERED_FROZEN ({ from, to, globals }: the reading file, the defining file, the names) with the reason
// (empty: each entry offers every global another module read when it was written); the list may only
// shrink: a frozen read no file has any more, or one the entry offers now, fails ('leave-list').
const UNOFFERED_FROZEN = [];

// The reads of a global the defining module's entry does not offer that UNOFFERED_FROZEN does not list:
// 'unoffered-global' problems naming both files, the global, the entry and both modules; and the frozen
// reads no file needs any more: 'leave-list'. [] without fronts/modules.json.
function unofferedProblems(root, found, frozen) {
  if (!found) return [];
  const { modules, moduleOf } = found;
  const entries = require('./front-modules').moduleEntries(root, { modules });
  const layer = (f) => modules[moduleOf[f]].layer;
  const unoffered = (u) => {
    const e = entries[moduleOf[u.to]];
    return !!e && !e.missing && moduleOf[u.from] !== moduleOf[u.to] && frontAllowed(layer(u.from), layer(u.to)) && !e.globals.includes(u.name);
  };
  const reads = found.edges.filter(unoffered);
  const isFrozen = (u) => frozen.some((x) => x.from === u.from && x.to === u.to && (x.globals || []).includes(u.name));
  const problems = [];
  for (const u of reads.filter((x) => !isFrozen(x))) {
    const [a, b] = [moduleOf[u.from], moduleOf[u.to]];
    problems.push({
      file: u.from,
      line: u.line,
      kind: 'unoffered-global',
      message: `${u.from}:${u.line} reads the global ${u.name} of ${u.to}: the front module ${a} uses ${b}, whose entry ${entries[b].file} does not offer it (scripts/layers.js; offer it in the entry with its JSDoc, or keep the piece in ${a}: ${FRONT_DOC})`,
    });
  }
  for (const x of frozen) {
    for (const name of (x.globals || []).filter((n) => !reads.some((u) => u.from === x.from && u.to === x.to && u.name === n))) {
      problems.push({
        file: x.from,
        line: 0,
        kind: 'leave-list',
        message: `${x.from} -> ${x.to} ${name} is frozen in UNOFFERED_FROZEN of scripts/layers.js but no read of it is left unoffered: remove it from the list`,
      });
    }
  }
  return problems;
}

// Problems [{ file, line, kind, message }], kind 'forbidden', 'leave-list', 'cycle', 'deep-import',
// 'deep-import-count', 'front-layer' or 'unoffered-global'; [] when clean.
function checkLayers({ root = ROOT, exceptions = EXCEPTIONS, frozen = FRONT_FROZEN, unoffered = UNOFFERED_FROZEN } = {}) {
  const edges = requireGraph(root);
  const found = require('./dep-map').globalUseEdges(root);
  return [
    ...forbiddenProblems(edges, exceptions),
    ...staleExceptionProblems(edges, exceptions),
    ...cycleProblems(edges),
    ...deepImportProblems(root, edges, readDeepImportCounts(root)),
    ...frontLayerProblems(found, edges, frozen),
    ...unofferedProblems(root, found, unoffered),
  ];
}

// The module map of the suite's `scope: module` (#520, #175): MODULE_MAP_FILE, generated here so the test
// selection and the layer rule share one map. Every engine source file belongs to a module (#528, R1 of the
// modular-monolith spec; checkModuleCoverage): each domain folder is its own module (`domains/<name>/`)
// unless MODULE_PATHS puts it in another one, and MODULE_PATHS gives the engine's other folders theirs (a
// file path wins over its folder's: the longest path wins). A module's own tests are its test folder's
// (packages/engine/test/<module>/, the owner rule of #174); a module without one is tested through its
// consumers' tests.
// → { modules: { <name>: { layer, paths } } }, paths relative to packages/engine; layer: how many other
// areas the module's areas may require (the highest of its paths').
const MODULE_MAP_FILE = 'packages/engine/modules.json';
const ENGINE_DIR = 'packages/engine';

// #179: one module per feature group of the service (packages/engine/service/groups.js GROUPS), named
// `service-<group>`: the group's areas and channel files. The groups are the one list of who is in which.
function serviceGroupPaths() {
  const { GROUPS } = require('@craftorio/engine/service/groups');
  return Object.fromEntries(Object.entries(GROUPS).map(([name, g]) => [`service-${name}`, [
    ...g.areas.map((a) => `service/areas/${a}.js`),
    ...g.channels.map((c) => `service/channels/${c}.js`),
  ].sort()]));
}

// #179: one module per front's engine side inside the engine package (scripts/source-tree.js frontEngineDirs:
// packages/engine/fronts/<id>/), named `front-<id>`
function frontEnginePaths(root = ROOT) {
  const inEngine = `${ENGINE_DIR}/`;
  return Object.fromEntries(frontEngineDirs(root).filter((f) => f.engine.startsWith(inEngine))
    .map((f) => [`front-${f.id}`, [`${f.engine.slice(inEngine.length)}/`]]));
}

// #528: the modules made of more than one domain folder or of the engine's other folders (the modular-monolith
// spec's table: `transport` the server, the control channel and the bin; `run-*` the workflow executor (#179); `checks`
// the suite, check and test-selection steps; `worktree` git worktrees; `insights` usage and analytics). A folder
// or file listed here leaves the module of its own name. Paths relative to packages/engine; one that does not
// exist is left out of the map.
const MODULE_PATHS = {
  checks: [
    'engine/affected-tests.js',
    'engine/build-cache.js',
    'engine/cargo-affected.js',
    'engine/check-findings.js',
    'engine/check-logs.js',
    'engine/check-step.js',
    'engine/check-tools.js',
    'engine/command-missing.js',
    'engine/deps-cache.js',
    'engine/e2e-wide.js',
    'engine/flaky-tests.js',
    'engine/format-only.js',
    'engine/front-module-selection.js',
    'engine/import-graph-worker.js',
    'engine/import-graph.js',
    'engine/json-file.js',
    'engine/measure-step.js',
    'engine/scenarios.js',
    'engine/server-commands.js',
    'engine/suite-command-line.js',
    'engine/suite-environment.js',
    'engine/suite-flaky.js',
    'engine/suite-last-green.js',
    'engine/suite-no-command.js',
    'engine/suite-slot.js',
    'engine/suite-step.js',
    'engine/suite-test-files.js',
    'engine/suite-text.js',
    'engine/test-paths.js',
    'engine/test-reads.js',
    'engine/test-timeouts.js',
  ],
  // #177: the UI review's checks and the text helpers they read, and the secret redaction of the findings,
  // move down to evidence (domains/evidence/ui-review-checks.js re-exports the engine's file); the test and UI
  // file patterns (test-ids.js, a leaf on shared, and project-pages.js on it) too, so project and evidence require nothing of checks for them
  evidence: [
    'domains/mockup/',
    'engine/project-pages.js',
    'engine/redact-baseline.js',
    'engine/source-text.js',
    'engine/test-ids.js',
    'engine/ui-review-checks.js',
  ],
  insights: ['domains/analytics/', 'domains/usage/'],
  // #177: the leaves the base modules share (the app's folder, the simulation switches, the push URL rules,
  // the worker thread client, the child processes' environment and git's safe environment, the machine slot)
  // sit in platform, the lowest of them, so no base module requires upward
  platform: [
    'domains/cli/',
    'domains/machine/',
    'domains/workspace/app-root.js',
    'domains/workspace/legacy-env.js',
    'engine/base-ref.js',
    'engine/blocking.js',
    'engine/child-env.js',
    'engine/engine-git.js',
    'engine/git-head.js',
    'engine/login-path.js',
    'engine/machine-slot.js',
    'engine/manifests.js',
    'engine/push-access.js',
    'engine/read-once.js',
    'engine/run-log.js',
    'engine/run/field-rules.js',
    'engine/simulation.js',
    'engine/task-list.js',
  ],
  // Workspace-local path checks, atomic state writes, and the learnings store built on them.
  'workspace-files': [
    'domains/agents/learnings-inbox.js',
    'domains/machine/platform-paths.js',
  ],
  // #179: each front's engine side (fronts/<id>/: its areas, channels and domains) is its own module, `front-<id>`
  ...frontEnginePaths(),
  // #177: committing a discovery card files and splits the backlog's issues, as the product owner does
  po: ['domains/discovery/discovery-commit.js'],
  project: ['domains/discovery/', 'domains/local/', 'domains/seed/'],
  // #177: the agents' capabilities and the mock provider's plan are the providers' own; #584: their limits too
  providers: ['engine/capabilities.js', 'engine/mock-interview.js', 'engine/mock-plan.js', 'engine/mock-spec.js', 'engine/mock-tasks.js', 'engine/provider-limits.js', 'engine/providers.js', 'engine/turn-account.js'],
  // #177: the push of local work (the base pushed, the issues it closes and the platform left open) is what a
  // release ships (releases.js re-exports it), so project requires no backlog file for it
  releases: ['domains/local/local-push.js'],
  // #177: the base health files the red base's issue and adds its fix item to the roadmap
  roadmap: ['domains/project/base-health.js'],
  // #177: the Night watch's state, log and permissions (a leaf on the runs' step regressions) are the runs' own,
  // so the oracle and the run's occupancy require nothing of night
  run: ['domains/night/night-watch.js'],
  // #179 (step 7 of #172): `run` split by feature. domains/run/ stays the module `run` (the runs' records and
  // reads) and domains/supervisor/ is its own module (`supervisor`). run-base: the engine's leaves the kernel and
  // the steps build on (and any new engine/ file); run-git: the PR, CI, base-branch and commit-message helpers;
  // run-kernel: what executes a workflow (loading, transitions, gates, sessions, turns, costs, limits), which
  // requires no step's file (the steps reach it through run/step-registry.js); run-steps: the machine steps
  // (engine/run/steps.js and what it lists, and any new engine/run/ file).
  'run-base': ['domains/writing/', 'engine/'],
  'run-git': [
    'engine/base-health-store.js',
    'engine/base-update.js',
    'engine/conventional-commits.js',
    'engine/docs-push.js',
    'engine/history-clean.js',
    'engine/issue-labels.js',
    'engine/merge-queue.js',
    'engine/pr-closing.js',
    'engine/pr-watcher.js',
    'engine/probes.js',
    'engine/project-document.js',
  ],
  'run-kernel': [
    'engine/ci-triggers.js',
    'engine/machine-actions.js',
    'engine/refactor-contract.js',
    'engine/run/accounts.js',
    'engine/run/checkout.js',
    'engine/run/closing-issues.js',
    'engine/run/corrections.js',
    'engine/run/context-allowance.js',
    'engine/run/costs.js',
    'engine/run/delegation.js',
    'engine/run/delivered-issues.js',
    'engine/run/delivery-history.js',
    'engine/run/first-agent.js',
    'engine/run/gate-shape.js',
    'engine/run/gates.js',
    'engine/run/human-text.js',
    'engine/run/load.js',
    'engine/run/orchestrator-choice.js',
    'engine/run/outputs.js',
    'engine/run/pr-auto-merge.js',
    'engine/run/pr-conflict.js',
    'engine/run/pr-draft.js',
    'engine/run/pr-evidence.js',
    'engine/run/pr-fix.js',
    'engine/run/pr-footer.js',
    'engine/run/pr-monitor-seed.js',
    'engine/run/pr-template-default.js',
    'engine/run/project-commands.js',
    'engine/run/rebase-guard.js',
    'engine/run/resume.js',
    'engine/run/schema-text.js',
    'engine/run/sessions.js',
    'engine/run/setup.js',
    'engine/run/ship-transition.js',
    'engine/run/start-then.js',
    'engine/run/step-registry.js',
    'engine/run/supervision.js',
    'engine/run/templates.js',
    'engine/run/transitions.js',
    'engine/run/turns.js',
    'engine/run/wait-probe.js',
    'engine/workflow.js',
  ],
  'run-steps': ['engine/record-docs-step.js', 'engine/run/', 'engine/visual-baselines.js'],
  // #179: the service's composition (service/*.js) is `service`; its areas and channels are one module per
  // feature group of service/groups.js (`service-<group>`, serviceGroupPaths)
  service: ['service/'],
  ...serviceGroupPaths(),
  shared: ['../shared/'],
  // #714: suite evidence is parsed by both execution and read-only run analysis.
  'test-output': [
    'engine/agent-test-report.js',
    'engine/output-lines.js',
    'engine/suite-command-parts.js',
    'engine/suite-counts.js',
    'engine/suite-failures.js',
  ],
  // #975: engine-guard.js is the served process's parent: it starts the bin and stops its process tree;
  // #1001: instance-identity.js is the identity it claims and gives to the engine
  transport: [
    'bin/',
    'control/',
    'domains/machine/engine-guard.js',
    'domains/machine/instance-identity.js',
    'server/',
  ],
  // #177: cli-trust.js trusts the workspace's own folders (its layout): a workspace rule, not a platform one
  workspace: ['domains/account/', 'domains/cli/cli-trust.js', 'domains/session/'],
  // #177: the git runner, the closing trailer and the run's owner are what worktrees build on
  worktree: [
    'domains/run/run-owner.js',
    'engine/closing-trailer.js',
    'engine/git-exec.js',
    'engine/pr-review.js',
    'engine/push-refusal.js',
    'engine/worktree.js',
  ],
};

// the area of a map path (relative to packages/engine): a package's, a front's engine side, or its folder's
function areaOfMapPath(p) {
  if (p.startsWith('../')) return PACKAGES[path.posix.join(ENGINE_DIR, p).replace(/\/$/, '')] || null;
  const top = p.split('/')[0];
  if (top === 'fronts') return Object.keys(AREAS).find((a) => a.startsWith('front-engine:')) || 'service';
  return FOLDERS[top] || null;
}

function moduleMap(root = ROOT) {
  const exists = (p) => fs.existsSync(path.join(root, ENGINE_DIR, p));
  const listed = new Set(Object.values(MODULE_PATHS).flat());
  const paths = {};
  for (const name of domainModules(root)) if (!listed.has(`domains/${name}/`)) paths[name] = [`domains/${name}/`];
  for (const [name, list] of Object.entries(MODULE_PATHS)) {
    const found = list.filter(exists);
    if (found.length) paths[name] = [...(paths[name] || []), ...found];
  }
  const layer = (area) => (AREAS[area] ? AREAS[area].may.filter((a) => a !== area).length : 0);
  const modules = Object.entries(paths)
    .map(([name, list]) => [name, { layer: Math.max(...list.map((p) => layer(areaOfMapPath(p)))), paths: [...list].sort() }])
    .sort(([a], [b]) => a.localeCompare(b));
  return { modules: Object.fromEntries(modules) };
}

// #528: the engine's source files (packages/engine/, not its tests, fixtures or features) in no module of
// moduleMap(root), each with the module to pick: the module of the closest parent folder that holds mapped
// files of a single module, else a new module named after its folder. `map`: the map to read (a test's).
// → [{ file, message }]
function checkModuleCoverage(root = ROOT, map = null) {
  if (!fs.existsSync(path.join(root, DOMAINS_DIR))) return [];
  const { modules } = map || moduleMap(root);
  const { moduleLookup } = require('@craftorio/engine/engine/affected-tests');
  const lookup = moduleLookup(modules) || (() => null);
  const files = sourceFiles(root).filter((f) => f.startsWith(`${ENGINE_DIR}/`) && !/(^|\/)fixtures\//.test(f));
  const pick = (file) => {
    const parts = file.slice(ENGINE_DIR.length + 1).split('/').slice(0, -1);
    for (let n = parts.length; n > 0; n -= 1) {
      const dir = `${parts.slice(0, n).join('/')}/`;
      const near = Object.keys(modules).filter((m) => modules[m].paths.some((p) => p.startsWith(dir)));
      if (near.length === 1) return `"${near[0]}", the module of its closest mapped parent folder ${dir}`;
    }
    return `a new module named after ${parts.length ? `its folder ${parts.join('/')}/` : 'the file'}`;
  };
  return files.filter((f) => !lookup(f)).map((file) => ({
    file,
    message: `${file} is in no module of ${MODULE_MAP_FILE}: add its folder to ${pick(file)} in scripts/layers.js MODULE_PATHS, then run node scripts/layers.js --write-map`,
  }));
}

const renderModuleMap = (map) => `${JSON.stringify(map, null, 2)}\n`;

// null when MODULE_MAP_FILE holds moduleMap(root), else what to do (only where packages/engine/domains exists)
function checkModuleMap(root = ROOT) {
  if (!fs.existsSync(path.join(root, DOMAINS_DIR))) return null;
  let have = '';
  try { have = fs.readFileSync(path.join(root, MODULE_MAP_FILE), 'utf8').replace(/\r\n/g, '\n'); } catch { /* missing */ }
  if (have === renderModuleMap(moduleMap(root))) return null;
  return `${MODULE_MAP_FILE} is ${have ? 'not' : 'missing, it should be'} the module map of scripts/layers.js (moduleMap): run node scripts/layers.js --write-map`;
}

// The modules report (--modules): per engine module, its entry, the deep imports into it from other
// modules, and its files with `// @ts-check`; a module is converted when it has an entry, no other
// module deep-imports it and all its files are checked.
function moduleReport(root = ROOT) {
  const edges = requireGraph(root);
  const deep = deepImports(root, edges, { withEntry: false });
  const mods = domainModules(root);
  // lazy: typecheck.js → code-health.js requires this file
  const { findOptedIn } = require('./typecheck');
  const all = sourceFiles(root);
  const optedIn = new Set(findOptedIn({ root }));
  const modules = mods.map((name) => {
    const files = all.filter((f) => f.startsWith(`${DOMAINS_DIR}/${name}/`));
    const checked = files.filter((f) => optedIn.has(f)).length;
    const deepIn = deep.filter((d) => moduleOf(d.to) === name).length;
    const entry = entryOf(root, name);
    return { name, entry, deepIn, files: files.length, checked, converted: !!entry && deepIn === 0 && checked === files.length };
  });
  return { modules, deepImports: deep.length };
}

module.exports = {
  areaOf,
  AREAS,
  checkLayers,
  checkModuleCoverage,
  checkModuleMap,
  DEEP_IMPORTS_FILE,
  domainModules,
  DOMAINS_DIR,
  ENGINE_ROOT_UTILITIES,
  entryOf,
  EXCEPTIONS,
  FOLDERS,
  FRONT_FROZEN,
  MODULE_MAP_FILE,
  MODULE_PATHS,
  moduleMap,
  moduleOf,
  moduleReport,
  PACKAGES,
  renderModuleMap,
  requireGraph,
  UNOFFERED_FROZEN,
};

if (require.main === module) {
  if (process.argv.includes('--write-map')) {
    fs.writeFileSync(path.join(ROOT, MODULE_MAP_FILE), renderModuleMap(moduleMap()));
    console.log(`wrote ${MODULE_MAP_FILE}: ${Object.keys(moduleMap().modules).length} modules`);
    process.exit(0);
  }
  if (process.argv.includes('--modules')) {
    const { modules, deepImports: total } = moduleReport();
    for (const m of modules) {
      console.log(`${m.converted ? 'converted' : m.entry ? 'entry    ' : '         '} ${m.name}: ${m.deepIn} deep imports in, ${m.checked}/${m.files} files with @ts-check`);
    }
    console.log(`${modules.filter((m) => m.converted).length} of ${modules.length} modules converted, ${total} deep imports between modules`);
    process.exit(0);
  }
  const problems = checkLayers();
  for (const p of problems) console.log(`${p.kind}: ${p.message}`);
  if (problems.length) process.exit(1);
  console.log('layers: ok');
}
