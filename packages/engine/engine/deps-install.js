// @ts-check
// A Node project's dependency install and whether it ran (#773), one rule for every reader:
// - CACHE: the install of each package manager the dependency cache (deps-cache.js) serves, and the file it writes at
//   the end of an install in node_modules (its sentinel);
// - installArgs(d, ignoreScripts): an install's args with `--ignore-scripts` under the project's setting (#472);
// - dependencyInstallCommand(manager, { lockfile, ignoreScripts }): the command that installs a folder's dependencies,
//   the cache's own with a lockfile, `<manager> install` without one (the onboarding's offer, the import's list of
//   missing tools, rule_check's message);
// - depsInstalled(has, manager): whether that manager installed them;
// - missingDeps(dir) (#30, rule_check: a cached manager's lockfile) and missingPackageDeps(dir) (#773, the onboarding:
//   any package.json, with or without a lockfile): a folder whose dependencies were never installed;
// - #869: a lockfile out of sync with package.json (common in real projects) still installs: outOfSyncLock(manager,
//   output) reads the frozen install's failure, unfrozenArgs(manager, ignoreScripts) is the install that neither
//   enforces nor writes the lock (npm install --no-package-lock, pnpm --no-lockfile, yarn --pure-lockfile, bun
//   --no-save), installWithFallback(run, …) runs one then the other (the import's button, ensureDeps, the base
//   check); installFailureReason(output) is the line that says why an install failed (npm's reason, never its
//   "A complete log of this run can be found in" line). With several lockfiles, missingPackageDeps takes the most
//   recent one whose manager is installed (lockfileOf's opts) and names the ones it passed over (`skipped`).
// deps-cache.js re-exports them.

const fs = require('fs');
const path = require('path');
const { lockfileOf } = require('@craftorio/shared/project-toolchains.cjs');
const { gitLogSync } = require('./engine-git');

/** @type {Record<string, { args: string[], sentinel: string }>} */
const CACHE = {
  npm: { args: ['ci', '--no-audit', '--no-fund'], sentinel: '.package-lock.json' },
  pnpm: { args: ['install', '--frozen-lockfile'], sentinel: '.modules.yaml' },
  yarn: { args: ['install', '--frozen-lockfile'], sentinel: '.yarn-integrity' },
};
// bun's install by its lockfile (bun is not cached: not in CACHE)
const BUN = { args: ['install', '--frozen-lockfile'] };

/**
 * The install's args (deps-cache.js `detect`'s): with `--ignore-scripts` under the project's setting (#472), on by
 * default since #166 (ensureDeps' ignoreScripts; `false` is the project's explicit opt-out)
 * @param {{ args: string[] }} d
 * @param {boolean} ignoreScripts
 */
const installArgs = (d, ignoreScripts) => (ignoreScripts ? [...d.args, '--ignore-scripts'] : d.args);

/**
 * #773: the command that installs a Node project's dependencies in its folder: with its lockfile, the cache's own
 * install (CACHE: `npm ci --no-audit --no-fund`, pnpm / yarn `install --frozen-lockfile`; bun the same), without one
 * `<manager> install`; an unknown manager is npm. `--ignore-scripts` by installArgs' rule.
 * @param {string} manager
 * @param {{ lockfile?: string | null, ignoreScripts?: boolean }} [opts]
 */
function dependencyInstallCommand(manager, { lockfile = null, ignoreScripts = true } = {}) {
  const name = (CACHE[manager] || manager === 'bun') ? manager : 'npm';
  const d = lockfile ? (CACHE[name] || BUN) : { args: ['install'] };
  return [name, ...installArgs(d, ignoreScripts)].join(' ');
}

// #869: each manager's frozen install failing because the lock does not match package.json (npm EUSAGE "… are in
// sync", pnpm ERR_PNPM_OUTDATED_LOCKFILE, yarn 1 and 2+, bun), and the install that then runs: it resolves what
// the lock misses and neither enforces nor writes the lock (the project's copy stays unchanged)
/** @type {Record<string, RegExp>} */
const OUT_OF_SYNC = {
  npm: /can only install packages when your package\.json and [\s\S]*?are in sync/,
  pnpm: /ERR_PNPM_OUTDATED_LOCKFILE/,
  yarn: /Your lockfile needs to be updated, but yarn was run with `--frozen-lockfile`|YN0028|lockfile would have been modified by this install/,
  bun: /lockfile had changes, but lockfile is frozen/,
};
/** @type {Record<string, string[]>} */
const UNFROZEN = {
  npm: ['install', '--no-package-lock', '--no-audit', '--no-fund'],
  pnpm: ['install', '--no-frozen-lockfile', '--no-lockfile'],
  yarn: ['install', '--pure-lockfile'],
  bun: ['install', '--no-save'],
};

/**
 * #869: whether a frozen install's output says the lock is out of sync with package.json.
 * @param {string} manager @param {string | null | undefined} output
 */
const outOfSyncLock = (manager, output) => !!OUT_OF_SYNC[manager]?.test(String(output || ''));

/**
 * #869: the install that runs when the lock is out of sync (UNFROZEN), `--ignore-scripts` by installArgs' rule; null
 * for an unknown manager.
 * @param {string} manager @param {boolean} ignoreScripts
 */
const unfrozenArgs = (manager, ignoreScripts) => (UNFROZEN[manager] ? installArgs({ args: UNFROZEN[manager] }, ignoreScripts) : null);

// lines of an install's output that never say why it failed
const NOISE = [
  /A complete log of this run can be found in/i,
  /^Run "npm help/,
  /^code E[A-Z0-9_]+$/,
  /^errno /,
  /^syscall \w+$/,
  /^path \S/,
  /^Note that in CI environments/i,
  /^info Visit https?:/,
  /^\[\d+\/\d+\]/,
  /^yarn install v/,
  /^Usage:$/,
  /^(?:\.{3}|…)$/,
];
const ERROR_LINE = /^\s*(?:npm (?:error|ERR!)|error\b|ERR_PNPM_|ERROR\b|YN\d{4}| ?ERR_)/i;
const PREFIX = /^\s*(?:npm (?:error|ERR!)|error:?)\s*/i;

/**
 * #869: the line that says why an install failed (`output`: its stdout and stderr): for npm's out-of-sync lock "package.json
 * and package-lock.json are out of sync: missing @types/js-yaml@4.0.9", else the first error line (prefix and
 * npm's "code E…" left out), else the last line; never npm's "A complete log of this run can be found in" line.
 * @param {string | null | undefined} output
 * @param {{ lockfile?: string | null }} [opts]
 */
function installFailureReason(output, { lockfile = null } = {}) {
  const text = String(output || '');
  const raw = text.split(/\r?\n/).filter((l) => l.trim());
  const clean = (/** @type {string} */ l) => l.replace(PREFIX, '').replace(/\s+/g, ' ').trim();
  const useful = (/** @type {string} */ l) => !!clean(l) && !NOISE.some((re) => re.test(clean(l)));
  if (OUT_OF_SYNC.npm.test(text)) {
    const what = raw.map(clean).map((l) => {
      const missing = /^Missing: (.+?) from lock file$/.exec(l);
      return missing ? `missing ${missing[1]}` : /^Invalid: (.+)$/.exec(l)?.[1] || null;
    }).filter(Boolean);
    const lock = lockfile || /package\.json and (npm-shrinkwrap\.json|package-lock\.json)/.exec(text)?.[1] || 'package-lock.json';
    return `package.json and ${lock} are out of sync${what.length ? `: ${[...new Set(what)].join(', ')}` : ''}`;
  }
  const line = raw.find((l) => ERROR_LINE.test(l) && useful(l)) || [...raw].reverse().find(useful);
  return line ? clean(line) : '';
}

/**
 * #869: a lockfile's install through `run(manager, args, opts)` (deps-cache.js runCommand's shape: { code, output,
 * timedOut }): the frozen one (`args`); when it fails because the lock is out of sync with package.json, the
 * unfrozen one, `--ignore-scripts` kept. → the last install's result, with `fallback` (the unfrozen command, null when
 * it did not run), `outOfSync` (why the frozen install failed, when the fallback ran) and `reason` (installFailureReason
 * of a failed install).
 * @param {(cmd: string, args: string[], opts: any) => Promise<any>} run
 * @param {{ manager: string, args: string[], lockfile?: string | null, ignoreScripts?: boolean }} install
 * @param {any} [opts]
 */
async function installWithFallback(run, { manager, args, lockfile = null, ignoreScripts = args.includes('--ignore-scripts') }, opts = {}) {
  const failed = (/** @type {any} */ r) => (r?.code === 0 ? undefined : r?.timedOut ? 'the install timed out' : installFailureReason(r?.output, { lockfile }) || `${manager} ${args[0]} exited with code ${r?.code ?? '?'}`);
  const first = await run(manager, args, opts);
  const again = lockfile && first?.code !== 0 && !first?.timedOut && outOfSyncLock(manager, first?.output) ? unfrozenArgs(manager, ignoreScripts) : null;
  if (!again) return { ...first, fallback: null, reason: failed(first) };
  const r = await run(manager, again, opts);
  return { ...r, fallback: [manager, ...again].join(' '), outOfSync: installFailureReason(first.output, { lockfile }), reason: failed(r) };
}

/**
 * #869: how recent a lockfile is (ms): its last commit's time in the folder's history (a clone's files all have the
 * clone's mtime), else its mtime, else 0.
 * @param {string} dir @param {string} file
 */
function lockfileTime(dir, file) {
  const committed = Number(gitLogSync(dir, ['-1', '--format=%ct', '--', file]).trim());
  if (committed > 0) return committed * 1000;
  try { return fs.statSync(path.join(dir, file)).mtimeMs; } catch { return 0; }
}

// whether a package manager's command is on this machine's PATH (providers.js resolveCommand; required here: it
// loads the providers, which this module's other readers do not need)
const managerInstalled = (/** @type {string} */ manager) => !!require('./providers').resolveCommand(manager);

/**
 * #773: whether `manager` installed the folder's dependencies (`has(file)`: a file of the folder exists): the file it
 * writes at the end of an install in node_modules (CACHE's sentinel, the one deps-cache.js entryUsable reads: an empty
 * node_modules counts as missing; npm writes it without a lockfile too); Yarn 2+ its own state file or a Plug'n'Play
 * loader; bun writes none: a node_modules folder.
 * @param {(file: string) => boolean} has
 * @param {string} manager
 */
function depsInstalled(has, manager) {
  const sentinel = CACHE[manager] ? `node_modules/${CACHE[manager].sentinel}` : 'node_modules';
  const marks = manager === 'yarn' ? [sentinel, 'node_modules/.yarn-state.yml', '.pnp.cjs'] : [sentinel];
  return marks.some(has);
}

/**
 * #30: the folder's dependencies were never installed: { lockfile, manager, install } (install: the manager's own
 * command, e.g. `npm ci --no-audit --no-fund`) when it has a lockfile of a cached manager and depsInstalled says no,
 * else null.
 * @param {string | null | undefined} dir
 */
function missingDeps(dir) {
  if (!dir) return null;
  const has = (/** @type {string} */ f) => fs.existsSync(path.join(dir, f));
  const lock = lockfileOf(has);
  if (!lock || !CACHE[lock.manager] || depsInstalled(has, lock.manager)) return null;
  return { lockfile: lock.lockfile, manager: lock.manager, install: dependencyInstallCommand(lock.manager, { lockfile: lock.lockfile, ignoreScripts: false }) };
}

/**
 * #773: a Node project (a package.json in `dir`) whose dependencies were never installed (depsInstalled), with or
 * without a lockfile: { manager, lockfile (null without one), skipped? }, else null. The manager: its lockfile's, else
 * package.json's `packageManager`, else npm. #869: with several lockfiles, the most recent one whose manager is
 * `installed` (default: on the PATH); `skipped` the newer lockfiles passed over because their manager is not.
 * @param {string | null | undefined} dir
 * @param {{ installed?: (manager: string) => boolean, time?: (lockfile: string) => number }} [opts]
 */
function missingPackageDeps(dir, { installed = managerInstalled, time = (f) => lockfileTime(String(dir), f) } = {}) {
  if (!dir) return null;
  const has = (/** @type {string} */ f) => fs.existsSync(path.join(dir, f));
  if (!has('package.json')) return null;
  const lock = lockfileOf(has, { time, installed });
  let manager = lock?.manager;
  if (!manager) {
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { /* unreadable: npm */ }
    manager = /^(npm|pnpm|yarn|bun)@/.exec(String(pkg?.packageManager || ''))?.[1] || 'npm';
  }
  if (depsInstalled(has, manager)) return null;
  return { manager, lockfile: lock?.lockfile || null, ...(lock?.skipped ? { skipped: lock.skipped } : {}) };
}

module.exports = {
  CACHE,
  dependencyInstallCommand,
  depsInstalled,
  installArgs,
  installFailureReason,
  installWithFallback,
  missingDeps,
  missingPackageDeps,
  outOfSyncLock,
  unfrozenArgs,
};
