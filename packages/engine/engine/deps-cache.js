// Dependencies installed once per lockfile content (#198). Every run used to install its project's
// dependencies several times (developer, test writer, the base check, the builder): tens of
// thousands of files written per install, scanned by the antivirus, with four runs in parallel.
// Now the engine gives each worktree its `node_modules` from a shared cache in the workspace:
//
//   <workspace>/cache/deps/<project>/<key>/node_modules   the installed tree
//                                         /entry.json     written last: the entry is complete
//                                         /links/         one file per worktree that links it
//   <workspace>/cache/deps/<project>/<key>.lock           held while one run installs that key
//
// key = sha256 of the lockfile's content + the package manager and its version + the Node version
// that runs the install + platform and arch (the Electron version of a project is in its lockfile).
// Hit: the worktree's node_modules becomes a link to the entry (a directory junction on Windows, a
// symlink elsewhere), then the project's own lifecycle scripts run there (`prepare` and the
// install ones: what they build is gitignored, so a link alone leaves it missing). Miss: the install runs in the worktree (its own lifecycle scripts see the
// whole project), then node_modules is moved into the cache and linked back. Native modules (an
// Electron app's node-pty) keep working: Node resolves a module through its real path in the entry.
// Safety: one installer per key (a lock file with pid and host; a dead holder's lock is taken over),
// the entry is complete only once entry.json is written, an entry an agent changed through the link
// (a package added: the hidden lockfile changed) or emptied (`npm ci`) is marked unusable and never
// given to a new worktree, and a worktree's link is removed (never followed) before the worktree is.
// A file changed in place (a `.bin` command or a package's code edited through the link, the hidden
// lockfile untouched) changes the entry's tree stamp (treeStamp: every path with its size, times and
// inode, written in entry.json as `tree_sha256`): checked after each step (markIfChanged) and before an
// entry is given to another worktree, a changed or unstamped entry is marked unusable the same way.
// The tools' own caches at the tree's top (STAMP_SKIP) are left out; a project whose lifecycle scripts
// rewrite node_modules on every link gets a fresh install per run (safe, slower).
// The installs and lifecycle scripts get the allowlisted environment (child-env.js childEnv + AGENT_ENV,
// SEC-5), never the app's whole one: a repository's `preinstall` reads no key of the owner's.
// #778: the worktree whose agent changed the entry keeps it (entry.json `changed_by`); the other
// worktrees linking it are relinked to a usable generation of the key at their next check.
// #599: an npm workspaces monorepo is cached too. npm links each workspace package into node_modules
// (`node_modules/@scope/a` → `packages/a`), a link that must point into the worktree that loads it:
// the entry holds the installed tree without those links, and the worktree's node_modules is a real
// folder of links (marked by .deps-cache.json): one per top-level item of the entry's tree (a scope
// holding a workspace package is a folder of links to its hoisted children), a copy of the entry's
// top-level files (the hidden lockfile: a package added through the worktree changes that copy and
// marks the entry unusable) and one absolute link per workspace package, into this worktree. The key
// gains the set of workspace packages (folder and name) and their manifests' dependency fields.
// Each workspace package's own lifecycle scripts run on a hit, as the root's do. Limits: a `.bin`
// command of a workspace package resolves through the entry on Linux/macOS (fine on Windows, whose
// shims go through the worktree's path), and a hoisted package that requires a workspace package
// does not find it. A workspaces glob other than `<folder>/*` or a folder, a nested `node_modules` in
// a workspace package (lockfile keys `<dir>/node_modules/…`) and local `file:`/`link:` dependencies
// keep the project not cached, as yarn and pnpm workspaces are.
// #510: a repository with no lockfile at its root and one independent Node project per subfolder
// (`backend/`, `frontend/`, each with its own lockfile) gets each one installed and linked in its own
// folder, one level down (subprojects), as one result naming each lockfile.
// Not cached yet (documented, agents install as before): yarn/pnpm workspaces and `link:`
// dependencies (their links point into one worktree), and the other languages' lockfiles
// (poetry.lock, uv.lock, requirements*.txt, go.sum, Gemfile.lock): see NOT_CACHED. #575: a Python project
// (the root, else a subfolder) still gets its dependencies, in the checkout's own .venv (python-deps.js, ensureProjectDeps).
// #166: installs run without scripts by default; the packages of an npm lock whose install script the owner
// allowed (ensureDeps' `allowScript`, security/install-scripts.json) are rebuilt with their scripts after
// the install (`npm rebuild <name@version> --ignore-scripts=false`), their name@version in the key's
// `scripts` facet; the ones still not allowed are named in the log. #232: `allowScript` also allows what the
// project's base branch approves (package.json allowScripts, run/checkout.js); the ones still blocked are in
// every keyed result and in entry.json as `scripts_blocked` (the ones that ran: the `scripts` facet).
// #869: a lockfile out of sync with package.json (the frozen install refuses it) is installed again with the install
// that neither enforces nor writes it (deps-install.js installWithFallback): the result is `local` (kept in the
// worktree, never cached: it does not match the lockfile's key) with `fallback`, the command that ran.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { LOCKFILES, lockfileOf } = require('@craftorio/shared/project-toolchains.cjs');
const { killTree, OWN_GROUP, resolveCommand } = require('./providers');
const { samePath: platformSamePath } = require('../domains/machine/platform-paths');
const { lockEntries } = require('../domains/project/lock-entries');
const { subfolders, workspaceFolders } = require('./project-folders');
const { runShim } = require('../domains/machine/shell');
const { childEnv: allowlistedEnv } = require('./child-env');
const { AGENT_ENV } = require('./capabilities');
const { gitSync } = require('./engine-git');
const { ensurePythonDeps, pythonDepsLines } = require('./python-deps'); // #575, pythonDepsLines for checkout.js
// #773: each manager's install and the "installed" rule, shared with the onboarding and the import (re-exported)
const {
  CACHE,
  dependencyInstallCommand,
  installArgs,
  installFailureReason,
  installWithFallback,
  missingDeps,
  missingPackageDeps,
} = require('./deps-install');

const MANAGERS = LOCKFILES.filter(({ manager }) => CACHE[manager]).map((lock) => ({ ...lock, ...CACHE[lock.manager] }));

// Lockfiles of the other language skills: the agents install them as before
const NOT_CACHED = {
  'Gemfile.lock': 'Ruby gems are not cached yet',
  'go.sum': 'Go modules are not cached yet (Go already shares its module cache across checkouts)',
  'poetry.lock': 'Python virtual environments are not cached yet',
  'requirements.txt': 'Python virtual environments are not cached yet',
  'uv.lock': 'Python virtual environments are not cached yet',
};

const INSTALL_TIMEOUT_MS = 20 * 60e3;
// runCommand's kept output (#869): its start (where npm says why it failed) and its end
const OUTPUT_HEAD = 2000;
const OUTPUT_TAIL = 4000;
const LOCK_WAIT_MS = 30 * 60e3;
const LOCK_STALE_MS = 60 * 60e3;
const MAX_AGE_DAYS = 14;
const MAX_BYTES = 20 * 1024 ** 3;

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';
// why an entry is no longer given to new worktrees (entry.json `unusable`)
const EMPTIED = 'emptied through a worktree link';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const fileHash = (f) => { try { return sha256(fs.readFileSync(f)); } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

// The link at `p` → its target, null when `p` is not a link (missing or a real folder)
function linkTarget(p) {
  try {
    if (!fs.lstatSync(p).isSymbolicLink()) return null;
    return path.resolve(path.dirname(p), fs.readlinkSync(p));
  } catch { return null; }
}

function samePath(a, b) {
  const real = (p) => {
    const r = path.resolve(p);
    try { return fs.realpathSync.native(r); } catch { return r; /* missing: as given */ }
  };
  return platformSamePath(real(a), real(b));
}

const LOCAL_DEPS = 'local `file:`/`link:` dependencies (their links point into one worktree)';
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

// #599: the workspace packages the root's `workspaces` names ('<folder>/*' or a folder) → [{ dir, name }]
// sorted by folder, null for a glob this cache does not expand
function listWorkspaces(dir, pkg) {
  const ws = workspaceFolders(dir, pkg);
  if (!ws || ws.unsupported) return null;
  const out = new Map();
  for (const rel of ws.dirs) {
    const name = readJson(path.join(dir, rel, 'package.json'))?.name;
    if (typeof name === 'string' && name) out.set(rel, { dir: rel, name });
  }
  return [...out.values()].sort((a, b) => a.dir.localeCompare(b.dir));
}

// #599: an npm workspaces project → { workspaces } when the cache serves it, else { notCached }
function npmWorkspaces(dir, pkg, text) {
  const list = listWorkspaces(dir, pkg);
  if (!list) return { notCached: 'workspaces globs this cache does not expand (only `<folder>/*` and plain folders)' };
  const manifests = [pkg, ...list.map((w) => readJson(path.join(dir, w.dir, 'package.json')) || {})];
  if (manifests.some((p) => DEP_FIELDS.some((f) => Object.values(p[f] || {}).some((v) => /^(link|file):/.test(String(v)))))) return { notCached: LOCAL_DEPS };
  let packages = null;
  try { packages = JSON.parse(text).packages; } catch { /* unreadable: checked by the install */ }
  if (!packages) return { notCached: 'a workspaces lockfile without its `packages` map (lockfileVersion 1)' };
  const dirs = new Set(list.map((w) => w.dir));
  for (const [k, v] of Object.entries(packages)) {
    if (v?.link && !dirs.has(String(v.resolved || '').replace(/\\/g, '/'))) return { notCached: LOCAL_DEPS };
    if (list.some((w) => k.startsWith(`${w.dir}/node_modules/`))) return { notCached: 'a workspace package with its own node_modules (nested versions stay in one worktree)' };
  }
  return { workspaces: list };
}

/**
 * What the folder installs with: { lockfile, manager, args, sentinel } for a cached package manager
 * (+ workspaces: [{ dir, name }] for an npm workspaces monorepo, #599), { notCached: reason, lockfile }
 * for the rest, null without a lockfile.
 */
function detect(dir) {
  const has = (f) => fs.existsSync(path.join(dir, f));
  const lock = lockfileOf(has);
  if (lock) {
    const cached = CACHE[lock.manager];
    if (!cached) return { notCached: 'Bun dependencies are not cached yet', lockfile: lock.lockfile };
    const m = { ...lock, ...cached };
    const pkg = readJson(path.join(dir, 'package.json')) || {};
    let text = '';
    try { text = fs.readFileSync(path.join(dir, m.lockfile), 'utf8'); } catch { /* unreadable: checked by the install */ }
    if (has('pnpm-workspace.yaml') || (pkg.workspaces && m.manager !== 'npm')) return { notCached: `${m.manager} workspaces are not cached yet (only npm's)`, lockfile: m.lockfile, manager: m.manager };
    if (pkg.workspaces) {
      const ws = npmWorkspaces(dir, pkg, text);
      return ws.notCached ? { notCached: ws.notCached, lockfile: m.lockfile, manager: m.manager } : { ...m, workspaces: ws.workspaces };
    }
    if (/"link":\s*true|\blink:/.test(text)) return { notCached: LOCAL_DEPS, lockfile: m.lockfile, manager: m.manager };
    return { ...m };
  }
  const other = Object.keys(NOT_CACHED).find(has) || (fs.existsSync(dir) && fs.readdirSync(dir).find((f) => /^requirements.*\.txt$/.test(f)));
  return other ? { notCached: NOT_CACHED[other] || NOT_CACHED['requirements.txt'], lockfile: other } : null;
}

/**
 * #510: the folder's independent Node subprojects, one level down (`backend/`, `frontend/`, each with its own
 * lockfile, not a workspaces monorepo): the names of its subfolders (sorted; hidden ones and node_modules left
 * out) with a package manager's lockfile, when the folder itself has no lockfile (`detect` null); else [].
 */
function subprojects(dir) {
  if (!dir || detect(dir)) return [];
  return subfolders(dir, (sub) => !!detect(sub)?.manager);
}

// Runs `cmd args` (a .cmd shim through the shell on Windows) → { code, output, timedOut }; never rejects.
// Its environment: the app's reduced to the allowlist (child-env.js, with a workflow's `passthrough`
// names), the engine's AGENT_ENV, then `env` on top. `output`: its first OUTPUT_HEAD characters, then its last
// OUTPUT_TAIL ones (#869: npm prints why it failed first, then its usage and its log's path).
function runCommand(cmd, args, /** @type {{ cwd?: string, env?: any, timeoutMs?: number, signal?: AbortSignal, passthrough?: string[] }} */ { cwd, env, timeoutMs = INSTALL_TIMEOUT_MS, signal, passthrough = [] } = {}) {
  const exe = resolveCommand(cmd);
  if (!exe) return Promise.resolve({ code: null, output: `${cmd} not found in PATH`, timedOut: false });
  const childEnv = { ...allowlistedEnv(process.env, { passthrough }), ...AGENT_ENV, ...(env || {}) };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve) => {
    let child;
    try {
      child = runShim(exe.file, args, { cwd, env: childEnv, windowsHide: true, ...OWN_GROUP });
    } catch (e) {
      resolve({ code: null, output: e.message, timedOut: false });
      return;
    }
    let head = '';
    let tail = '';
    let cut = false;
    let timedOut = false;
    const keep = (d) => {
      const s = String(d);
      const room = OUTPUT_HEAD - head.length;
      head += s.slice(0, Math.max(0, room));
      const rest = room > 0 ? s.slice(room) : s;
      if (!rest) return;
      tail += rest;
      if (tail.length > OUTPUT_TAIL) { cut = true; tail = tail.slice(-OUTPUT_TAIL); }
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const stop = () => killTree(child);
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    signal?.addEventListener('abort', stop, { once: true });
    const done = (code, err) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      const output = `${head}${cut ? '\n…\n' : ''}${tail}`;
      resolve({ code, output: err ? `${output}${err.message}` : output, timedOut });
    };
    child.on('error', (e) => done(null, e));
    child.on('close', (code) => done(code));
  });
}

// `<manager> --version` and `node --version`, once per process (and per runner, for the tests)
const versionCache = new WeakMap();
async function toolVersion(cmd, run = runCommand) {
  if (!versionCache.has(run)) versionCache.set(run, new Map());
  const known = versionCache.get(run);
  if (!known.has(cmd)) {
    const r = await run(cmd, ['--version'], { timeoutMs: 60e3 });
    known.set(cmd, r.code === 0 ? String(r.output).trim().split(/\r?\n/).pop().replace(/^v/, '') : 'unknown');
  }
  return known.get(cmd);
}

/** The cache key of a lockfile: what changes the installed tree. Same inputs → same key. */
function cacheKey({ lockText, manager, managerVersion, node, platform = process.platform, arch = process.arch, workspaces, scripts }) {
  const facets = {
    lock: sha256(String(lockText)), manager, managerVersion, node, platform, arch,
    ...(workspaces ? { workspaces } : {}), ...(scripts?.length ? { scripts } : {}),
  };
  return { key: sha256(JSON.stringify(facets)).slice(0, 24), facets };
}

// #599: the key's facet of a workspaces project: its packages (folder=name) and a hash of the
// manifests' dependency fields (a package.json out of sync with the lockfile is a new entry, whose
// `npm ci` says so, never a hit on the old tree)
function workspacesFacet(dir, list) {
  const deps = (p) => DEP_FIELDS.map((f) => p?.[f] || {});
  const manifests = ['.', ...list.map((w) => w.dir)].map((rel) => deps(readJson(path.join(dir, rel, 'package.json'))));
  return { packages: list.map((w) => `${w.dir}=${w.name}`), manifests: sha256(JSON.stringify(manifests)).slice(0, 16) };
}

// Folder name of a project in the cache
const projectSlug = (project) => String(project || 'project').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 60) || 'project';

// Entries of a key, oldest first: <key> then <key>.<generation> (made when <key> became unusable)
function keyEntries(projectDir, key) {
  let names = [];
  try { names = fs.readdirSync(projectDir); } catch { return []; }
  return names.filter((n) => n === key || (n.startsWith(`${key}.`) && /^\d+$/.test(n.slice(key.length + 1))))
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .map((n) => path.join(projectDir, n));
}

// entry.json of a complete entry, null when the entry is incomplete (an install that never finished)
const entryMeta = (entry) => readJson(path.join(entry, 'entry.json'));

/** Complete, not marked unusable, and its tree still there (an `npm ci` through a link empties it). */
function entryUsable(entry) {
  const meta = entryMeta(entry);
  if (!meta || meta.unusable) return false;
  // no sentinel: a lockfile without dependencies (nothing to empty)
  return fs.existsSync(path.join(entry, 'node_modules', meta.sentinel || '.'));
}

// The tools' caches at a tree's top level, written through the link by a build (never in the stamp)
const STAMP_SKIP = new Set(['.cache', '.vite', '.vitest']);

/**
 * The stamp of an installed tree: sha256 over every path (sorted, links never followed) with a file's
 * size, mtime, ctime and inode and a link's target. A file edited in place, replaced, added or removed
 * changes it; reading never does.
 */
function treeStamp(root) {
  const h = crypto.createHash('sha256');
  const walk = (dir, rel) => {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { h.update(`! ${rel}\n`); return; }
    list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of list) {
      if (!rel && STAMP_SKIP.has(e.name)) continue;
      const p = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      let st;
      try { st = fs.lstatSync(p); } catch { h.update(`? ${r}\n`); continue; }
      if (st.isSymbolicLink()) {
        let target = '';
        try { target = fs.readlinkSync(p); } catch { /* unreadable: the empty target */ }
        h.update(`l ${r} ${target}\n`);
      } else if (st.isDirectory()) {
        h.update(`d ${r}\n`);
        walk(p, r);
      } else {
        h.update(`f ${r} ${st.size} ${st.mtimeMs} ${st.ctimeMs} ${st.ino}\n`);
      }
    }
  };
  walk(root, '');
  return h.digest('hex');
}

const TREE_CHANGED = 'a file of its tree changed through a worktree link';
const UNSTAMPED = 'made before the tree check (no tree stamp)';

// Why an entry's tree is not the one installed (its stamp differs, or it has none), null when it is
const treeProblem = (entry, meta = entryMeta(entry)) => {
  if (!meta?.tree_sha256) return UNSTAMPED;
  return treeStamp(path.join(entry, 'node_modules')) === meta.tree_sha256 ? null : TREE_CHANGED;
};

// An entry that may be given to a worktree: usable, and its tree the installed one (else marked unusable)
function entryIntact(entry, log = () => {}) {
  if (!entryUsable(entry)) return false;
  const problem = treeProblem(entry);
  if (!problem) return true;
  markUnusable(entry, problem);
  log('warn', `dependency cache: ${path.basename(entry)} is never given to a new worktree: ${problem}`);
  return false;
}

// Marks an entry so no new worktree gets it. #778: `by` (the node_modules it was changed through) is
// recorded as `changed_by`, its worktree folder (never its node_modules: every link resolves to the
// same entry): that worktree keeps the entry, the others are relinked at their next check.
function markUnusable(entry, why, by = null) {
  const meta = entryMeta(entry);
  if (!meta || meta.unusable) return false;
  writeJson(path.join(entry, 'entry.json'), { ...meta, unusable: why, marked_at: new Date().toISOString(), ...(by ? { changed_by: path.dirname(path.resolve(by)) } : {}) });
  return true;
}

// #599: a workspaces worktree's node_modules is a folder of links to one entry, marked by this file
const MARKER = '.deps-cache.json';
const mountedEntry = (nm) => readJson(path.join(nm, MARKER))?.entry || null;

// `nm` gives this entry's tree: a link to its node_modules, or a folder of links to it (#599)
function linksEntry(nm, entry) {
  const target = linkTarget(nm);
  if (target) return samePath(target, path.join(entry, 'node_modules'));
  const mounted = mountedEntry(nm);
  return !!mounted && samePath(mounted, entry);
}

// The links of a folder (and of its @scope folders) unlinked, never followed: what a delete leaves is ours
function unlinkInside(nm) {
  let list = [];
  try { list = fs.readdirSync(nm, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    const p = path.join(nm, e.name);
    if (linkTarget(p)) fs.unlinkSync(p);
    else if (e.isDirectory() && e.name.startsWith('@')) for (const c of fs.readdirSync(p)) if (linkTarget(path.join(p, c))) fs.unlinkSync(path.join(p, c));
  }
}

// One absolute link per workspace package, into this worktree (#599)
function linkWorkspaces(nm, workDir, list) {
  for (const w of list) {
    const link = path.join(nm, ...w.name.split('/'));
    fs.mkdirSync(path.dirname(link), { recursive: true });
    if (linkTarget(link)) fs.unlinkSync(link);
    fs.symlinkSync(path.resolve(workDir, w.dir), link, LINK_TYPE);
  }
}

// npm's links to the installing worktree's packages, taken out of a new entry's tree (#599)
function stripWorkspaces(shared, list) {
  for (const w of list) {
    const p = path.join(shared, ...w.name.split('/'));
    if (linkTarget(p)) fs.unlinkSync(p);
    if (w.name.includes('/')) try { fs.rmdirSync(path.dirname(p)); } catch { /* not empty: the scope has hoisted packages */ }
  }
}

// #599: the worktree's node_modules as a folder of links: the entry's items, its top-level files
// copied (the hidden lockfile), the workspace links, the marker → the number of workspace links
function mountWorkspaces(nm, entry, key, workDir, list) {
  const shared = path.join(entry, 'node_modules');
  const own = new Set(list.map((w) => w.name));
  const place = (rel) => {
    const from = path.join(shared, rel);
    let st;
    try { st = fs.statSync(from); } catch { return; /* a broken link in the tree */ }
    if (st.isDirectory()) fs.symlinkSync(from, path.join(nm, rel), LINK_TYPE);
    else fs.copyFileSync(from, path.join(nm, rel));
  };
  fs.mkdirSync(nm, { recursive: true });
  for (const name of fs.readdirSync(shared)) {
    if (own.has(name)) continue;
    if (name.startsWith('@') && list.some((w) => w.name.startsWith(`${name}/`))) {
      fs.mkdirSync(path.join(nm, name), { recursive: true });
      for (const c of fs.readdirSync(path.join(shared, name))) if (!own.has(`${name}/${c}`)) place(`${name}/${c}`);
    } else place(name);
  }
  linkWorkspaces(nm, workDir, list);
  writeJson(path.join(nm, MARKER), { entry: path.resolve(entry), key, workspaces: list.length });
  return list.length;
}

function touch(entry, nmPath) {
  const meta = entryMeta(entry);
  if (meta) writeJson(path.join(entry, 'entry.json'), { ...meta, last_used: new Date().toISOString() });
  if (!nmPath) return;
  const links = path.join(entry, 'links');
  fs.mkdirSync(links, { recursive: true });
  const id = sha256(path.resolve(nmPath).toLowerCase()).slice(0, 16);
  writeJson(path.join(links, `${id}.json`), { path: path.resolve(nmPath), at: new Date().toISOString() });
}

/** The node_modules folders that link this entry now (stale records are dropped). */
function linkedBy(entry) {
  const dir = path.join(entry, 'links');
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const f of files) {
    const rec = readJson(path.join(dir, f));
    if (rec?.path && linksEntry(rec.path, entry)) out.push(rec.path);
    else try { fs.unlinkSync(path.join(dir, f)); } catch { /* kept for the next look */ }
  }
  return out;
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/**
 * One installer per key across runs and app instances: a lock file created exclusively, holding
 * { pid, host, started }. A lock whose process is gone (same host) or older than staleMs is taken
 * over. Resolves to release(); throws after waitMs or when the signal aborts.
 */
async function acquireLock(file, { waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS, signal, onWait = () => {}, pollMs = 1000 } = {}) {
  const t0 = Date.now();
  let told = false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (;;) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, host: os.hostname(), started: Date.now() }), { flag: 'wx' });
      return () => { try { fs.unlinkSync(file); } catch { /* already gone */ } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const held = readJson(file);
    const stale = !held
      ? Date.now() - (fs.existsSync(file) ? fs.statSync(file).mtimeMs : 0) > 10e3 // unreadable for a while: a half-written lock
      : (held.host === os.hostname() && !pidAlive(held.pid)) || Date.now() - held.started > staleMs;
    if (stale) {
      try { fs.unlinkSync(file); } catch { /* another waiter took it over */ }
      continue;
    }
    if (!told) { onWait(held); told = true; }
    if (signal?.aborted) throw new Error('Cancelled');
    if (Date.now() - t0 > waitMs) throw new Error(`dependency cache: still locked by pid ${held?.pid} after ${Math.round(waitMs / 1000)} s`);
    await sleep(pollMs);
  }
}

// Total size of a folder's files, links not followed
function dirBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of list) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) { try { total += fs.statSync(p).size; } catch { /* gone */ } }
    }
  }
  return total;
}

// fs.renameSync with a few tries: an antivirus scan or an indexer holds a new file for a moment (EBUSY/EPERM)
async function renameRetry(from, to, tries = 5) {
  for (let i = 1; ; i++) {
    try { fs.renameSync(from, to); return; } catch (e) {
      if (i >= tries || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      await sleep(500 * i);
    }
  }
}

// Removes what is at node_modules: a link is unlinked (never followed), a real folder deleted.
function clearNodeModules(nm) {
  let st;
  try { st = fs.lstatSync(nm); } catch { return true; }
  if (st.isSymbolicLink()) { fs.unlinkSync(nm); return true; }
  // #599: a workspaces worktree's folder of links: the links go first, the entry is never entered
  try { unlinkInside(nm); fs.rmSync(nm, { recursive: true, force: true, maxRetries: 3 }); return true; } catch { return false; }
}

const lastLines = (s, n = 3) => String(s || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-n).join(' | ');

// The project's own install scripts, in the order an install runs them: a hit only links
// node_modules, so what they build (gitignored outputs, e.g. a bundle `prepare` writes) is missing
const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'preprepare', 'prepare', 'postprepare'];

// Runs the worktree's lifecycle scripts after a hit → the names that failed (logged, never fatal)
async function runLifecycle(workDir, d, { env, passthrough = [], signal, log, run }) {
  const failed = [];
  // #599: each workspace package's own scripts first (an install runs them for its links), the root's last
  for (const rel of [...(d.workspaces || []).map((w) => w.dir), '.']) {
    const cwd = rel === '.' ? workDir : path.join(workDir, rel);
    const scripts = readJson(path.join(cwd, 'package.json'))?.scripts || {};
    for (const name of LIFECYCLE.filter((n) => typeof scripts[n] === 'string')) {
      // npm: each one once, without its own pre/post (they are in the list)
      const args = d.manager === 'npm' ? ['run', '--ignore-scripts', name] : ['run', name];
      const r = await run(d.manager, args, { cwd, env, passthrough, signal });
      if (r.code !== 0) {
        failed.push(rel === '.' ? name : `${rel}: ${name}`);
        log('warn', `dependency cache: ${d.manager} run ${name} exited ${r.code ?? '?'} in ${cwd}: ${lastLines(r.output)}`);
      }
    }
  }
  return failed;
}

// An entry this folder (`nm`) linked and an agent changed since is marked unusable: a package added
// or removed through the link (its hidden lockfile changed), or the tree emptied by an `npm ci`
function markIfChanged(entry, nm, log) {
  const meta = entryMeta(entry);
  const sentinel = meta?.sentinel && path.join(entry, 'node_modules', meta.sentinel);
  if (!sentinel || meta.unusable) return;
  // #599: a workspaces worktree has its own copy of the hidden lockfile, rewritten by a package added there
  const copy = mountedEntry(nm) && linksEntry(nm, entry) ? path.join(nm, meta.sentinel) : null;
  if (!fs.existsSync(sentinel)) {
    markUnusable(entry, EMPTIED, nm);
    log('warn', `dependency cache: ${path.basename(entry)} was emptied through ${nm}; it is never given to a new worktree`);
  } else if (meta.sentinel_sha256 && [sentinel, copy].some((f) => f && fs.existsSync(f) && fileHash(f) !== meta.sentinel_sha256)) {
    // #778 limit: without workspaces the tree is shared, so the first worktree checked after the
    // change is the one it is attributed to (the engine checks after each agent step: the changer)
    markUnusable(entry, 'changed through a worktree link', nm);
    log('info', `dependency cache: ${path.basename(entry)} was changed through ${nm} (a package added or removed); new worktrees get a fresh install`);
  } else if (treeProblem(entry, meta) === TREE_CHANGED) {
    markUnusable(entry, TREE_CHANGED, nm);
    log('warn', `dependency cache: a file of ${path.basename(entry)} was changed through ${nm}; new worktrees get a fresh install`);
  }
}

// #599: a fresh install's node_modules, moved into `entry`, given back to the worktree: a link to it,
// or for a workspaces project the folder of links (npm's workspace links taken out of the tree first)
// → the number of workspace links (null without workspaces); throws when it cannot
async function moveIntoCache(nm, entry, key, workDir, d) {
  await renameRetry(nm, path.join(entry, 'node_modules'));
  try {
    if (!d.workspaces) { fs.symlinkSync(path.join(entry, 'node_modules'), nm, LINK_TYPE); return null; }
    stripWorkspaces(path.join(entry, 'node_modules'), d.workspaces);
    return mountWorkspaces(nm, entry, key, workDir, d.workspaces);
  } catch (e) {
    if (d.workspaces) clearNodeModules(nm);
    await renameRetry(path.join(entry, 'node_modules'), nm).catch(() => {});
    if (d.workspaces) try { linkWorkspaces(nm, workDir, d.workspaces); } catch { /* the agents install */ }
    e.linking = true;
    throw e;
  }
}

/**
 * Gives `workDir` its dependencies from the cache (install once per key). Idempotent: a worktree
 * already linked to a usable entry of its current key costs a lockfile hash. `previous`: the last
 * result for this folder; its entry is marked unusable when an agent changed it through the link.
 * @returns {Promise<object>} { status, lockfile, manager, key, entry, seconds, reason, waited,
 *   workspace_links (#599, a workspaces project: its workspace links in this worktree, made again on a hit or a miss) }
 *   status: none (no lockfile) · not_cached · linked (already) · hit · miss (installed now) ·
 *   local (installed in the worktree, could not go to the cache) · failed (the install failed)
 */
// The project's .gitignore usually has `node_modules/`, which matches a folder but not the link the
// cache puts there: git then reported `?? node_modules`, the test writer's leftover check stopped at its
// gate on every round (`commitLeftoverTests`) and an agent's `git add -A` would commit the link.
// `node_modules` (no slash) goes into the repository's own exclude file (`git rev-parse --git-path
// info/exclude`: the app's clone, shared by its worktrees; never the project's tracked files), once.
// #575: `name` .venv for a Python project's virtual environment (python-deps.js)
const DEPS_EXCLUDE = 'node_modules';
const EXCLUDE_WHY = {
  [DEPS_EXCLUDE]: 'the dependency cache links node_modules into each worktree (a link: "node_modules/" does not match it)',
  '.venv': 'each checkout installs its Python dependencies in its own .venv',
};
function excludeDepsLink(workDir, log = () => {}, name = DEPS_EXCLUDE) {
  try {
    const rel = gitSync(workDir, ['rev-parse', '--git-path', 'info/exclude'], { timeout: 10000 }).trim();
    if (!rel) return false;
    const file = path.resolve(workDir, rel);
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (text.split(/\r?\n/).some((l) => l.trim() === name || l.trim() === '/' + name)) return false;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, (text && !text.endsWith('\n') ? '\n' : '') + '# Craftorio: ' + (EXCLUDE_WHY[name] || 'installed dependencies') + '\n' + name + '\n');
    return true;
  } catch (e) {
    if (e && e.status !== undefined) return false; // not a git repository
    log('warn', 'dependency cache: could not add ' + name + ' to the repository\'s exclude file (' + (e && e.message) + '); git may list it as untracked');
    return false;
  }
}

// #166: an npm lock's packages with an install script, split into the ones the owner allowed (`allowScript(name,
// version)` with the real package name, as the dependency gate allows it) and the others; `allowed` holds what
// `npm rebuild` takes (the installed folder name: an alias's), `blocked` the real name@version; none for another
// manager or when the scripts run anyway. The lock is read by domains/project/lock-entries.js (one reader, the dependency guard's too).
function installScripts(d, lockText, ignoreScripts, allowScript) {
  if (!ignoreScripts || d.manager !== 'npm' || typeof allowScript !== 'function') return { allowed: [], blocked: [] };
  let packages = {};
  try { packages = JSON.parse(String(lockText))?.packages || {}; } catch { /* not JSON: nothing to rebuild */ }
  const allowed = new Set();
  const blocked = new Set();
  for (const e of lockEntries(packages)) {
    if (!e.hasInstallScript) continue;
    if (allowScript(e.name, e.version)) allowed.add(`${e.folder}@${e.version}`);
    else blocked.add(`${e.name}@${e.version}`);
  }
  return { allowed: [...allowed].sort(), blocked: [...blocked].sort() };
}

// #166: after the install without scripts, the allowed install scripts run (`npm rebuild`) → null, or the reason
// it failed (exited non-zero, stopped, timed out: the entry is not cached under a key that says they ran); the
// others are named in the log with the way to allow one (the dependency gate only opens for a package the run's
// diff adds or changes)
async function runAllowedScripts(workDir, scripts, { env, passthrough = [], signal, log, run }) {
  if (scripts.allowed.length) {
    log('info', `dependency cache: running the allowed install scripts of ${scripts.allowed.join(', ')}`);
    const rb = await run('npm', ['rebuild', ...scripts.allowed, '--ignore-scripts=false'], { cwd: workDir, env, passthrough, signal });
    if (rb.code !== 0) {
      const why = rb.timedOut ? 'timed out' : rb.code == null ? 'was stopped' : `exited ${rb.code}`;
      return `npm rebuild of the allowed install scripts ${why}: ${lastLines(rb.output)}`;
    }
  }
  if (!scripts.blocked.length) return null;
  const more = scripts.blocked.length > 10 ? `, +${scripts.blocked.length - 10} more` : '';
  log('warn', `dependency cache: installed without the install scripts of ${scripts.blocked.slice(0, 10).join(', ')}${more}. `
    + 'A package the change adds or updates stops at the dependency gate; to run the script of one the project already had, '
    + 'approve "<name>@<version>": true in the base branch\'s package.json "allowScripts", add it under "allowed" in the workspace\'s security/install-scripts.json, or turn off the project\'s "Install dependencies without running their scripts"');
  return null;
}

// #510: the most telling status first (a subproject that failed or is not cached says what the run lacks)
const SUBPROJECT_STATUS = ['failed', 'local', 'not_cached', 'miss', 'hit', 'linked'];

// #510: ensureDeps of each subproject of `opts.workDir` (subprojects()) in its own folder, one after the other,
// as one result: the most telling status, `lockfile` naming each one (`backend/package-lock.json, …`), `key` the
// keys joined (an unchanged set reads as linked again), `entry` set when every subproject has one, the blocked
// scripts of all, and `subprojects`: each one's own result with its `dir` (the `previous` of its next call);
// { status: 'none' } without a subproject
async function ensureSubprojects(opts) {
  const subs = subprojects(opts.workDir);
  if (!subs.length) return { status: 'none' };
  const t0 = Date.now();
  const results = [];
  for (const dir of subs) {
    const previous = (opts.previous?.subprojects || []).find((s) => s.dir === dir) || null;
    const r = await ensureDeps({ ...opts, workDir: path.join(opts.workDir, dir), previous });
    results.push({ ...r, dir });
  }
  const managers = [...new Set(results.map((r) => r.manager).filter(Boolean))];
  const failed = results.filter((r) => r.reason && ['failed', 'local', 'not_cached'].includes(r.status));
  return {
    status: SUBPROJECT_STATUS.find((s) => results.some((r) => r.status === s)) || results[0].status,
    lockfile: results.map((r) => `${r.dir}/${r.lockfile}`).join(', '),
    manager: managers.join(', ') || null,
    key: results.map((r) => r.key || '-').join('+'),
    entry: results.every((r) => r.entry) ? results[0].entry : null,
    seconds: (Date.now() - t0) / 1000,
    ...(failed.length ? { reason: failed.map((r) => `${r.dir}: ${r.reason}`).join('; ') } : {}),
    scripts_blocked: [...new Set(results.flatMap((r) => r.scripts_blocked || []))].sort(),
    subprojects: results,
  };
}

// #575: Node's dependencies (ensureDeps), then the Python projects' own .venv (python-deps.js): a Python-only
// folder's result is the Python one (status local / linked / failed, manager pip); next to a Node project it is in
// `python`, a failed install said in the log (the suite then says which modules are missing). Exported as ensureDeps.
async function ensureProjectDeps(opts) {
  const node = await ensureDeps(opts);
  const previous = opts.previous?.manager === 'pip' ? opts.previous : opts.previous?.python;
  const log = opts.log || (() => {});
  const py = opts.workDir && fs.existsSync(opts.workDir) ? await ensurePythonDeps({
    workDir: opts.workDir, run: opts.run || runCommand, env: opts.env, passthrough: opts.passthrough, signal: opts.signal, previous, log,
    exclude: (name) => excludeDepsLink(opts.workDir, log, name),
  }) : null;
  if (!py) return node;
  if (node.status === 'none' || (node.status === 'not_cached' && !node.manager)) return py;
  // the same Node and Python results as before: `previous` itself, so the run says nothing again (checkout.js prepareDeps)
  const samePy = py === previous || (py.status === 'linked' && previous?.status !== 'failed' && py.key === previous?.key);
  if (opts.previous && node === opts.previous && samePy) return opts.previous;
  if (py.status === 'failed' && py !== previous) log('warn', `python dependencies (${py.lockfile}): not ready: ${py.reason}`);
  return { ...node, python: py };
}

/**
 * ensureDeps' install of a cache miss in the worktree, then the allowed install scripts (#166, once per entry: the key
 * carries them) → null when node_modules may go into the cache, else why it stays out: { status: 'failed', reason } or
 * { status: 'local', reason }. #869: a lockfile out of sync with package.json falls back to the install that does not
 * write it (deps-install.js installWithFallback); what it installed does not match the lockfile's key: kept in the
 * worktree (`local`, with `fallback`), never cached.
 * @param {{ manager: string, lockfile: string, args: string[] }} d
 * @param {{ workDir: string, ignoreScripts: boolean, scripts: any, env: any, passthrough: string[], signal?: AbortSignal, log: Function, run: typeof runCommand }} o
 */
async function installInWorktree(d, { workDir, ignoreScripts, scripts, env, passthrough, signal, log, run }) {
  const args = installArgs(d, ignoreScripts);
  const r = await installWithFallback(run, { manager: d.manager, args, lockfile: d.lockfile, ignoreScripts }, { cwd: workDir, env, passthrough, signal });
  const fallback = r.fallback ? { fallback: r.fallback } : {};
  if (r.fallback) log('warn', `dependency cache: ${r.outOfSync}; installing with ${r.fallback} (the lockfile is not written)`);
  if (r.code !== 0) {
    const reason = r.timedOut ? 'the install timed out' : `${r.fallback || `${d.manager} ${d.args[0]}`} exited ${r.code ?? '?'}: ${r.reason}`;
    return { status: 'failed', reason, ...fallback };
  }
  const rebuildFailed = await runAllowedScripts(workDir, scripts, { env, passthrough, signal, log, run });
  if (r.fallback) return { status: 'local', ...fallback, reason: `${r.outOfSync}: installed in the worktree with ${r.fallback}, not cached${rebuildFailed ? `; ${rebuildFailed}` : ''}` };
  if (!rebuildFailed) return null;
  log('warn', `dependency cache: ${rebuildFailed}; kept in the worktree, not cached`);
  return { status: 'local', reason: `installed in the worktree; ${rebuildFailed}` };
}

async function ensureDeps({ workDir, cacheDir, project, env, signal, previous = null, log = () => {}, run = runCommand, waitMs = LOCK_WAIT_MS, ignoreScripts = true, allowScript = /** @type {((name: string, version: string) => boolean) | null} */ (null), passthrough = [] }) {
  const t0 = Date.now();
  const d = workDir && fs.existsSync(workDir) ? detect(workDir) : null;
  // #510: no lockfile at the root: each subproject's own (backend/, frontend/) is installed in its folder
  if (!d) return ensureSubprojects({ workDir, cacheDir, project, env, signal, previous, log, run, waitMs, ignoreScripts, allowScript, passthrough });
  if (d.notCached) return { status: 'not_cached', lockfile: d.lockfile, manager: d.manager || null, reason: d.notCached };
  const base = { lockfile: d.lockfile, manager: d.manager };
  const nm = path.join(workDir, 'node_modules');

  if (previous?.entry && fs.existsSync(previous.entry)) markIfChanged(previous.entry, nm, log);

  let lockText;
  try { lockText = fs.readFileSync(path.join(workDir, d.lockfile)); } catch (e) { return { status: 'failed', ...base, reason: `cannot read ${d.lockfile}: ${e.message}` }; }
  const [managerVersion, node] = [await toolVersion(d.manager, run), await toolVersion('node', run)];
  const workspaces = d.workspaces ? workspacesFacet(workDir, d.workspaces) : undefined;
  const scripts = installScripts(d, lockText, ignoreScripts, allowScript);
  // #232: every keyed result names the install scripts that did not run (a hit of the entry too)
  base.scripts_blocked = scripts.blocked;
  const { key, facets } = cacheKey({ lockText, manager: d.manager, managerVersion, node, workspaces, scripts: scripts.allowed });
  // the same lockfile already failed, or stayed in the worktree: not retried until it changes
  if (previous?.key === key && ['failed', 'local'].includes(previous.status)) return previous;
  const projectDir = path.join(cacheDir, projectSlug(project));
  const usable = () => keyEntries(projectDir, key).find((e) => entryIntact(e, log));

  const link = async (entry, status, extra = {}) => {
    excludeDepsLink(workDir, log); // the link the cache makes: the worktree's git never sees it
    if (linksEntry(nm, entry)) {
      touch(entry, nm);
      return {
        status: status === 'hit' ? 'linked' : status, ...base, key, entry, seconds: (Date.now() - t0) / 1000, ...extra,
        ...(d.workspaces ? { workspace_links: d.workspaces.length } : {}),
      };
    }
    if (!clearNodeModules(nm)) return null; // a real folder locked by a program: left alone
    // #599: a workspaces project gets a folder of links with its own workspace links
    let links = null;
    if (d.workspaces) links = mountWorkspaces(nm, entry, key, workDir, d.workspaces);
    else fs.symlinkSync(path.join(entry, 'node_modules'), nm, LINK_TYPE);
    touch(entry, nm);
    // #472: the project's "install without scripts" setting runs none of its lifecycle scripts
    const failed = ignoreScripts ? [] : await runLifecycle(workDir, d, { env, passthrough, signal, log, run });
    return {
      status, ...base, key, entry, seconds: (Date.now() - t0) / 1000, ...extra,
      ...(links != null ? { workspace_links: links } : {}), ...(failed.length ? { scripts_failed: failed } : {}),
    };
  };

  // this folder's own entry, changed by its agent (a package added without a lockfile change):
  // it keeps it; only an emptied one is replaced. #778: an entry another worktree changed (its
  // `changed_by` is not this folder) is left: this folder is relinked to a usable generation of the
  // key, installed when none exists. An entry marked before #778 (no `changed_by`) is kept, as before.
  const own = previous?.entry && previous.key === key && entryMeta(previous.entry);
  const changedElsewhere = own?.unusable && own.changed_by && !samePath(own.changed_by, workDir);
  if (own && own.unusable !== EMPTIED && !changedElsewhere && linksEntry(nm, previous.entry)) {
    touch(previous.entry, nm);
    excludeDepsLink(workDir, log);
    return { ...previous, status: 'linked', scripts_blocked: scripts.blocked, seconds: (Date.now() - t0) / 1000 };
  }
  const relinked = changedElsewhere && linksEntry(nm, previous.entry)
    ? { reason: `${path.basename(previous.entry)} was changed through ${own.changed_by} (${own.unusable}); relinked to a usable generation of ${key}` }
    : {};

  let entry = usable();
  if (entry) return (await link(entry, 'hit', relinked)) || { status: 'local', ...base, key, reason: `${nm} is a folder in use: kept` };

  let waited = false;
  const release = await acquireLock(path.join(projectDir, `${key}.lock`), {
    waitMs, signal,
    onWait: (held) => { waited = true; log('info', `dependency cache: another run is installing ${key} (pid ${held?.pid}); waiting`); },
  });
  try {
    entry = usable(); // installed by the run we waited for
    if (entry) return (await link(entry, 'hit', { waited, ...relinked })) || { status: 'local', ...base, key, reason: `${nm} is a folder in use: kept` };

    // an incomplete entry (no entry.json: a crash or a cancel) is ours to replace; an unusable
    // one may still be linked by other worktrees: the new install gets the next generation
    const entries = keyEntries(projectDir, key);
    for (const e of entries) if (!entryMeta(e)) fs.rmSync(e, { recursive: true, force: true, maxRetries: 3 });
    const taken = keyEntries(projectDir, key);
    entry = taken.length ? path.join(projectDir, `${key}.${Date.now()}`) : path.join(projectDir, key);

    if (!clearNodeModules(nm)) return { status: 'failed', ...base, key, reason: `${nm} is in use by a program and could not be replaced` };
    log('info', `dependency cache: installing ${d.lockfile} (${d.manager} ${installArgs(d, ignoreScripts).join(' ')}) for key ${key}`);
    const stopped = await installInWorktree(d, { workDir, ignoreScripts, scripts, env, passthrough, signal, log, run });
    if (stopped) return { ...base, key, ...stopped, seconds: (Date.now() - t0) / 1000 };
    // into the cache: node_modules moves (same volume: a rename), entry.json is written last; a
    // lockfile without dependencies may leave no node_modules: an empty one is cached
    fs.mkdirSync(nm, { recursive: true });
    const sentinel = fs.existsSync(path.join(nm, d.sentinel)) ? d.sentinel : null;
    fs.mkdirSync(entry, { recursive: true });
    let links;
    try {
      links = await moveIntoCache(nm, entry, key, workDir, d);
    } catch (e) {
      fs.rmSync(entry, { recursive: true, force: true, maxRetries: 3 });
      return { status: 'local', ...base, key, reason: `installed in the worktree; could not ${e.linking ? 'link the cache' : 'move it into the cache'} (${e.code || e.message})`, seconds: (Date.now() - t0) / 1000 };
    }
    const seconds = (Date.now() - t0) / 1000;
    const now = new Date().toISOString();
    writeJson(path.join(entry, 'entry.json'), {
      key, ...facets, scripts_blocked: scripts.blocked, lockfile: d.lockfile, project: projectSlug(project), sentinel,
      sentinel_sha256: sentinel ? fileHash(path.join(entry, 'node_modules', sentinel)) : null,
      tree_sha256: treeStamp(path.join(entry, 'node_modules')),
      bytes: dirBytes(path.join(entry, 'node_modules')), install_seconds: seconds, created_at: now, last_used: now,
    });
    touch(entry, nm);
    excludeDepsLink(workDir, log);
    return { status: 'miss', ...base, key, entry, seconds, waited, ...relinked, ...(links != null ? { workspace_links: links } : {}) };
  } finally {
    release();
  }
}

/**
 * Removes the dependency links under a worktree (its root and subfolders up to `depth`) before the
 * worktree is deleted, so no recursive delete ever follows one into the cache.
 */
function unlinkDeps(dir, depth = 2) {
  const removed = [];
  const walk = (d, level) => {
    const nm = path.join(d, 'node_modules');
    if (linkTarget(nm)) { try { fs.unlinkSync(nm); removed.push(nm); } catch { /* in use */ } }
    // #599: a workspaces worktree's folder of links: its links unlinked, then the folder removed
    else if (mountedEntry(nm) && clearNodeModules(nm)) removed.push(nm);
    if (level >= depth) return;
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') walk(path.join(d, e.name), level + 1);
  };
  walk(dir, 0);
  return removed;
}

// Every entry of the cache: { dir, project, key, meta, linked, bytes, lastUsed, locked }
function listEntries(cacheDir) {
  const out = [];
  let projects = [];
  try { projects = fs.readdirSync(cacheDir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { return []; }
  for (const p of projects) {
    const projectDir = path.join(cacheDir, p.name);
    for (const e of fs.readdirSync(projectDir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const dir = path.join(projectDir, e.name);
      const meta = entryMeta(dir);
      const key = e.name.split('.')[0];
      let mtime = 0;
      try { mtime = fs.statSync(dir).mtimeMs; } catch { /* gone */ }
      out.push({
        dir, project: p.name, key, meta, linked: linkedBy(dir), bytes: meta?.bytes || 0,
        lastUsed: meta?.last_used ? Date.parse(meta.last_used) : mtime, locked: fs.existsSync(path.join(projectDir, `${key}.lock`)),
      });
    }
  }
  return out;
}

/** Size of the cache for Settings: { dir, entries, bytes, linked } */
function cacheInfo(cacheDir) {
  const list = listEntries(cacheDir);
  return { dir: cacheDir, entries: list.length, bytes: list.reduce((a, e) => a + e.bytes, 0), linked: list.filter((e) => e.linked.length).length };
}

/**
 * Removes the entries no worktree links and no install holds: unusable or incomplete ones (an
 * incomplete one after a day), those not used for maxAgeDays, then the least recently used until
 * the cache is under maxBytes. maxAgeDays 0: every unlinked entry (Settings › Clear dependency cache).
 * A folder still locked by a program (EBUSY) stays for the next time.
 * @returns {{ removed: string[], freedBytes: number, kept: number }}
 */
function pruneDepsCache({ cacheDir, maxAgeDays = MAX_AGE_DAYS, maxBytes = MAX_BYTES, now = Date.now(), log = () => {} }) {
  const list = listEntries(cacheDir);
  const removed = [];
  let freed = 0;
  const drop = (e, why) => {
    try { fs.rmSync(e.dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* in use */ }
    if (fs.existsSync(e.dir)) return false;
    removed.push(e.dir);
    freed += e.bytes;
    log('info', `dependency cache: removed ${e.project}/${path.basename(e.dir)} (${why})`);
    return true;
  };
  const free = list.filter((e) => !e.linked.length && !e.locked);
  const left = [];
  for (const e of free) {
    const age = now - e.lastUsed;
    if (!e.meta) { if (maxAgeDays === 0 || age > 864e5) drop(e, 'incomplete'); else left.push(e); }
    else if (e.meta.unusable) drop(e, e.meta.unusable);
    else if (age >= maxAgeDays * 864e5) drop(e, maxAgeDays ? `not used for ${maxAgeDays} days` : 'cleared');
    else left.push(e);
  }
  let total = list.filter((e) => !removed.includes(e.dir)).reduce((a, e) => a + e.bytes, 0);
  for (const e of left.filter((x) => x.meta).sort((a, b) => a.lastUsed - b.lastUsed)) {
    if (total <= maxBytes) break;
    if (drop(e, 'over the size cap')) total -= e.bytes;
  }
  return { removed, freedBytes: freed, kept: list.length - removed.length };
}

module.exports = {
  acquireLock,
  cacheInfo,
  cacheKey,
  clearNodeModules,
  dependencyInstallCommand,
  detect,
  dirBytes,
  ensureDeps: ensureProjectDeps,
  entryUsable,
  excludeDepsLink,
  installArgs,
  installFailureReason,
  installWithFallback,
  keyEntries,
  linkedBy,
  linkTarget,
  listEntries,
  MANAGERS,
  markUnusable,
  MAX_AGE_DAYS,
  MAX_BYTES,
  missingDeps,
  missingPackageDeps,
  NOT_CACHED,
  projectSlug,
  pruneDepsCache,
  pythonDepsLines,
  runCommand,
  subprojects,
  treeStamp,
  unlinkDeps,
};
