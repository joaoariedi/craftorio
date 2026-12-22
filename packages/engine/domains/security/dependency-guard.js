// @ts-check
// The guard for the dependencies a run's diff adds or changes (#166), the `dependency_check` step's logic
// (packages/engine/engine/run/dependency-check-step.js). Pure but for projectApprovedScripts (one `git show`) and
// the owner's allow file: the network and the CLIs are injected lookups.
// - diffDependencies({ base, head }): the new or changed packages between two snapshots ({ manifest: package.json,
//   lock: package-lock.json v2/v3 or null}), with `direct` (head's dependencies/devDependencies/optionalDependencies)
//   and `hasInstallScript` (the lock's); an alias (`lodash@npm:other`) is checked by its real name (`alias`
//   the installed name) and a source outside the registry (git, file:, a tarball) is a `not_from_registry` warning;
// - lockEntries(packages): re-exported from domains/project/lock-entries.js (the one lock reader, shared with
//   engine/deps-cache.js);
// - DEP_FIELDS, manifestEntries(manifest): a manifest's dependency fields and its { name, version } per
//   dependency (the range's version), read for a project without a lock (the dependency check's subprojects too, #510);
// - closeToPopular(name): the popular package a name imitates (typosquatting: `lodahs` for `lodash`), or null;
// - checkDependencies({ base, head, lookups, now, allowedScript, approved, signal }): the step's output
//   { kind: 'dependency_check', status, packages, message }. lookups: osv(packages) → [{ name, version, ids }],
//   signatures(packages) → [{ name, version, ok }], registry(name, version) → { publishedAt, weeklyDownloads,
//   maintainerChangedAt }, installScript(name, version) → the command or null (one short line in the output:
//   a publisher's text). A lookup that is missing or throws is "not checked" in the message, never a failure;
//   OSV or the signatures not checked is a gate (the owner decides). status: 'fail' (a MAL- advisory or a failed
//   signature) > 'gate' (a new direct dependency, a warning, an install script not allowed yet) > 'pass' >
//   'skipped' (nothing added or changed). `approved`: the name@version the owner approved earlier in the run,
//   which open no gate again. The registry lookups run 8 at a time and stop with `signal`;
// - gateLines(output): the gate's package lines (filter `dependency_lines`), at most 30;
// - allowInstallScript / installScriptAllowed: the owner's "allow once" of an install script, per package and
//   version, in <workspace>/security/install-scripts.json;
// - projectApprovedScripts({ repo, base, dir }): the project's own approvals (#232), npm's `allowScripts`
//   (`name@version` set to true, allow-scripts.js) of the project's package.json (`dir` relative to the repository)
//   on the base branch, read with git; the run's change never counts;
// - reviewPrompt / findingsPrompt: the reviewer's required item (filter `dependency_review`) and the developer's
//   prompt after a failed check (filter `dependency_findings`), as engine/secret-scan.js's.

'use strict';

const fs = require('fs');
const path = require('path');
const { gitSync } = require('../../engine/engine-git');
const { pool } = require('../machine/pool');
const { approvedScriptSpecs } = require('./allow-scripts');
const { LOCK_PREFIX, lockEntries } = require('../project/lock-entries');
const { writeFileAtomic } = require('../workspace/state-file');

const DAY_MS = 86400000;
const RECENT_DAYS = 30;
const LOW_DOWNLOADS = 1000;
const MAX_PROMPT_PACKAGES = 30;
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'];

// Much-used npm packages a typosquat imitates, one per line, sorted. A name in this list is never a typosquat.
const POPULAR = [
  '@babel/core',
  'angular',
  'async',
  'axios',
  'bcrypt',
  'bluebird',
  'body-parser',
  'chai',
  'chalk',
  'cheerio',
  'classnames',
  'color',
  'colors',
  'commander',
  'cookie-parser',
  'cors',
  'cross-env',
  'cuid',
  'date-fns',
  'dayjs',
  'debug',
  'dotenv',
  'ejs',
  'electron',
  'eslint',
  'express',
  'fs-extra',
  'glob',
  'graceful-fs',
  'handlebars',
  'immer',
  'inquirer',
  'jest',
  'jquery',
  'js-yaml',
  'jsonwebtoken',
  'left-pad',
  'less',
  'lodash',
  'marked',
  'minimist',
  'mkdirp',
  'mocha',
  'moment',
  'mongoose',
  'mysql',
  'nanoid',
  'next',
  'node-fetch',
  'nodemon',
  'nuxt',
  'passport',
  'playwright',
  'postcss',
  'preact',
  'prettier',
  'puppeteer',
  'ramda',
  'react',
  'react-dom',
  'react-redux',
  'react-router',
  'react-router-dom',
  'redis',
  'redux',
  'request',
  'rimraf',
  'rollup',
  'rxjs',
  'sass',
  'semver',
  'sequelize',
  'socket.io',
  'styled-components',
  'svelte',
  'tailwindcss',
  'tslib',
  'typescript',
  'underscore',
  'uuid',
  'vite',
  'vue',
  'vuex',
  'webpack',
  'yaml',
  'yargs',
  'zod',
];
const POPULAR_SET = new Set(POPULAR);

// Optimal string alignment distance (Levenshtein + a swap of two neighbours: `lodahs` is 1 from `lodash`)
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/**
 * The popular package `name` looks like, or null (the popular name itself, a name close to none, a name under
 * 4 characters: too short to tell). One edit away, or two for names of 7 characters and more.
 * @param {string} name
 */
function closeToPopular(name) {
  const n = String(name || '').toLowerCase();
  if (n.length < 4 || POPULAR_SET.has(n)) return null;
  let best = null;
  for (const p of POPULAR) {
    const allowed = Math.min(n.length, p.length) >= 7 ? 2 : 1;
    const dist = editDistance(n, p);
    if (dist <= allowed && (!best || dist < best.dist)) best = { name: p, dist };
  }
  return best ? best.name : null;
}

// ---- the diff --------------------------------------------------------------------------------

const cleanVersion = (spec) => String(spec || '').trim().replace(/^[\^~=v]+/, '');
// a manifest's dependencies as { name, version } (the range's version: a project without a lock), field by field
const manifestEntries = (m) => DEP_FIELDS.flatMap((f) => Object.entries((m && m[f]) || {}).map(([name, spec]) => ({ name, version: cleanVersion(spec) })));
const depNames = (m) => DEP_FIELDS.flatMap((f) => Object.keys((m && m[f]) || {}));
// the direct dependencies: the root manifest's and, with npm workspaces, each workspace package's (the lock's
// entries that are not under node_modules/: the root "" and e.g. "packages/engine")
function directNames(snap) {
  const own = Object.entries(snap?.lock?.packages || {}).filter(([key]) => !key.includes(LOCK_PREFIX)).map(([, e]) => e);
  return new Set([snap?.manifest, ...own].flatMap(depNames));
}

// the public registry's hosts (npm's, and yarn's mirror of it that yarn-converted locks name)
const PUBLIC_REGISTRY_HOSTS = ['registry.npmjs.org', 'registry.yarnpkg.com'];
const hostOf = (url) => { try { return new URL(url).host.toLowerCase(); } catch { return ''; } };

// a tarball served over http(s) by the public registry or one of the project's registries (`registries`: the
// .npmrc's URLs), or no `resolved` at all (unknown: as before); judged by the host, never by the URL's shape:
// a git, file: or another host's tarball is not the package the registry describes
function fromRegistry(resolved, registries = []) {
  if (!resolved) return true;
  if (!/^https?:\/\//i.test(resolved)) return false;
  const hosts = new Set([...PUBLIC_REGISTRY_HOSTS, ...registries.map(hostOf).filter(Boolean)]);
  return hosts.has(hostOf(resolved));
}

// name@version → { name, version, hasInstallScript, alias?, source? } of a snapshot: the lock's `packages`
// (v2/v3; `alias` the folder name when it differs from the real one, `source` a resolved that is not the
// registry), else the manifest's ranges (no lock file). Two folders of the same name@version (a direct alias
// `aaa` → zzz@1.0.0 and a transitive zzz@1.0.0) are one entry: the one installed under a direct name wins, so
// the alias and `direct` are not lost to the lock's order.
function installed(snap, registries = []) {
  const out = new Map();
  const packages = snap?.lock?.packages;
  if (packages && typeof packages === 'object') {
    const direct = directNames(snap);
    for (const e of lockEntries(packages)) {
      const key = `${e.name}@${e.version}`;
      if (out.has(key) && direct.has(out.get(key).folder) && !direct.has(e.folder)) continue;
      out.set(key, {
        name: e.name, version: e.version, hasInstallScript: e.hasInstallScript, folder: e.folder,
        ...(e.folder !== e.name ? { alias: e.folder } : {}),
        ...(fromRegistry(e.resolved, registries) ? {} : { source: oneLine(e.resolved) }),
      });
    }
    return out;
  }
  for (const { name, version } of manifestEntries(snap?.manifest)) out.set(`${name}@${version}`, { name, version, hasInstallScript: false, folder: name });
  return out;
}

/**
 * The new or changed packages from `base` to `head` (a removed or unchanged one is not listed), sorted by name.
 * @param {{ base: any, head: any, registries?: string[] }} snapshots registries: the project's registry URLs
 * The checks look the real package up (an alias's `name` in the lock), `direct` comes from the name it is
 * installed under (the manifest's key): `alias` names it when they differ, `source` a resolved outside the
 * public registry and the project's.
 * @returns {{ name: string, version: string, previous: string | null, change: 'added' | 'changed', direct: boolean, hasInstallScript: boolean, alias?: string, source?: string }[]}
 */
function diffDependencies({ base, head, registries = [] }) {
  const before = installed(base, registries);
  const after = installed(head, registries);
  const previousOf = new Map();
  for (const p of before.values()) if (!previousOf.has(p.name)) previousOf.set(p.name, p.version);
  const direct = directNames(head);
  const out = [];
  for (const [key, p] of after) {
    if (before.has(key)) continue;
    const previous = previousOf.get(p.name) || null;
    const change = /** @type {'changed' | 'added'} */ (previous ? 'changed' : 'added');
    out.push({
      name: p.name, version: p.version, previous, change, direct: direct.has(p.folder), hasInstallScript: !!p.hasInstallScript,
      ...(p.alias ? { alias: p.alias } : {}), ...(p.source ? { source: p.source } : {}),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

// ---- the check --------------------------------------------------------------------------------

const keyOf = (p) => `${p.name}@${p.version}`;
const olderThan = (iso, now, days) => !iso || Number.isNaN(Date.parse(iso)) || now.getTime() - Date.parse(iso) >= days * DAY_MS;

// a lookup's answer, or { failed: reason } when it is missing or throws (never the check's failure)
async function ask(fn, ...args) {
  if (typeof fn !== 'function') return { failed: 'not available' };
  try { return { value: await fn(...args) }; } catch (e) { return { failed: (e && e.message) || String(e) }; }
}

// A registry text (an install script: written by whoever published the package) as one short line with no
// backticks, before it goes into a prompt or a gate: never instructions on several lines
const MAX_SCRIPT_CHARS = 200;
function oneLine(text) {
  const s = String(text || '').replace(/`/g, "'").replace(/\s+/g, ' ').trim();
  return s.length > MAX_SCRIPT_CHARS ? `${s.slice(0, MAX_SCRIPT_CHARS - 1)}…` : s;
}

function warningText(p) {
  const out = [];
  if (p.warnings.includes('typosquat')) out.push(`name close to ${p.similar_to} (typosquat)`);
  if (p.warnings.includes('recent_publish')) out.push(`published less than ${RECENT_DAYS} days ago`);
  if (p.warnings.includes('low_downloads')) out.push(`very few weekly downloads${p.weekly_downloads != null ? ` (${p.weekly_downloads})` : ''}`);
  if (p.warnings.includes('maintainer_changed')) out.push('a maintainer changed recently');
  if (p.warnings.includes('install_script')) out.push(p.installScript ? `install script not allowed yet: \`${p.installScript}\`` : 'install script not allowed yet (its command is unknown: the registry did not answer)');
  if (p.warnings.includes('not_from_registry')) out.push(`not from the registry (${p.source}): the registry's facts are not this package's`);
  return out;
}

// a package OSV or the signatures could not check: "not checked", never "clean"
const unchecked = (p) => p.osv === 'not_checked' || p.signature === 'not_checked';

/** One line per package: what it is and what the checks found. */
function packageLine(p) {
  const what = [...(p.alias ? [`as ${p.alias}`] : []), p.change === 'changed' ? `changed from ${p.previous}` : 'added'].join(', ');
  const facts = [
    ...(p.malicious.length ? [`MALICIOUS: ${p.malicious.join(', ')}`] : []),
    ...(p.signature === 'failed' ? ['signature failed (npm audit signatures)'] : []),
    ...warningText(p),
    ...(p.advisories?.length ? [`advisories: ${p.advisories.join(', ')}`] : []),
    ...(p.installScript && !p.warnings.includes('install_script') ? [`install script allowed: \`${p.installScript}\``] : []),
    ...(p.alternatives?.length ? [`alternatives: ${p.alternatives.join(', ')}`] : []),
    ...(p.approved ? ['approved earlier in this run'] : []),
  ];
  return `- ${p.name}@${p.version} (${what}${p.direct ? ', direct' : ''})${p.reason ? ` because "${p.reason}"` : ''}: ${facts.length ? facts.join('; ') : unchecked(p) ? 'not checked' : 'clean'}`;
}

function summaryLine(status, packages, unchecked) {
  const n = packages.length;
  const count = `${n} new or changed ${n === 1 ? 'package' : 'packages'}`;
  if (status === 'fail') return `Dependency check failed: ${count}, a malicious package or a failed signature. Remove it.`;
  if (status === 'gate') return `New dependency: ${count} to approve (a new direct dependency, a warning, an install script or a check that did not run).`;
  return unchecked ? `Dependency check passed: ${count}, some checks did not run.` : `Dependency check passed: ${count}, clean updates only.`;
}

// a package's heuristic warnings, from the registry's facts, its name and its install script (the lock's
// hasInstallScript when the registry did not answer: the command is unknown)
function warningsOf(p, { facts, similar, installScript, registryFailed, now, allowedScript }) {
  const recent = (iso) => !!iso && !olderThan(iso, now, RECENT_DAYS);
  const script = installScript || (registryFailed && p.hasInstallScript);
  return [
    ...(recent(facts.publishedAt) ? ['recent_publish'] : []),
    ...(typeof facts.weeklyDownloads === 'number' && facts.weeklyDownloads < LOW_DOWNLOADS ? ['low_downloads'] : []),
    ...(similar ? ['typosquat'] : []),
    ...(recent(facts.maintainerChangedAt) ? ['maintainer_changed'] : []),
    ...(script && !allowedScript(p.name, p.version) ? ['install_script'] : []),
    ...(p.source ? ['not_from_registry'] : []),
  ];
}

// one package of the step's output: what changed and what each check found
function checkedPackage(p, { ids, facts, installScript, registryFailed, signature, osvFailed, now, allowedScript, approved }) {
  const similar = closeToPopular(p.name);
  const isMal = (id) => id.toUpperCase().startsWith('MAL-');
  return {
    name: p.name,
    version: p.version,
    previous: p.previous,
    change: p.change,
    direct: p.direct,
    ...(p.alias ? { alias: p.alias } : {}),
    ...(p.source ? { source: p.source } : {}),
    ...(osvFailed ? { osv: 'not_checked' } : {}),
    malicious: ids.filter(isMal),
    advisories: ids.filter((id) => !isMal(id)),
    signature,
    warnings: warningsOf(p, { facts, similar, installScript, registryFailed, now, allowedScript }),
    installScript,
    ...(similar ? { similar_to: similar } : {}),
    ...(typeof facts.weeklyDownloads === 'number' ? { weekly_downloads: facts.weeklyDownloads } : {}),
    ...(approved.has(keyOf(p)) ? { approved: true } : {}),
  };
}

// fail: a malicious package or a failed signature; gate: a new direct dependency, a warning, or OSV or the
// signatures not checked (the owner decides seeing "Not checked"); else pass. A package the owner approved
// earlier in the run (same name and version) opens no gate again.
function statusOf(packages, unchecked) {
  if (packages.some((p) => p.malicious.length || p.signature === 'failed')) return 'fail';
  const open = packages.filter((p) => !p.approved);
  if (unchecked && open.length) return 'gate';
  return open.some((p) => (p.direct && p.change === 'added') || p.warnings.length) ? 'gate' : 'pass';
}

const REGISTRY_CONCURRENCY = 8;

// how much a package asks for the owner's eyes: 0 malicious or a failed signature, 1 a warning, 2 an advisory,
// 3 a new direct dependency, 4 nothing found (a clean update or transitive package)
function attentionRank(p) {
  if (p.malicious?.length || p.signature === 'failed') return 0;
  if (p.warnings?.length) return 1;
  if (p.advisories?.length) return 2;
  return p.direct && p.change === 'added' ? 3 : 4;
}

// the packages, those that ask for attention first (then by name), and how many ask: a list cut at
// MAX_PROMPT_PACKAGES (the prompts, the gate card) only ever cuts clean packages, never one the owner approves blind
function byAttention(packages) {
  const sorted = packages.map((p, i) => ({ p, i, rank: attentionRank(p) })).sort((a, b) => a.rank - b.rank || a.i - b.i);
  return { packages: sorted.map((s) => s.p), attention: sorted.filter((s) => s.rank < 4).length };
}

/**
 * The dependency_check step's output for the change from `base` to `head`. approved: the name@version keys the
 * owner approved at an earlier gate of the run; registries: the project's registry URLs (.npmrc); signal: the
 * run's (stopping it stops the registry lookups). `packages` lists those that ask for attention first
 * (`attention` of them), then the clean ones, each group by name.
 * @param {{ base: any, head: any, lookups?: any, now?: Date, allowedScript?: (name: string, version: string) => boolean, approved?: Iterable<string>, registries?: string[], signal?: AbortSignal }} what
 */
async function checkDependencies({ base, head, lookups = {}, now = new Date(), allowedScript = () => false, approved = [], registries = [], signal }) {
  const list = diffDependencies({ base, head, registries });
  if (!list.length) return { kind: 'dependency_check', status: 'skipped', packages: [], message: 'No dependency added or changed: nothing to check.' };
  const notChecked = [];
  const osv = await ask(lookups.osv, list);
  if (osv.failed) notChecked.push(`OSV (${osv.failed})`);
  const sig = await ask(lookups.signatures, list);
  if (sig.failed) notChecked.push(`npm audit signatures (${sig.failed})`);
  const unchecked = !!(osv.failed || sig.failed);
  const idsOf = new Map();
  for (const r of osv.value || []) idsOf.set(keyOf(r), [...(idsOf.get(keyOf(r)) || []), ...(r.ids || []).map(String)]);
  const sigOf = new Map((sig.value || []).map((r) => [keyOf(r), r.ok]));
  const approvedSet = new Set(approved);
  let registryFailed = '';
  const checked = await pool(list, REGISTRY_CONCURRENCY, async (p) => {
    const reg = await ask(lookups.registry, p.name, p.version);
    if (reg.failed && !registryFailed) registryFailed = reg.failed;
    const script = await ask(lookups.installScript, p.name, p.version);
    const installScript = typeof script.value === 'string' && script.value ? oneLine(script.value) : null;
    const signature = sigOf.get(keyOf(p)) === false ? 'failed' : sig.failed ? 'not_checked' : 'ok';
    return checkedPackage(p, { ids: [...new Set(idsOf.get(keyOf(p)) || [])], facts: reg.value || {}, installScript, registryFailed: !!reg.failed, signature, osvFailed: !!osv.failed, now, allowedScript, approved: approvedSet });
  }, signal);
  if (registryFailed) notChecked.push(`npm registry (${registryFailed})`);
  const { packages, attention } = byAttention(checked);
  const status = statusOf(packages, unchecked);
  const message = [
    summaryLine(status, packages, notChecked.length > 0),
    ...listed(packages),
    ...(notChecked.length ? [`Not checked: ${notChecked.join('; ')}.`] : []),
  ].join('\n');
  return { kind: 'dependency_check', status, packages, attention, message, ...(notChecked.length ? { not_checked: notChecked } : {}) };
}

// ---- a simulated run's facts (#166 E2E hook, engine/simulation.js e2eDependencyChanges) -------

function factsSnapshot(changes, side) {
  const deps = {};
  const packages = { '': { name: 'app', version: '1.0.0' } };
  for (const c of changes) {
    const version = side === 'base' ? c.from : c.version;
    if (!version) continue;
    if (c.direct !== false) deps[c.name] = `^${version}`;
    packages[`${LOCK_PREFIX}${c.name}`] = { version: String(version), ...(side === 'head' && c.registry?.installScript ? { hasInstallScript: true } : {}) };
  }
  packages[''].dependencies = deps;
  return { manifest: { name: 'app', version: '1.0.0', dependencies: deps }, lock: { name: 'app', lockfileVersion: 3, packages } };
}

/**
 * The check's inputs from the hook's facts: base and head snapshots, lookups answering from `registry`, and the
 * developer's reason per package.
 * @param {any[]} changes @param {Date} now
 */
function simulatedInputs(changes, now = new Date()) {
  const fact = (name) => changes.find((c) => c.name === name)?.registry || {};
  const ago = (days) => (days == null ? null : new Date(now.getTime() - Number(days) * DAY_MS).toISOString());
  const script = (s) => (s && typeof s === 'object' ? Object.values(s).filter(Boolean).join(' && ') : s ? String(s) : null) || null;
  return {
    base: factsSnapshot(changes, 'base'),
    head: factsSnapshot(changes, 'head'),
    reasons: Object.fromEntries(changes.filter((c) => c.reason).map((c) => [c.name, String(c.reason)])),
    alternatives: Object.fromEntries(changes.filter((c) => Array.isArray(c.alternatives) && c.alternatives.length).map((c) => [c.name, c.alternatives.map(String)])),
    lookups: {
      osv: async (pkgs) => pkgs.map((p) => ({ name: p.name, version: p.version, ids: (fact(p.name).advisories || []).map(String) })).filter((r) => r.ids.length),
      signatures: async (pkgs) => pkgs.map((p) => ({ name: p.name, version: p.version, ok: fact(p.name).signatures !== 'invalid' })),
      registry: async (name) => {
        const f = fact(name);
        return { publishedAt: ago(f.publishedDaysAgo), weeklyDownloads: typeof f.weeklyDownloads === 'number' ? f.weeklyDownloads : null, maintainerChangedAt: ago(f.maintainerChangedDaysAgo) };
      },
      installScript: async (name) => script(fact(name).installScript),
    },
  };
}

// ---- allow an install script once ------------------------------------------------------------

const allowFile = (dir) => path.join(dir, 'security', 'install-scripts.json');

function readAllowed(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(allowFile(dir), 'utf8'));
    return data && typeof data.allowed === 'object' && data.allowed ? data.allowed : {};
  } catch { return {}; }
}

/** The owner allowed `name@version`'s install script once: remembered in the workspace `dir`. */
function allowInstallScript(dir, name, version) {
  const allowed = { ...readAllowed(dir), [`${name}@${version}`]: new Date().toISOString() };
  writeFileAtomic(allowFile(dir), JSON.stringify({ allowed }, null, 2));
}

/** True when the owner allowed this package's install script for this version. */
function installScriptAllowed(dir, name, version) {
  return Object.prototype.hasOwnProperty.call(readAllowed(dir), `${name}@${version}`);
}

/**
 * #232: the install scripts the project itself approves: npm's `allowScripts` keys set to `true`
 * (allow-scripts.js approvedScriptSpecs) of the project's package.json on the BASE branch `base` of the git
 * repository `repo`, sorted. `dir`: the project's folder relative to the repository's root ('' or absent: the
 * root). Never the working tree nor the run's branch: a run cannot approve itself. [] when the base has no
 * package.json or no allowScripts, the ref is unknown or git fails.
 * @param {{ repo: string, base: string, dir?: string }} where
 * @returns {string[]}
 */
function projectApprovedScripts({ repo, base, dir = '' }) {
  if (!repo || !base) return [];
  const folder = String(dir || '').replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '');
  try {
    const text = gitSync(repo, ['show', `${base}:${folder ? `${folder}/` : ''}package.json`], { timeout: 10000 });
    return approvedScriptSpecs(text).sort();
  } catch { return []; }
}

// ---- prompts --------------------------------------------------------------------------------

// every package that asks for attention (byAttention put them first), then clean ones up to MAX_PROMPT_PACKAGES
function listed(packages) {
  const attention = packages.filter((p) => attentionRank(p) < 4).length;
  const lines = packages.slice(0, Math.max(MAX_PROMPT_PACKAGES, attention)).map(packageLine);
  if (packages.length > lines.length) lines.push(`- and ${packages.length - lines.length} more`);
  return lines;
}

// The gate's lines (filter `dependency_lines`): one per package, at most MAX_PROMPT_PACKAGES; '' when the step did not run
function gateLines(output) {
  return output?.kind === 'dependency_check' ? listed(output.packages || []).join('\n') : '';
}

// The gate's recommendation (filter `dependency_advice`, #438): 'warnings' when a check did not run or a package
// not yet approved in the run asks for more than a new direct dependency does (attentionRank: malicious, a failed
// signature, a warning, an advisory), 'no_reason' when a new direct dependency has no stated reason, else 'clean';
// '' when the step did not run
function gateAdvice(output) {
  if (output?.kind !== 'dependency_check') return '';
  const open = (output.packages || []).filter((p) => !p.approved);
  if (output.not_checked?.length || open.some((p) => attentionRank(p) < 3)) return 'warnings';
  const missing = open.some((p) => p.direct && p.change === 'added' && !String(p.reason || '').trim());
  return missing ? 'no_reason' : 'clean';
}

// The code review's required item about the dependencies (filter `dependency_review`); '' when the step did not run.
function reviewPrompt(output) {
  if (!output || output.kind !== 'dependency_check') return '';
  if (output.status === 'skipped' || !output.packages?.length) return `Dependency check (#166): ${output.message || 'no dependency added or changed.'}`;
  return [
    'Dependency check (#166), a required review item: the change adds or changes these packages. Judge each one with the code-review skill (New and changed dependencies): is it needed, could an existing dependency or the standard library do it, and what do its warnings mean?',
    ...listed(output.packages),
    ...(output.not_checked?.length ? [`Not checked: ${output.not_checked.join('; ')}.`] : []),
  ].join('\n');
}

// The developer's prompt after a failed check (filter `dependency_findings`); '' otherwise.
function findingsPrompt(output) {
  if (output?.kind !== 'dependency_check' || output.status !== 'fail') return '';
  const bad = output.packages.filter((p) => p.malicious.length || p.signature === 'failed');
  return [
    'The orchestrator checked the dependencies your change adds or changes (#166) and found a malicious package or a failed signature:',
    ...listed(bad),
    'Remove each one (and the dependency that pulls it in) from the manifest and the lock file; use an existing dependency or the standard library instead. Never install or run it. Commit, and answer again in full.',
  ].join('\n');
}

module.exports = {
  allowInstallScript,
  checkDependencies,
  closeToPopular,
  DEP_FIELDS,
  diffDependencies,
  findingsPrompt,
  gateAdvice,
  gateLines,
  installScriptAllowed,
  lockEntries,
  manifestEntries,
  oneLine,
  packageLine,
  POPULAR,
  projectApprovedScripts,
  reviewPrompt,
  simulatedInputs,
};
