// Test files an agent may not change (`edits_tests: false` on an agent, e.g. the developer of
// software-development: only the test writer writes tests).
//
//   tests_paths: ["**/test/**", "*.test.*"]   # workflow level; default: TESTS_PATHS
//
// Patterns are globs over the repository-relative path, with forward slashes: `*` and `?` stay
// within one folder, `**` crosses folders, and a pattern without a slash matches the file name at
// any depth (as in .gitignore). Case-sensitive.
//
// The engine takes a snapshot before the agent's turn (`snapshot`) and, after it, lists the test
// files the turn changed (`changedTestFiles`): files touched by the turn's new commits (merge
// commits and anything already on the base excluded, so updating the branch with the base is not a
// change of the agent's own) and local changes, kept only when their content differs from the
// snapshot (a change the agent reverted, or a file that was already dirty and stayed so, is fine).
// A merge-conflict resolution is not a change either (#380): a file that only combines the branch's
// and the base's versions (`combinesBothSides`), or a conflict still left to resolve (unmerged).
// Nor is what a clean rebase brought from the base (#445): a file equal to git's three-way merge of
// the branch's and the base's versions, from the branch's head or, inside a rebase, from the commit
// it stopped on (REBASE_HEAD); an edit on top of it still is a change.
// `folderHasTests` (#71): whether a project has any test file (the suite step, the base check).
// #283: the production mode (`snapshot(dir, patterns, { production: true })`, `edits_code: false`)
// is the same guard turned around: the files the turn changed that are NOT tests (production code).
// The tests' own support files (TEST_SUPPORT_PATHS: E2E hooks and world, visual baselines, the E2E
// suites' budget file) are not production code there; package.json and lockfiles still are (a new
// test framework is a dependency change, not a test).
// #495: the paths mode (`snapshot(dir, patterns, { pathsOnly: true })`, `edits_tests: paths`, the
// Refactor workflow's `move` kind): a test file moved to another test path, or changed only in the
// module paths of its require/import lines, is not a change; anything else still is (pathChanges).

const fs = require('fs');
const os = require('os');
const path = require('path');
const worktree = require('./worktree');
const { withoutSpecifiers } = require('./import-specifiers'); // #495
const { shellWords } = require('./suite-command-parts'); // #719

// Read-only queries: one retry, so a transient failure (a git process that dies without a word
// while the machine is busy, seen under the full test suite on Windows) does not fail the turn.
const git = (args, cwd, opts) => worktree.git(args, cwd, opts).catch(() => worktree.git(args, cwd, opts));

// the default patterns and the glob rule are shared with the Architecture tab (#356)
const { globToRegExp, TESTS_PATHS } = require('@craftorio/shared/globs');

// #283: files a test writer adds with its tests that are not test files themselves (edits_code: false)
const TEST_SUPPORT_PATHS = [
  '**/__screenshots__/**',
  '**/*-snapshots/**',
  '**/features/support/**',
  'e2e-suites.json',
];

// patterns → (file) => true when it is a test file
function testMatcher(patterns = TESTS_PATHS) {
  const res = [patterns].flat().filter((p) => String(p || '').trim()).map(globToRegExp);
  return (file) => {
    const f = String(file).replace(/\\/g, '/').replace(/^\.\//, '');
    return res.some((re) => re.test(f));
  };
}

// loadWorkflow: `tests_paths` is a non-empty list of globs
function validateTestsPaths(v) {
  if (v === undefined) return;
  if (!Array.isArray(v) || !v.length || v.some((p) => typeof p !== 'string' || !p.trim())) {
    throw new Error('tests_paths must be a non-empty list of glob patterns (e.g. "**/test/**", "*.test.*").');
  }
}

const lines = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean);
const G = ['-c', 'core.quotepath=off'];

// Files with local changes (modified, deleted or untracked), relative to the repository root;
// `relative`: only those under `root`, relative to it (a project folder inside a run's worktree).
const localChanges = async (root, { relative = false, timeout } = {}) => [...new Set([
  ...lines(await git([...G, 'diff', '--name-only', ...(relative ? ['--relative'] : []), 'HEAD'], root, { timeout })),
  ...lines(await git([...G, 'ls-files', '--others', '--exclude-standard'], root, { timeout })),
])];

// #71: whether a file list (an array, or git ls-files' text) has a test file
const hasTestFiles = (files, patterns) => [files].flat().flatMap(lines).some(testMatcher(patterns));

// The import counts test sources. The edit guard also protects fixtures, helpers and documentation.
const TEST_SOURCE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kts?|cs|fs|vb|php|rb|feature|sh|bats|lua|exs|swift|dart|cpp|c)$/i;
const SUPPORT = /(?:^|\/)(?:fixtures?|helpers?|testdata|snapshots?|__snapshots__)(?:\/|$)|(?:^|\/)(?:conftest|setup(?:tests)?|utils?)\.[^.]+$/i;
const JS = /\.[cm]?[jt]sx?$/i;
const JS_TEST = /(?:^|\/)(?:test(?:[-_][^/]+)?|[^/]+[._-](?:test|spec))\.[cm]?[jt]sx?$|(?:^|\/)__tests__\//i;
const NODE_TEST_FILE = /(?:^|\/)(?:test(?:-[^/]+)?|[^/]+[._-]test)\.[cm]?[jt]s$|(?:^|\/)test\/.*\.[cm]?[jt]s$/;
const NODE_TEST_COMMAND = /^node(?:\.exe)?\s+(?:.*\s)?--test(?:\s|$)/;
const VITEST_COMMAND = /^(?:npx\s+|(?:pnpm|yarn|bun)\s+(?:exec\s+)?)?vitest(?:\s|$)/;
const VITEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
function isTestSource(file) {
  if (!TEST_SOURCE.test(file) || SUPPORT.test(file)) return false;
  if (JS.test(file)) return JS_TEST.test(file);
  if (/\.go$/i.test(file)) return /_test\.go$/.test(file);
  if (/\.py$/i.test(file)) return /(?:^|\/)(?:test_[^/]+|[^/]+_test)\.py$/.test(file);
  return hasTestFiles(file);
}

// #719: the flags whose value is the next word (`--require ./setup.js`, `--config x`), never a file or a filter
const NODE_VALUE_FLAG = /^(?:-r|-C|--require|--import|--loader|--experimental-loader|--conditions|--env-file|--test-reporter|--test-reporter-destination|--test-name-pattern|--test-skip-pattern|--test-concurrency|--test-timeout|--test-shard|--watch-path)$/;
const VITEST_VALUE_FLAG = /^(?:-c|-r|-t|--config|--root|--dir|--project|--reporter|--environment|--testNamePattern|--mode|--shard|--outputFile|--pool|--exclude|--maxWorkers|--minWorkers|--retry|--bail|--testTimeout|--hookTimeout|--browser\.name)$/;
const VITEST_SUBCOMMAND = /^(?:run|watch|dev|bench|list)$/;
const asPath = (w) => w.replace(/\\/g, '/').replace(/^\.\//, '');
// a command's words after its runner, split by the suite command's own quote and escape rules (suite-command-parts.js)
function argsAfter(part, runner) {
  const words = shellWords(part);
  return words.slice(words.findIndex((w) => runner.test(w)) + 1);
}
// the positional words ('/' separators, no leading ./), the flags and their values aside
const positionals = (args, valueFlag) => args.filter((w, i) => !w.startsWith('-') && !valueFlag.test(args[i - 1] || '')).map(asPath);
// a flag's value, `--dir x` or `--dir=x`; null when not given
function flagValue(args, flag) {
  for (const [i, w] of args.entries()) {
    if (w === flag && args[i + 1] != null) return asPath(args[i + 1]);
    if (w.startsWith(`${flag}=`)) return asPath(w.slice(flag.length + 1));
  }
  return null;
}

/**
 * #719: the JavaScript files one `node --test` invocation runs, relative to its folder: the files and globs it names,
 * read as node reads them (path.matchesGlob, node's own glob: `*.js` is the folder's own files, `spec/*.{js,mjs}`
 * both extensions), else node's discovery.
 */
function nodeInvocation(part) {
  // #775: names compared in one Unicode form (a file committed on macOS is decomposed), a folder's trailing / dropped
  const nfc = (s) => s.normalize('NFC');
  const targets = positionals(argsAfter(part, /^node(?:\.exe)?$/), NODE_VALUE_FLAG).map((t) => nfc(t).replace(/\/+$/, '')).filter(Boolean);
  if (!targets.length) return (file) => NODE_TEST_FILE.test(file);
  // #775: a folder named (`node --test test/`, `"testes unitários"`) runs node's test files under it
  const inFolder = (file, t) => !/[*?[\]{}]/.test(t) && (t === '.' || file.startsWith(`${t}/`)) && NODE_TEST_FILE.test(t === '.' ? file : file.slice(t.length + 1));
  return (name) => {
    const file = nfc(name);
    return targets.some((t) => t === file || path.posix.matchesGlob(file, t) || inFolder(file, t));
  };
}

/**
 * #719: the files one `vitest` invocation runs: its test files under its `--dir` when given, kept by its filters
 * (`vitest run src/unit`) when named.
 */
function vitestInvocation(part) {
  const args = argsAfter(part, /^vitest$/);
  const words = positionals(args, VITEST_VALUE_FLAG);
  const dir = flagValue(args, '--dir')?.replace(/\/+$/, '');
  // `vitest related <sources>` names source files, not filters: any test file may run
  const filters = words[0] === 'related' ? [] : words.filter((w, i) => !(i === 0 && VITEST_SUBCOMMAND.test(w)));
  return (file) => VITEST_FILE.test(file)
    && (!dir || dir === '.' || file.startsWith(`${dir}/`))
    && (!filters.length || filters.some((f) => file.toLowerCase().includes(f.toLowerCase())));
}

/**
 * The runner's JavaScript discovery rules for a file relative to its suite folder: each invocation's own selection
 * (`node --test && node --test spec/price.js` runs both's), any test source when no runner is known.
 */
function testSourceMatcher(parts) {
  const runs = parts.map((part) => (NODE_TEST_COMMAND.test(part) ? nodeInvocation(part) : VITEST_COMMAND.test(part) ? vitestInvocation(part) : null))
    .filter(Boolean);
  if (!runs.length) return isTestSource;
  return (file) => (JS.test(file) ? runs.some((run) => run(file)) : isTestSource(file));
}

// #71: whether the folder has a test file, committed or new (ignored ones out); null: git cannot list it
async function folderHasTests(dir, patterns) {
  try {
    return hasTestFiles(await git([...G, 'ls-files', '--cached', '--others', '--exclude-standard'], dir), patterns);
  } catch { return null; }
}

// file → blob id of its content in the working tree (null when it does not exist)
async function workingBlobs(root, files) {
  const present = files.filter((f) => fs.existsSync(path.join(root, f)));
  const ids = present.length ? lines(await git(['hash-object', '--', ...present], root)) : [];
  const out = Object.fromEntries(files.map((f) => [f, null]));
  present.forEach((f, i) => { out[f] = ids[i]; });
  return out;
}

// file → blob id at `commit` (null when it is not there)
async function commitBlobs(root, commit, files) {
  const out = Object.fromEntries(files.map((f) => [f, null]));
  if (!files.length) return out;
  for (const l of lines(await git([...G, 'ls-tree', '-r', '--full-tree', commit, '--', ...files], root))) {
    const m = /^\S+ blob (\S+)\t(.+)$/.exec(l);
    if (m && m[2] in out) out[m[2]] = m[1];
  }
  return out;
}

// true when `dir` or a parent has a `.git` (folder or worktree file); git's own error text is localized
function insideGit(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return true;
    if (path.dirname(d) === d) return false;
  }
}

// #525: the guard's local changes in one process (`localChanges` and the unmerged list took three):
// the files modified, deleted, untracked or unmerged, and the unmerged ones, relative to the
// repository root (porcelain paths always are; with -z never quoted). No renames: a renamed file is
// its new path plus its old one deleted, as `diff --name-only` lists them.
// #737: `head` is HEAD's commit from the same process (`# branch.oid`), null on a branch with no
// commit yet ("(initial)").
async function status(root) {
  const entries = (await git(['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames'], root)).split('\0');
  const changed = new Set();
  const unmerged = new Set();
  let head = null;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const oid = /^# branch\.oid ([0-9a-f]{40,64})$/.exec(e);
    if (oid) head = oid[1];
    // the path follows a fixed number of fields: 8 for `1` (changed), 9 for `2` (renamed, the old path
    // in the next entry), 10 for `u` (unmerged)
    if (e[0] === '1') changed.add(e.split(' ').slice(8).join(' '));
    else if (e[0] === '2') { changed.add(e.split(' ').slice(9).join(' ')); changed.add(entries[++i]); }
    else if (e[0] === 'u') { const f = e.split(' ').slice(10).join(' '); changed.add(f); unmerged.add(f); }
    else if (e[0] === '?') changed.add(e.slice(2));
  }
  return { changed: [...changed], unmerged, head };
}

// State of the checkout before a turn, or null when `dir` is not a git work tree: HEAD, and the
// content of the test files that already had local changes (the user's, or an earlier turn's).
// Any other git error rejects: without a snapshot the turn could not be checked.
// `repo`: `{ root, gitDir }` of an earlier snapshot of `dir` in the same run (#525: they do not change).
// #283 `production`: the guarded files are the ones that do not match `patterns` (kept on the snapshot).
// #495 `pathsOnly`: the check after the turn refuses only what is more than a path change (kept on it).
/** @param {string} dir @param {any} [patterns] @param {{ repo?: any, production?: boolean, pathsOnly?: boolean }} [opts] */
async function snapshot(dir, patterns = TESTS_PATHS, { repo, production = false, pathsOnly = false } = {}) {
  let { root, gitDir } = repo || {};
  if (!root || !gitDir) {
    try {
      [root, gitDir] = (await git(['rev-parse', '--show-toplevel', '--absolute-git-dir'], dir)).split('\n').map((l) => l.replace(/\r$/, ''));
    } catch (e) {
      if (!insideGit(dir)) return null;
      throw e;
    }
  }
  // #737: HEAD comes with the status; rev-parse only without a commit yet, for its error
  const local = await status(root);
  const head = local.head || await git(['rev-parse', '--verify', 'HEAD'], root);
  const guarded = guardedMatcher(patterns, production);
  // inside a rebase HEAD sits on the base: keep the branch's side, the turn may finish the rebase
  const rebaseHead = await rebaseOrigHead(root, gitDir);
  return { root, gitDir, head, rebaseHead, patterns, production, pathsOnly, dirty: await workingBlobs(root, local.changed.filter(guarded)) };
}

// #283: the files a snapshot guards: the tests, or (production) everything else but the tests and
// their support files (TEST_SUPPORT_PATHS)
function guardedMatcher(patterns, production) {
  if (!production) return testMatcher(patterns);
  const isTest = testMatcher([...[patterns ?? TESTS_PATHS].flat(), ...TEST_SUPPORT_PATHS]);
  return (f) => !isTest(f);
}

// #525: the refs of `refs` that name a commit, in their order: the full ref names in one process,
// any other revision in one each
async function existingRefs(root, refs) {
  const full = refs.filter((r) => r.startsWith('refs/'));
  const found = new Set();
  if (full.length) {
    for (const l of lines(await git(['for-each-ref', '--format=%(refname) %(objecttype) %(*objecttype)', ...full], root))) {
      // a pattern also matches the refs under it (refs/heads/main/x): only the exact name counts
      const [name, type, peeled] = l.split(' ');
      if (full.includes(name) && (type === 'commit' || peeled === 'commit')) found.add(name);
    }
  }
  for (const ref of refs.filter((r) => !r.startsWith('refs/'))) {
    if (await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root).catch(() => null)) found.add(ref);
  }
  return refs.filter((r) => found.has(r));
}

// Test files the turn changed since `snap` (sorted). `bases`: refs whose commits are not the
// agent's (the run's base branch, local and remote); the ones that do not exist are skipped.
// `existing`: those of them that exist, when already known (#525: found once per run).
// `pathsOnly` (#495, default: the snapshot's): only the files whose change is more than a path change
// (pathChanges). No renames in the log: a moved file is its new path plus its old one deleted.
/** @param {any} snap @param {{ bases?: string[], existing?: string[], pathsOnly?: boolean }} [opts] */
async function changedTestFiles(snap, { bases = [], existing, pathsOnly } = {}) {
  if (!snap) return [];
  const { root, head } = snap;
  const isTest = guardedMatcher(snap.patterns, snap.production);
  const exclude = existing || await existingRefs(root, bases);
  const [log, local] = await Promise.all([
    git([...G, 'log', '--no-merges', '--no-renames', '--name-only', '--format=', 'HEAD', `^${head}`, ...exclude.map((r) => `^${r}`), '--'], root),
    status(root),
  ]);
  const files = [...new Set([...lines(log), ...local.changed, ...Object.keys(snap.dirty)])].filter(isTest);
  // compared by content with the snapshot: a test file changed and then restored is not a change
  const now = await workingBlobs(root, files);
  const before = { ...(await commitBlobs(root, head, files.filter((f) => !(f in snap.dirty)))), ...snap.dirty };
  const changed = files.filter((f) => now[f] !== before[f]);
  const { unmerged } = local;
  const out = [];
  // inside a rebase HEAD sits on the base: the branch's side is the rebase's original head, the one
  // in progress now or, when the turn finished it (`rebase --continue`), the one at the snapshot
  const origHead = await rebaseOrigHead(root, snap.gitDir);
  const branchHead = origHead || snap.rebaseHead || head;
  // #445: a rebase still in progress has replayed the branch up to the commit it stopped on, so the
  // files are that commit's version merged with the base, not the original head's
  const applying = origHead ? await rebaseApplying(root, snap.gitDir) : null;
  const heads = [...new Set([branchHead, applying].filter(Boolean))];
  for (const f of changed) {
    // #380: a conflict the turn's rebase left for someone else (git wrote the markers, not the agent)
    if (unmerged.has(f)) continue;
    if (now[f] && await fromRebase(root, heads, exclude, f)) continue;
    out.push(f);
  }
  if (!(pathsOnly ?? snap.pathsOnly)) return out.sort();
  return (await pathChanges(root, out, now, before)).sort();
}

// #495: two texts equal apart from the module specifiers of their imports (import-specifiers.js, the
// rule affected-tests.js reads the import graph with; a multi-line import too), empty lines and line
// endings ignored. JS/TS imports only: another language's import lines are compared as they are.
const samePaths = (a, b) => {
  const [x, y] = [a, b].map((t) => splitLines(withoutSpecifiers(String(t).replace(/\r\n/g, '\n'))));
  return x.length === y.length && x.every((l, i) => l === y[i]);
};

// #495 (edits_tests: paths): of the changed test files `files` (blobs `now` and `before` the turn), the
// ones whose change is more than a path change. Allowed: a file changed only in the module paths of its
// import lines, and a file moved (a new test file paired with a deleted one, equal apart from those paths;
// both are test files, so the new path is one the suite runs). Refused: anything else, a new or deleted
// file without its pair too (a move to a path the patterns do not match leaves the old one deleted).
async function pathChanges(root, files, now, before) {
  const text = new Map();
  const read = async (blob) => {
    if (!text.has(blob)) text.set(blob, await blobText(root, blob));
    return text.get(blob);
  };
  const refused = new Set();
  const deleted = files.filter((f) => before[f] && !now[f]);
  const paired = new Set();
  for (const f of files) {
    if (before[f] && now[f]) {
      if (!samePaths(await read(before[f]), await read(now[f]))) refused.add(f);
    } else if (now[f]) {
      let from = null;
      for (const d of deleted) {
        if (!paired.has(d) && samePaths(await read(before[d]), await read(now[f]))) { from = d; break; }
      }
      if (from) paired.add(from);
      else refused.add(f);
    }
  }
  for (const d of deleted) if (!paired.has(d)) refused.add(d);
  return [...refused];
}

// #445: the commit of the branch a rebase in progress stopped on (REBASE_HEAD, in the work tree's own
// git dir), or null
async function rebaseApplying(root, gitDir) {
  const sha = (await fs.promises.readFile(path.join(gitDir, 'REBASE_HEAD'), 'utf8').catch(() => '')).trim();
  return sha && await git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], root).catch(() => null) ? sha : null;
}

// true when the file is what a rebase or merge with a base made of the branch's version, from any of
// the branch's `heads`: the clean three-way merge (#445), or a conflict resolution that only combines
// both sides (#380)
async function fromRebase(root, heads, bases, file) {
  for (const head of heads) {
    if (await combinesBothSides(root, head, bases, file)) return true;
  }
  return false;
}

// The commit a rebase in progress started from, or null when no rebase is in progress. Read from the
// work tree's own git dir (#525: no `rev-parse --git-path` per marker); never cached, a turn changes it.
async function rebaseOrigHead(root, gitDir) {
  const dir = worktree.rebaseDirIn(gitDir);
  const sha = dir ? (await fs.promises.readFile(path.join(dir, 'orig-head'), 'utf8').catch(() => '')).trim() : '';
  return sha && await git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], root).catch(() => null) ? sha : null;
}

// empty lines are ignored: a trailing newline added or dropped by one side is not a test line
const splitLines = (text) => String(text).split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim());
const blobText = async (root, blob) => (blob ? git(['cat-file', '-p', blob], root) : '');
const blobLines = async (root, blob) => splitLines(await blobText(root, blob));

// #445: the same text whatever the line endings (a checkout with autocrlf) and the trailing newlines
const sameText = (a, b) => String(a).replace(/\r\n/g, '\n').trimEnd() === String(b).replace(/\r\n/g, '\n').trimEnd();

// #445: the text git's three-way merge makes of the blobs `mine` and `theirs` from their common `old`
// (null: the file is not there), or null when it conflicts, the file is in neither side or git fails.
// `git merge-file` reads files (its --object-id needs git 2.43): the three versions go to a
// temporary folder, removed after.
async function cleanMerge(root, mine, old, theirs) {
  if (!mine && !theirs) return null;
  if (mine === old || mine === theirs) return blobText(root, theirs);
  if (theirs === old) return blobText(root, mine);
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'craftorio-merge-'));
  try {
    const files = ['mine', 'old', 'theirs'].map((n) => path.join(dir, n));
    const texts = await Promise.all([mine, old, theirs].map((b) => blobText(root, b)));
    // the wrapper trims git's output: each version gets its newline back
    await Promise.all(files.map((f, i) => fs.promises.writeFile(f, texts[i] ? `${texts[i]}\n` : '')));
    // exit code: the number of conflicts; no retry, a conflict is the common answer
    return await worktree.git(['merge-file', '-p', '-q', ...files], root).catch(() => null);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// #380: true when the file in the working tree only combines the branch's version (at `head`) with a
// base's version, as a merge or rebase resolution does: the file changed on both sides since their
// merge base, every line of the result comes from one side, every line either side added is kept and
// every line both sides kept is kept (so neither a new test line nor a dropped one passes). Checked
// against each base ref in turn. Duplicated and moved lines are not seen (a set comparison).
// #445: first the clean three-way merge of the two sides (what git itself makes of them, even when
// only the base changed the file); the set comparison alone cannot tell a line kept by both sides
// from one that occurs twice and that each side changed once.
async function combinesBothSides(root, head, bases, file) {
  const text = await fs.promises.readFile(path.join(root, file), 'utf8');
  const result = new Set(splitLines(text));
  for (const base of bases) {
    const fork = await git(['merge-base', head, base], root).catch(() => null);
    if (!fork) continue;
    const [mine, theirs, old] = await Promise.all([head, base, fork].map((c) => commitBlobs(root, c, [file]).then((b) => b[file])));
    const merged = await cleanMerge(root, mine, old, theirs);
    if (merged !== null && sameText(merged, text)) return true;
    if (mine === old || theirs === old) continue; // not changed on both sides: nothing to combine
    const [m, t, o] = await Promise.all([mine, theirs, old].map((b) => blobLines(root, b)));
    const sides = new Set([...m, ...t]);
    const kept = new Set(o);
    const [myLines, theirLines] = [new Set(m), new Set(t)];
    const required = [...sides].filter((l) => !kept.has(l) || (myLines.has(l) && theirLines.has(l)));
    if ([...result].every((l) => sides.has(l)) && required.every((l) => result.has(l))) return true;
  }
  return false;
}

// #495 `contract: move`: the committed test files at `from` (the Refactor workflow: the pinned tests'
// commit, so the tests pinned before the move are on both sides) and at HEAD. Same count = the move
// kept every test file where the suite finds it (tests_paths); `missing` / `added`: the paths only one
// side has (a moved file is both); `at_from`: the test files at `from`. null: not a git work tree, or
// `from` is not a commit.
// `base`: the refs of the run's base, in order (the round's base commit, else baseRefCandidates): the base
// may have moved since `from` (a local run brings it in before each round, another run merged into it).
// Its HEAD-side commit B = merge-base(HEAD, base), F = merge-base(from, B): the test paths only F or only
// B has are the base's own changes, left out of both sides and listed in `base_moved` ({ from: F, to: B,
// paths }, paths [] when the base did not move); null when the base cannot be resolved (nothing left out).
/** @param {string} root @param {string} from @param {string[]} [patterns] @param {{ base?: string[] }} [opts] */
async function testFileCounts(root, from, patterns = TESTS_PATHS, { base = [] } = {}) {
  try {
    if (!from) return null;
    const fork = (await git(['rev-parse', '--verify', '--quiet', `${from}^{commit}`], root)).trim();
    if (!fork) return null;
    const isTest = testMatcher(patterns);
    const tests = async (rev) => lines(await git([...G, 'ls-tree', '-r', '--name-only', '--full-tree', rev], root)).filter(isTest);
    const moved = await baseMoved(root, fork, base, tests);
    const theirs = new Set(moved?.paths || []);
    const [before, after] = (await Promise.all([tests(fork), tests('HEAD')])).map((l) => l.filter((f) => !theirs.has(f)));
    const [had, has] = [new Set(before), new Set(after)];
    return { base_commit: fork, at_from: before, before: before.length, after: after.length, missing: before.filter((f) => !has.has(f)), added: after.filter((f) => !had.has(f)), base_moved: moved };
  } catch { return null; }
}

// the test paths the base added or removed between merge-base(fork, B) and B (B: the base under HEAD)
async function baseMoved(root, fork, refs, tests) {
  for (const ref of refs.filter(Boolean)) {
    const to = (await git(['merge-base', 'HEAD', ref], root).catch(() => '')).trim();
    if (!to) continue;
    const at = (await git(['merge-base', fork, to], root).catch(() => '')).trim();
    if (!at) return null;
    if (at === to) return { from: at, to, paths: [] };
    const [old, now] = await Promise.all([tests(at), tests(to)]);
    const [o, n] = [new Set(old), new Set(now)];
    return { from: at, to, paths: [...old.filter((f) => !n.has(f)), ...now.filter((f) => !o.has(f))] };
  }
  return null;
}

module.exports = {
  changedTestFiles,
  existingRefs,
  folderHasTests,
  globToRegExp,
  hasTestFiles,
  isTestSource,
  localChanges,
  snapshot,
  TEST_SUPPORT_PATHS,
  testFileCounts,
  testMatcher,
  TESTS_PATHS,
  testSourceMatcher,
  validateTestsPaths,
};
