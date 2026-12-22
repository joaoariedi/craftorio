// One git worktree per run (orchestrator.worktree in the YAML).
//
// Every run of a workflow that declares it works in its own checkout,
// <workspace>/worktrees/<run_id>, created detached at the freshly fetched origin/<base>. Runs no
// longer share (and leak) branches, dirty files or a stale local base, and two runs of the same
// repository can go at the same time. The main checkout under <workspace>/repos is only the
// object store: nothing is ever checked out there by a run.
//
// Lifecycle (#202): the branch is the record, the folder is temporary. Created at run start;
// removed when the run succeeds (its local branch too, when it is merged into the base). A run that
// fails, is cancelled or dies keeps its branch, not its folder (retireWorktree): a detached worktree
// gets a branch (run/<run id>, runBranch; #188 also before a run's PR steps), uncommitted changes become a
// WIP commit naming the run, then the folder goes. "Resume from step" recreates the folder from the branch. cleanupWorktrees (at start
// and periodically) does the same for runs that ended in an earlier app session.
// Before each suite and E2E round of a local workflow (#403, syncWithBase), the branch is rebased onto
// the local base when the base moved, so a fix that landed there meanwhile reaches the run.
// A local run starts from the local base, never moved by the start itself (#805): checkLocalBase says how it
// stands against origin/<base> (compareWithOrigin, the fetch and the counts the Backlog's localStatus reads too),
// prepareWorktree logs what it found, and fastForwardBase is the person's "update the base first" and
// syncForkBase's move (fast-forward only).

const fs = require('fs');
const path = require('path');
const { unlinkBuildTarget } = require('./build-cache');
const { unlinkDeps } = require('./deps-cache');
const {
  currentBranch,
  defaultBase,
  FALLBACK_IDENTITY,
  git,
  gitStderr,
  identityArgs,
  tryGit,
} = require('./git-exec');
const { WIP_SUBJECT, cleanHistory, wipCommits } = require('./history-clean');
const { baseRefCandidates, validBranchName } = require('./base-ref');
const { ensureClosingTrailer } = require('./closing-trailer');
const { ownerAlive, readOwner } = require('../domains/run/run-owner');
const { samePath: platformSamePath } = require('../domains/machine/platform-paths');

const FETCH_TIMEOUT_MS = 60e3;

/**
 * Canonical form of a path, for comparing (or relativizing) our paths with the ones git prints.
 * The same folder can be spelled many ways: forward slashes (git on Windows), a Windows 8.3
 * short name (os.tmpdir() on the GitHub Windows runner is C:\Users\RUNNER~1\..., git answers
 * C:/Users/runneradmin/...), a symlink or junction (macOS /var -> /private/var). realpath
 * resolves all of them. For a path that does not exist yet, the deepest existing ancestor is
 * resolved and the rest appended.
 */
function canonicalPath(p) {
  const abs = path.resolve(String(p));
  const rest = [];
  for (let cur = abs; ;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs; // nothing exists (e.g. another drive): as given
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * True when `a` and `b` are the same folder (see canonicalPath), with the app's one rule for case
 * (packages/engine/domains/machine/platform-paths.js: case-insensitive on Windows and macOS). On a case-sensitive macOS volume
 * two folders that differ only by case would compare equal; run folders never do.
 */
const samePath = (a, b) => platformSamePath(canonicalPath(a), canonicalPath(b));

/** True when `file` is `root` or inside it, both compared as canonical paths (links resolved, see canonicalPath). */
function isUnder(root, file) {
  const rel = path.relative(canonicalPath(root), canonicalPath(file));
  return !path.isAbsolute(rel) && rel.split(/[\\/]/)[0] !== '..';
}

/** Top-level folder (canonical) of the repository that contains `dir`, or null if it is not in a git repository. */
async function repoRoot(dir) {
  if (!dir || !fs.existsSync(dir)) return null;
  const top = await tryGit(['rev-parse', '--show-toplevel'], dir);
  return top ? canonicalPath(top) : null;
}

/** Registered worktrees of `repo`: [{ dir, branch|null, head }]. */
async function listWorktrees(repo) {
  const out = await tryGit(['worktree', 'list', '--porcelain'], repo);
  if (!out) return [];
  return out.split(/\n\s*\n/).map((block) => {
    const get = (k) => block.split('\n').find((l) => l.startsWith(`${k} `))?.slice(k.length + 1) || null;
    const ref = get('branch');
    return { dir: canonicalPath(get('worktree') || ''), head: get('HEAD'), branch: ref ? ref.replace(/^refs\/heads\//, '') : null };
  });
}

/**
 * #861: origin when it is the person's own non-bare repository on this machine (a project created from a
 * local folder), and where <base> is checked out in it (git refuses a push to that branch). null when origin
 * is a remote URL, a bare repository or missing: a normal push then.
 * @returns {Promise<{ dir: string, checkout: { dir, branch, head }|null }|null>}
 */
async function localOrigin(root, base) {
  const url = await tryGit(['remote', 'get-url', 'origin'], root);
  if (!url) return null;
  let dir = null;
  if (/^file:\/\//i.test(url)) {
    try { dir = require('url').fileURLToPath(url); } catch { return null; }
  } else if (path.isAbsolute(url) || url.startsWith('.')) {
    dir = path.resolve(root, url);
  } else return null; // https://, ssh://, git@host:path
  if (!fs.existsSync(dir) || (await tryGit(['rev-parse', '--is-bare-repository'], dir)) !== 'false') return null;
  const top = await repoRoot(dir);
  if (!top) return null;
  return { dir: top, checkout: (await listWorktrees(top)).find((w) => w.branch === base) || null };
}

const isWorktree = async (repo, dir) => fs.existsSync(dir) && (await listWorktrees(repo)).some((w) => samePath(w.dir, dir));
const refExists = async (repo, ref) => !!(await tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], repo));

// validBranchName (base-ref.js): a branch name git would accept (SEC-23: never an option of `git fetch`)
function checkBase(base) {
  if (base && !validBranchName(base)) throw new Error(`worktree: "${base}" is not a valid branch name for the base.`);
}

/**
 * #394/#395: the ref a run starts from for the branch <base>, among what the repository already has (no fetch):
 * origin/<base> then the local <base> for a remote run, the local <base> then origin/<base> for a local one;
 * null when neither exists (or <base> is no valid branch name). baseRef (the worktree's start) and the dependency
 * check (machine-actions.js realDependencyInputs) both read it, so the check compares with the run's own start.
 * #444: the order is base-ref.js baseRefCandidates, also read by affected-tests.js changedFiles (synchronous git).
 * @returns {Promise<string|null>}
 */
async function resolveBaseRef(repo, base, { remote = true } = {}) {
  for (const ref of baseRefCandidates(base, { remote })) {
    if (await refExists(repo, ref)) return ref;
  }
  return null;
}

async function localParentRef(repo, parentBranch) {
  return parentBranch && validBranchName(parentBranch) && await refExists(repo, `refs/remotes/origin/${parentBranch}`)
    ? `origin/${parentBranch}` : null;
}

/** Resolve an existing run's base using local refs only. */
async function resolveWorktreeBaseRef(repo, base, { remote = true, fork = false, parentBranch = null } = {}) {
  const parent = (fork || remote) && await localParentRef(repo, parentBranch);
  if (parent) return parent;
  if (fork && base && await refExists(repo, `refs/remotes/upstream/${base}`)) return `upstream/${base}`;
  return resolveBaseRef(repo, base, { remote: remote || fork });
}

const fetchBase = (repo, base) => git(['fetch', '--end-of-options', 'origin', base], repo, { timeout: FETCH_TIMEOUT_MS, auth: true });

/**
 * Fetches origin/<base> (a missing remote or no network only warns) and picks the start point:
 * origin/<base>, else the local <base>, else the repository's HEAD.
 * A local workflow (remote: false) starts from the local <base>; #394: one that exists only on origin is created
 * from origin/<base> first (an existing local <base> is never moved), and a base found nowhere throws, before
 * the run's first agent step (its local merge would have no target).
 */
async function baseRef(repo, base, log = () => {}, { remote = true } = {}) {
  // local workflows (orchestrator.worktree.remote: false) start from the local branch: it may
  // hold local merges that were never pushed (#805: checkLocalBase compares it with origin first)
  if (base && !remote) {
    if (await refExists(repo, `refs/heads/${base}`)) return base;
    if (await tryGit(['remote', 'get-url', 'origin'], repo)) {
      await fetchBase(repo, base).catch((e) => log('warn', `worktree: could not fetch origin/${base} (${e.message.split('\n')[0]})`));
    }
    if (await refExists(repo, `refs/remotes/origin/${base}`)) {
      // `git branch` refuses a branch that exists: one created meanwhile is kept as it is
      await git(['branch', '--end-of-options', base, `refs/remotes/origin/${base}`], repo).catch(() => {});
      if (await refExists(repo, `refs/heads/${base}`)) {
        log('info', `worktree: created local branch "${base}" from origin/${base}`);
        return base;
      }
    }
    throw new Error(`worktree: the base branch "${base}" exists neither locally nor on origin: the run's local merge would have no target. Create "${base}" (or set the run's base_branch to an existing branch) and start the run again.`);
  }
  if (base) {
    try {
      await fetchBase(repo, base);
    } catch (e) {
      log('warn', `worktree: could not fetch origin/${base}, using what is available locally (${e.message.split('\n')[0]})`);
    }
    const ref = await resolveBaseRef(repo, base, { remote: true });
    if (ref === base) log('warn', `worktree: origin/${base} not found, starting from the local ${base}`);
    if (ref) return ref;
    log('warn', `worktree: base "${base}" not found, starting from the repository's HEAD`);
  }
  return 'HEAD';
}

const commitCount = (n) => `${n} commit${n === 1 ? '' : 's'}`;

/**
 * The commits the local <base> and <remote>/<base> do not share, <remote>/<base> fetched first: a run's start
 * (checkLocalBase) and the Backlog's local push status (domains/local/local-push.js localStatus) read origin;
 * a fork's facts (#197: projects.readUpstreamStatus, syncForkBase) read upstream.
 * A failed fetch does not stop the comparison: the counts are then those of the last fetch.
 * @param {{ root: string, base: string, fetch?: boolean, remote?: string }} o fetch: false reads the last fetch (no network)
 * @returns {Promise<{ ahead: number, behind: number, compared: boolean, fetchError: string|null }>} compared:
 *   false when one of the two refs is missing (ahead and behind are 0 then)
 */
async function compareWithRemote({ root, base, fetch = true, remote = 'origin' }) {
  let fetchError = null;
  if (fetch) {
    await git(['fetch', '--end-of-options', remote, base], root, { timeout: FETCH_TIMEOUT_MS, auth: true })
      .catch((e) => { fetchError = e.message.split('\n')[0]; });
  }
  // asked twice before it counts as missing: a git process can die without a word on a busy machine
  const query = ['rev-list', '--left-right', '--count', `refs/heads/${base}...refs/remotes/${remote}/${base}`];
  const counts = (await tryGit(query, root)) || (await tryGit(query, root));
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [0, 0];
  return { ahead, behind, compared: !!counts, fetchError };
}
const compareWithOrigin = (o) => compareWithRemote({ ...o, remote: 'origin' });

/**
 * #805: how the local <base> stands against origin/<base>, fetched first; the base never moves here.
 * @returns {Promise<object|null>} { base, state, ahead, behind, canUpdate, reason? } with state equal | ahead |
 *   behind | diverged | no-remote | fetch-failed (`reason`: git's line; the counts: the last fetch's); canUpdate:
 *   only a base that is just behind can fast-forward. null: nothing to compare (not a repository, no such local branch).
 */
async function checkLocalBase({ repo, base }) {
  const root = await repoRoot(repo);
  if (!root || !base || !validBranchName(base) || !(await refExists(root, `refs/heads/${base}`))) return null;
  if (!(await tryGit(['remote', 'get-url', 'origin'], root))) return { base, ahead: 0, behind: 0, canUpdate: false, state: 'no-remote' };
  const { ahead, behind, compared, fetchError } = await compareWithOrigin({ root, base });
  if (fetchError || !compared) return { base, ahead, behind, canUpdate: false, state: 'fetch-failed', reason: fetchError || `origin/${base} is not tracked here` };
  const state = ahead && behind ? 'diverged' : behind ? 'behind' : ahead ? 'ahead' : 'equal';
  return { base, state, ahead, behind, canUpdate: state === 'behind' };
}

/** #805: what a check found, in one sentence, for the run's log and the question of a start; null with nothing to say. */
function baseCheckMessage(check) {
  const { base, state, ahead, behind, reason } = check || {};
  if (state === 'behind') return `the local ${base} is ${commitCount(behind)} behind origin/${base}: a run from it does not have them`;
  if (state === 'diverged') return `the local ${base} has diverged from origin/${base}: ${commitCount(ahead)} ahead and ${commitCount(behind)} behind origin/${base}. It was not moved: resolve it with Update and push on the Backlog`;
  if (state === 'fetch-failed') return `could not fetch origin/${base}, going on from the local ${base} (${reason})`;
  return null;
}

/**
 * The local <base> fast-forwarded to `target`, already fetched (#805: origin/<base>; #738: upstream/<base>), as
 * mergeLocally moves it: with `merge --ff-only` where it is checked out (never over uncommitted changes to
 * tracked files), else by moving the ref. A base with commits of its own is left alone. The commit checked is the
 * one the compare-and-swap expects: a merge that moves the base meanwhile makes it fail, and loses nothing.
 * @returns {Promise<{ moved: boolean, commit?: string, reason?: string }>}
 */
async function fastForwardBase({ repo, base, target = `refs/remotes/origin/${base}` }) {
  const root = await repoRoot(repo);
  const local = `refs/heads/${base}`;
  const name = target.replace(/^refs\/remotes\//, '');
  const commitOf = (ref) => (root ? tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root) : null);
  const old = await commitOf(local);
  const commit = await commitOf(target);
  if (!old || !commit) return { moved: false, reason: `${name} is not known here` };
  if (!(await git(['merge-base', '--is-ancestor', old, commit], root).then(() => true, () => false))) return { moved: false, reason: `the local ${base} has commits that are not in ${name}` };
  const checkout = (await listWorktrees(root)).find((w) => w.branch === base);
  if (checkout && await tryGit(['status', '--porcelain', '--untracked-files=no'], checkout.dir)) return { moved: false, reason: `${checkout.dir} has uncommitted changes on ${base}` };
  try {
    if (checkout) await git(['merge', '--ff-only', '-q', commit], checkout.dir);
    else await git(['update-ref', local, commit, old], root);
  } catch (e) {
    return { moved: false, reason: e.message.split('\n')[0] };
  }
  return { moved: true, commit };
}

/**
 * #738 Fork + PR: the fork's default branch follows the original. Fetches `upstream` <base> and `origin`
 * (the fork: its branches, a dependent item's parent among them), fast-forwards the local <base> to
 * upstream/<base> (fastForwardBase; a local <base> it cannot move is left alone, with a warning; #197: one with
 * commits of its own points to Sync with the original, the sync-fork workflow, which merges upstream/<base> into
 * it) and pushes upstream/<base> to origin's <base>. Never pushes to
 * upstream; a fetch or a push that fails only warns. → 'upstream/<base>', or null when it is not there.
 */
async function syncForkBase(root, base, log = () => {}) {
  const warn = (what, e) => log('warn', `worktree (fork): ${what} (${String(e?.message || e).split('\n')[0]})`);
  await git(['fetch', '--end-of-options', 'upstream', base], root, { timeout: FETCH_TIMEOUT_MS, auth: true }).catch((e) => warn(`could not fetch upstream/${base}`, e));
  await git(['fetch', 'origin'], root, { timeout: FETCH_TIMEOUT_MS, auth: true }).catch((e) => warn('could not fetch origin', e));
  const upstream = `refs/remotes/upstream/${base}`;
  if (!(await refExists(root, upstream))) {
    log('warn', `worktree (fork): upstream/${base} not found; is the original repository the "upstream" remote?`);
    return null;
  }
  const tip = await git(['rev-parse', upstream], root);
  if (!(await refExists(root, `refs/heads/${base}`))) {
    await tryGit(['branch', '--end-of-options', base, upstream], root);
  } else {
    const { moved, reason } = await fastForwardBase({ repo: root, base, target: upstream });
    if (!moved && /has commits that are not in/.test(reason)) {
      // #197: a fast-forward can never bring the original in: the counts (the fetch above), and the way to merge it
      // when the original has something to bring (a synced base is only ahead: nothing to point to)
      const { ahead, behind } = await compareWithRemote({ root, base, remote: 'upstream', fetch: false });
      const counts = `${commitCount(ahead)} ahead, ${commitCount(behind)} behind`;
      log('warn', `worktree (fork): ${reason}; the local ${base} was left as it is (${counts})${behind ? ': merge the original into it with Sync with the original (the sync-fork workflow) on the Projects screen' : ''}`);
    } else if (!moved) log('warn', `worktree (fork): ${reason}; the local ${base} was left as it is`);
  }
  // the fork's <base> follows the original with a fast-forward push, never forced. #197: once Sync with the
  // original pushed a <base> with the fork's own commits, origin/<base> already holds upstream/<base> (or is
  // ahead of it): nothing to push, and a push would only be refused as not a fast-forward
  if (await git(['merge-base', '--is-ancestor', upstream, `refs/remotes/origin/${base}`], root).then(() => true, () => false)) {
    log('info', `worktree (fork): origin/${base} already has upstream/${base} (${tip.slice(0, 8)}); nothing pushed`);
    return `upstream/${base}`;
  }
  await git(['push', '--end-of-options', 'origin', `${upstream}:refs/heads/${base}`], root, { timeout: FETCH_TIMEOUT_MS, auth: true })
    .then(() => log('info', `worktree (fork): origin/${base} synced with upstream/${base} (${tip.slice(0, 8)})`), (e) => warn(`could not push ${base} to origin (the fork)`, e));
  return `upstream/${base}`;
}

// #738: the start point of a Fork + PR run: the fork synced (syncForkBase), then origin/<parentBranch> (a
// dependent roadmap item starts from its parent's branch on the fork) or upstream/<base>; else baseRef's
async function forkBaseRef(root, base, parentBranch, log) {
  const synced = base ? await syncForkBase(root, base, log) : null;
  if (parentBranch) {
    const parent = await localParentRef(root, parentBranch);
    if (parent) return parent;
    log('warn', `worktree (fork): the parent branch "${parentBranch}" is not on origin; starting from the base`);
  }
  return synced || baseRef(root, base, log, { remote: true });
}

// #807: the start point of a stacked Remote run: origin/<parentBranch> (the previous stage's branch), fetched;
// a missing one warns and starts from the base (baseRef)
async function stackRef(root, base, parentBranch, log) {
  if (validBranchName(parentBranch)) {
    await git(['fetch', '--end-of-options', 'origin', parentBranch], root, { timeout: FETCH_TIMEOUT_MS, auth: true })
      .catch((e) => log('warn', `worktree: could not fetch origin/${parentBranch} (${e.message.split('\n')[0]})`));
    const parent = await localParentRef(root, parentBranch);
    if (parent) return parent;
  }
  log('warn', `worktree: the parent branch "${parentBranch}" is not on origin; starting from the base`);
  return baseRef(root, base, log, { remote: true });
}

// a rebase of the run's branch (`args` after `rebase`); a conflict aborts it and throws, the branch left as it was
async function rebaseOrAbort(root, dir, args, onto) {
  try {
    await git([...(await identityArgs(root)), 'rebase', ...args], dir);
  } catch (e) {
    const files = String(await tryGit(['diff', '--name-only', '--diff-filter=U'], dir) || '').split('\n').filter(Boolean);
    if (await rebaseInProgress(dir)) await tryGit(['rebase', '--abort'], dir);
    throw new Error(`restack: the branch conflicts with ${onto}${files.length ? ` in ${files.join(', ')}` : ''}; it was left as it was (${String(e.message).split('\n')[0]}).`);
  }
  return git(['rev-parse', 'HEAD'], dir);
}

/**
 * #738 "wait and rebase": once a dependent item's parent merged upstream, the run's branch (its commits
 * after origin/<parentBranch>) is rebased onto the synced upstream/<base>; the branch keeps its name. A
 * conflict aborts the rebase and throws, leaving the branch as it was. Nothing is pushed to upstream.
 * #807 `fork: false` (a stacked Remote run whose parent merged, by a merge commit or a squash): onto the
 * fetched origin/<base>, the parent's commits never repeated (only those after origin/<parentBranch>).
 * @returns {Promise<{ base: string, baseCommit: string, commit: string }>} the base and new HEAD
 */
async function restackOnBase({ repo, dir, base, parentBranch, fork = true, log = () => {} }) {
  checkBase(base);
  const root = await repoRoot(repo);
  if (!root) throw new Error(`restack: ${repo} is not a git repository.`);
  let onto;
  if (fork) {
    onto = await syncForkBase(root, base, log);
    if (!onto) throw new Error(`restack: upstream/${base} was not found.`);
  } else {
    await git(['fetch', '--end-of-options', 'origin', base], root, { timeout: FETCH_TIMEOUT_MS, auth: true })
      .catch((e) => log('warn', `restack: could not fetch origin/${base} (${e.message.split('\n')[0]})`));
    if (!await refExists(root, `refs/remotes/origin/${base}`)) throw new Error(`restack: origin/${base} was not found.`);
    onto = `origin/${base}`;
  }
  const parent = await localParentRef(root, parentBranch);
  const baseCommit = await git(['rev-parse', onto], root);
  const commit = await rebaseOrAbort(root, dir, parent ? ['--onto', baseCommit, parent] : [baseCommit], onto);
  log('info', `restack: rebased onto ${onto}${parent ? ` (the commits after ${parent})` : ''}, now at ${commit.slice(0, 8)}`);
  return { base: onto, baseCommit, commit };
}

/**
 * #807: a stacked run follows its parent's branch: fetched, and the run's branch rebased onto its new
 * commits (origin/<parentBranch>); the branch keeps its name. A conflict aborts the rebase and throws;
 * a fetch that fails (the network) is no conflict: logged, nothing moves, the next poll tries again.
 * @returns {Promise<{ base: string, baseCommit?: string, commit: string, moved: boolean }>} the base, new HEAD and whether it changed
 */
async function restackOnParent({ repo, dir, parentBranch, log = () => {} }) {
  if (!validBranchName(parentBranch)) throw new Error(`restack: "${parentBranch}" is not a valid branch name.`);
  const root = await repoRoot(repo);
  if (!root) throw new Error(`restack: ${repo} is not a git repository.`);
  const onto = `origin/${parentBranch}`;
  const before = await git(['rev-parse', 'HEAD'], dir);
  try {
    await git(['fetch', '--end-of-options', 'origin', parentBranch], root, { timeout: FETCH_TIMEOUT_MS, auth: true });
  } catch (e) {
    log('warn', `restack: could not fetch ${onto} (${String(e?.message || e).split('\n')[0]}); trying again on the next check`);
    return { base: onto, commit: before, moved: false };
  }
  const baseCommit = await git(['rev-parse', onto], root);
  const commit = await rebaseOrAbort(root, dir, [baseCommit], onto);
  if (commit !== before) log('info', `restack: rebased onto ${onto}, now at ${commit.slice(0, 8)}`);
  return { base: onto, baseCommit, commit, moved: commit !== before };
}

/**
 * Creates (or, when resuming, reuses/recreates) the run's worktree.
 * @param {object} o
 * @param {string} o.repo    repository folder (a subfolder of a repository also works)
 * @param {string} o.base    base branch (fetched from origin)
 * @param {string} o.dir     worktree folder, e.g. <workspace>/worktrees/<run_id>
 * @param {string} [o.branch] resume: the previous run's branch, used if the folder has to be recreated
 * @param {Function} [o.log] (level, message)
 * @param {boolean} [o.remote] false: start from the local base, as it is (#805: origin/<base> is fetched only
 *   to say how far behind it is)
 * @param {boolean} [o.fork] #738 Fork + PR: sync the fork's <base> with upstream's first (syncForkBase) and
 *   start from upstream/<base>
 * @param {string} [o.parentBranch] #738 fork mode: a dependent item starts from origin/<parentBranch>; #807 Remote
 *   mode too: a stacked item
 * @param {boolean} [o.compareBase] #805 false: a local worktree skips checkLocalBase (the run's base checkout)
 * @returns {Promise<object|null>} { dir, workDir, repo, base, remote, fork, ref, commit, reused, recreated,
 *   baseCheck (#805: a new local worktree's checkLocalBase), gitDir and commonDir (#116: the worktree's git dir
 *   and the repository's common git dir, canonical) } or null when `repo` is not a git repository (the
 *   caller then works in the repository folder).
 */
async function prepareWorktree({ repo, base, dir, branch = null, log = () => {}, remote = true, fork = false, parentBranch = null, compareBase = true }) {
  checkBase(base);
  const root = await repoRoot(repo);
  if (!root) return null;
  // canonical on both sides: a relative path between a short (8.3) or symlinked spelling and
  // git's long one would climb out of the repository
  dir = canonicalPath(dir);
  // repo_path may point to a subfolder of the repository: keep the same subfolder in the worktree
  const workDir = (d) => path.join(d, path.relative(root, canonicalPath(repo)));
  await tryGit(['worktree', 'prune'], root); // forget worktrees whose folder is gone
  const info = { dir, workDir: workDir(dir), repo: root, base: base || null, remote, ...(fork ? { fork: true } : {}), reused: false, recreated: false };

  if (await isWorktree(root, dir)) {
    info.reused = true;
    info.ref = (await listWorktrees(root)).find((w) => samePath(w.dir, dir))?.branch || null;
  } else {
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`worktree: ${dir} exists and is not a worktree of ${root}.`);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    if (branch && await refExists(root, `refs/heads/${branch}`)) {
      // resume: back to the previous run's branch; detached if it is checked out somewhere else
      const other = (await listWorktrees(root)).find((w) => w.branch === branch);
      await git(['worktree', 'add', ...(other ? ['--detach'] : []), dir, branch], root);
      if (other) log('warn', `worktree: branch ${branch} is checked out at ${other.dir}; the recreated worktree is detached at it`);
      info.ref = branch;
      info.recreated = true;
    } else {
      if (compareBase && !remote && !fork && base && !branch) {
        info.baseCheck = await checkLocalBase({ repo: root, base });
        const said = baseCheckMessage(info.baseCheck);
        if (said) log('warn', `worktree: ${said}`);
      }
      info.ref = fork ? await forkBaseRef(root, base, parentBranch, log)
        : remote && parentBranch ? await stackRef(root, base, parentBranch, log) : await baseRef(root, base, log, { remote });
      info.baseRef = info.ref;
      await git(['worktree', 'add', '--detach', dir, info.ref], root);
      info.recreated = !!branch;
    }
  }
  info.commit = await tryGit(['rev-parse', 'HEAD'], dir);
  if (info.baseRef) info.baseCommit = info.commit;
  else {
    info.baseRef = await resolveWorktreeBaseRef(root, base, { remote, fork, parentBranch });
    if (info.baseRef) info.baseCommit = await tryGit(['rev-parse', '--verify', `${info.baseRef}^{commit}`], root);
  }
  // #116: where the worktree's git metadata lives (outside its folder for a linked worktree): a sandboxed
  // writing agent (Codex workspace-write) must be allowed to write there to create its branch and commit
  const gitDir = await tryGit(['rev-parse', '--absolute-git-dir'], dir);
  const commonDir = await tryGit(['rev-parse', '--git-common-dir'], dir);
  info.gitDir = gitDir ? canonicalPath(gitDir) : null;
  info.commonDir = commonDir ? canonicalPath(path.resolve(dir, commonDir)) : null;
  return info;
}

/**
 * True when `branch` is in `base`: an ancestor (merge / rebase / fast-forward) or its whole diff
 * is already there as one commit (squash merge: `git cherry` against a synthetic squash commit).
 */
async function isMerged(repo, branch, base) {
  if (!(await refExists(repo, branch)) || !(await refExists(repo, base))) return false;
  if (await git(['merge-base', '--is-ancestor', branch, base], repo).then(() => true, () => false)) return true;
  const mb = await tryGit(['merge-base', base, branch], repo);
  if (!mb) return false;
  // throwaway commit (no ref points at it): its own identity, so a machine without
  // user.name/user.email configured (e.g. CI) can still run the check
  const squash = await tryGit(['-c', 'user.name=multiagent', '-c', 'user.email=multiagent@localhost', 'commit-tree', `${branch}^{tree}`, '-p', mb, '-m', 'squash check'], repo);
  const cherry = squash && await tryGit(['cherry', base, squash], repo);
  return !!cherry && cherry.startsWith('-');
}

/**
 * Removes the worktree (uncommitted changes included) and deletes its local branch if it is
 * merged into origin/<base> (fetched first) or the local <base>. An unmerged branch is kept.
 * @returns {Promise<{ removed: boolean, branch: string|null, branchDeleted: boolean }>}
 */
async function removeWorktree({ repo, dir, base, log = () => {}, remote = true }) {
  dir = canonicalPath(dir); // the spelling git registered the worktree with
  if (base && !validBranchName(base)) {
    // the worktree still goes; its branch is kept, as with no base to compare with (SEC-23)
    log('warn', `worktree: "${base}" is not a valid branch name; the base is ignored`);
    base = null;
  }
  const branch = fs.existsSync(dir) ? await currentBranch(dir) : null;
  // the shared dependency cache (#198): its links go first, so no delete below ever follows one;
  // #200: a `target` link into the shared Rust build cache too
  unlinkDeps(dir);
  unlinkBuildTarget(dir);
  await git(['worktree', 'remove', '--force', dir], repo).catch((e) => {
    // not registered any more (or locked by a process): delete the folder itself
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* in use: kept */ }
    log('warn', `worktree: ${e.message.split('\n')[0]}`);
  });
  await tryGit(['worktree', 'prune'], repo);
  let branchDeleted = false;
  if (branch) {
    // local workflows merge into the local base (see mergeLocally): compare with it, not origin
    if (base && remote) await tryGit(['fetch', '--end-of-options', 'origin', base], repo, { timeout: FETCH_TIMEOUT_MS, auth: true });
    const into = base && remote && (await refExists(repo, `origin/${base}`)) ? `origin/${base}` : base;
    if (into && await isMerged(repo, branch, into)) {
      branchDeleted = !!(await tryGit(['branch', '-D', branch], repo));
    } else {
      log('info', `worktree: branch ${branch} is not merged into ${into || 'the base'}; kept`);
    }
  }
  return { removed: !fs.existsSync(dir), branch, branchDeleted };
}

/**
 * The worktree's branch; a detached worktree gets one first (#202, #188): run/<run id>, with a suffix
 * when that branch already exists. Used when a run ends (saveWork) and before its PR steps.
 * @returns {Promise<string>}
 */
async function runBranch({ dir, runId }) {
  let branch = await currentBranch(dir);
  if (!branch) {
    branch = `run/${runId}`;
    if (await refExists(dir, `refs/heads/${branch}`)) branch = `${branch}-${Date.now().toString(36)}`;
    await git(['switch', '-q', '-c', branch], dir);
  }
  return branch;
}

// The commit that keeps an ended run's uncommitted work (a resume restores it); WIP_SUBJECT: history-clean.js
const wipMessage = (runId) => `${WIP_SUBJECT} ${runId}\n\nSaved by the orchestrator when the run ended without success, before its worktree folder was removed. Resume from step restores it as uncommitted work.`;

/**
 * Keeps an ended run's work on its branch (#202): a detached worktree gets a branch first
 * (run/<run id>), then any uncommitted change becomes one WIP commit naming the run.
 * @returns {Promise<{ branch: string, wipCommit: string|null }>}
 */
async function saveWork({ dir, runId }) {
  const branch = await runBranch({ dir, runId });
  unlinkDeps(dir); // the shared dependency cache's links are never committed
  if (!(await git(['status', '--porcelain'], dir))) return { branch, wipCommit: null };
  await git(['add', '-A'], dir);
  await git([...(await identityArgs(dir)), '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', wipMessage(runId)], dir);
  return { branch, wipCommit: await git(['rev-parse', 'HEAD'], dir) };
}

/**
 * An ended run without success (#202): its work goes to its branch (saveWork), then its folder is
 * removed; the branch is never deleted. A folder that cannot be committed is kept (nothing is lost).
 * @returns {Promise<{ removed: boolean, branch: string, wipCommit: string|null }>}
 */
async function retireWorktree({ repo, dir, runId, log = () => {} }) {
  dir = canonicalPath(dir);
  const { branch, wipCommit } = await saveWork({ dir, runId });
  if (wipCommit) log('info', `worktree: uncommitted work saved as ${wipCommit.slice(0, 8)} on ${branch}`);
  const r = await removeWorktree({ repo, dir, log });
  return { removed: r.removed, branch, wipCommit };
}

/**
 * Resume (#202): a worktree recreated from a branch whose tip is a WIP commit gets that work back
 * as uncommitted (staged) changes. true when it did.
 */
async function restoreWork(dir) {
  const subject = await tryGit(['log', '-1', '--format=%s'], dir);
  if (!subject || !subject.startsWith(`${WIP_SUBJECT} `)) return false;
  return (await tryGit(['reset', '-q', '--soft', 'HEAD~1'], dir)) !== null;
}

/**
 * The run's checkout of the base (#198), for the test writer's pre-existing-failure check:
 * <worktreesDir>/<run_id>-base, detached at the current base (refreshed when reused, since the
 * local base moves with local merges). Never a branch; removed with the run's worktree.
 * @returns {Promise<object|null>} as prepareWorktree; null when `repo` is not a git repository
 */
async function prepareBaseWorktree({ repo, base, dir, log = () => {}, remote = true }) {
  const info = await prepareWorktree({ repo, base, dir, log, remote, compareBase: false });
  if (info?.reused) {
    info.ref = await baseRef(info.repo, base, log, { remote });
    await git(['checkout', '--detach', '--force', info.ref], info.dir);
    info.commit = await tryGit(['rev-parse', 'HEAD'], info.dir);
  }
  return info;
}

// A rebase stopped half-way (a conflict) leaves one of these folders in the worktree's own git dir
// (`gitDir`, absolute: a linked worktree's, not the main checkout's) → its path, or null. The one
// rule for "a rebase is in progress" (rebaseInProgress, run/rebase-guard.js, test-paths.js #252).
// The path keeps gitDir's spelling: git writes C:/Users/... on Windows, and path.join would turn it
// into C:\Users\..., so the same folder would have two spellings (#501).
function rebaseDirIn(gitDir) {
  if (!gitDir) return null;
  const sep = gitDir.includes('/') ? '/' : path.sep;
  const base = gitDir.replace(/[\\/]+$/, '');
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const dir = `${base}${sep}${name}`;
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}
// the same for the work tree at `dir` → the rebase folder, or null (none, or not a git folder)
const rebaseDir = async (dir) => rebaseDirIn(await tryGit(['rev-parse', '--absolute-git-dir'], dir));
const rebaseInProgress = async (dir) => !!(await rebaseDir(dir));

// Rebases the worktree's HEAD onto <ref> (mergeLocally, syncWithBase #403). A failure lists the
// unmerged files (none: not a conflict) and aborts a rebase left in progress → { ok, files, error
// (git's first line), aborted (false: the worktree is still mid-rebase) }
async function rebaseOnto(dir, ref, root) {
  try {
    await git([...(await identityArgs(root)), 'rebase', ref], dir);
    return { ok: true, files: [], error: null, aborted: true };
  } catch (e) {
    const files = String(await tryGit(['diff', '--name-only', '--diff-filter=U'], dir) || '').split('\n').filter(Boolean);
    if (await rebaseInProgress(dir)) await tryGit(['rebase', '--abort'], dir);
    return { ok: false, files, error: String(e.message).split('\n')[0], aborted: !(await rebaseInProgress(dir)) };
  }
}

// #279: the engine's merge commits are Conventional Commits too (git's default "Merge branch …" is not)
const mergeMessage = (ref, branch) => `chore: merge ${ref}${branch ? ` into ${branch}` : ''}`;

// #197: merges <ref> into the worktree's HEAD (a merge commit; syncWithBase keepMerges). A failure lists the
// unmerged files and aborts the merge left in progress → { ok, files, error, aborted } like rebaseOnto
async function mergeInto(dir, ref, root) {
  try {
    await git([...(await identityArgs(root)), 'merge', '-m', mergeMessage(ref, await currentBranch(dir)), '--end-of-options', ref], dir);
    return { ok: true, files: [], error: null, aborted: true };
  } catch (e) {
    const files = String(await tryGit(['diff', '--name-only', '--diff-filter=U'], dir) || '').split('\n').filter(Boolean);
    const inProgress = async () => !!(await tryGit(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], dir));
    if (await inProgress()) await tryGit(['merge', '--abort'], dir);
    return { ok: false, files, error: String(e.message).split('\n')[0], aborted: !(await inProgress()) };
  }
}

/**
 * Merges the run's branch into the local base branch, without GitHub/GitLab and without pushing
 * (orchestrator.worktree.remote: false + a transition with `merge: local`).
 *   1. the run's worktree must be on a branch with everything committed;
 *   2. the branch is rebased onto the local base when the base moved (another local merge); a
 *      conflict aborts the rebase and fails with the conflicting files, leaving the branch as it was;
 *   3. the base is fast-forwarded to the branch: with `git merge --ff-only` in the worktree where
 *      the base is checked out (refused when that checkout has uncommitted changes to tracked
 *      files), or by moving the ref (compare-and-swap) when it is checked out nowhere.
 * History stays linear and nothing else is touched: no push, no fetch.
 * #197 keepMerges (the transition's `keep_merges: true`, workflows/sync-fork.yaml): step 2 merges the moved base
 * into the branch instead (a merge commit), so a branch that carries a merge (the original merged into a fork)
 * keeps it; a rebase would replay the merged commits as copies and drop its conflict resolutions.
 * #425 refuseWip (default on): a branch that still has a work-in-progress commit is refused (error code
 * wip_commits); off for a workflow with no clean_history step to clean it (run/transitions.js mergeWorktreeLocally).
 * #467 issues: the run's issue numbers; the last commit gets `Closes #<n>` for each one no commit of the branch
 * closes (closing-trailer.js ensureClosingTrailer), before the base moves.
 * @returns {Promise<{ branch, base, commit, checkout, rebased, merged?, closes_added? }>} merged: only with keepMerges;
 *   closes_added: the issue numbers whose line the engine added
 */
async function mergeLocally({ repo, dir, base, log = () => {}, keepMerges = false, refuseWip = true, issues = [] }) {
  const root = await repoRoot(repo);
  if (!root) throw new Error(`local merge: ${repo} is not a git repository.`);
  // #394 code: base_missing: the workflow's merge_blocked gate says Approve fails again until the base exists
  if (!base || !(await refExists(root, `refs/heads/${base}`))) throw Object.assign(new Error(`local merge: the local branch "${base}" does not exist.`), { code: 'base_missing' });
  const branch = await currentBranch(dir);
  if (!branch) throw Object.assign(new Error(`local merge: the run's worktree is on no branch (detached HEAD), so nothing was merged into ${base}. This is a problem of Craftorio, not of your checkout: merging again would fail the same way.`), { code: 'detached_head' });
  if (branch === base) throw new Error(`local merge: the run's worktree is on ${base} itself.`);
  if (await tryGit(['status', '--porcelain', '--untracked-files=no'], dir)) {
    throw new Error(`local merge: the run's worktree has uncommitted changes on ${branch}; commit them first.`);
  }
  // #425: a work-in-progress commit never lands (the clean_history step squashes them first). keepMerges
  // (sync-fork) carries the original's commits, not the run's own: not checked
  const wip = keepMerges || !refuseWip ? [] : await wipCommits({ dir, base });
  if (wip.length) {
    throw Object.assign(new Error(`local merge: ${branch} still has ${wip.length} work-in-progress commit(s) (${wip.map((c) => `${c.sha.slice(0, 8)} "${c.subject}"`).join(', ')}); clean its history first. ${base} was not touched.`), { code: 'wip_commits' });
  }
  let rebased = false;
  let merged = false;
  const moved = !(await git(['merge-base', '--is-ancestor', base, branch], root).then(() => true, () => false));
  if (moved && keepMerges) {
    log('info', `local merge: ${base} moved since ${branch} started; merging it into ${branch} (its merges kept)`);
    try {
      await git([...(await identityArgs(root)), 'merge', '-m', mergeMessage(base, branch), '--end-of-options', base], dir);
    } catch {
      const files = String(await tryGit(['diff', '--name-only', '--diff-filter=U'], dir) || '').split('\n').filter(Boolean);
      await tryGit(['merge', '--abort'], dir);
      throw new Error(`local merge: ${branch} conflicts with the local ${base}${files.length ? ` in ${files.join(', ')}` : ''}. The branch was left as it was; merge ${base} into it, resolve the conflict and merge again.`);
    }
    merged = true;
  } else if (moved) {
    log('info', `local merge: ${base} moved since ${branch} started; rebasing ${branch} onto it`);
    const r = await rebaseOnto(dir, base, root);
    if (!r.ok) {
      const list = r.files;
      throw new Error(`local merge: ${branch} conflicts with the local ${base}${list.length ? ` in ${list.join(', ')}` : ''}. The branch was left as it was; resolve the conflict on it and merge again.`);
    }
    rebased = true;
  }
  // #467: the run's issues close when the base is pushed only if a commit says so: the last commit gets the
  // `Closes #<n>` lines no commit carries (after the history cleanup and the rebase, before the base moves)
  const closes = await ensureClosingTrailer({ dir, base, issues, root });
  if (closes.length) log('info', `local merge: no commit of ${branch} closed ${closes.map((n) => `#${n}`).join(', ')}; added ${closes.map((n) => `"Closes #${n}"`).join(', ')} to its last commit`);
  const commit = await git(['rev-parse', `refs/heads/${branch}`], root);
  const checkout = (await listWorktrees(root)).find((w) => w.branch === base);
  if (checkout) {
    if (await tryGit(['status', '--porcelain', '--untracked-files=no'], checkout.dir)) {
      throw new Error(`local merge: ${checkout.dir} has uncommitted changes on ${base}; commit or stash them, then merge again.`);
    }
    await git(['merge', '--ff-only', branch], checkout.dir);
  } else {
    const old = await git(['rev-parse', `refs/heads/${base}`], root);
    await git(['update-ref', `refs/heads/${base}`, commit, old], root);
  }
  log('info', `local merge: ${base} fast-forwarded to ${branch} (${commit.slice(0, 8)})${checkout ? ` in ${checkout.dir}` : ''}; nothing pushed`);
  return { branch, base, commit, checkout: checkout?.dir || null, rebased, ...(keepMerges ? { merged } : {}), ...(closes.length ? { closes_added: closes } : {}) };
}

/**
 * Brings the local base into the run's branch before a suite or E2E round (#403): when the local
 * <base> moved past the branch's fork point, the worktree's HEAD (its branch, or the detached HEAD)
 * is rebased onto it, as mergeLocally does at the end. A conflict aborts the rebase and leaves the
 * branch as it was; uncommitted changes to tracked files or a rebase that fails for another reason (a
 * locked file, a hook) skip it; a rebase that cannot be aborted is `blocked` (a half-rebased tree is
 * never tested). The base is never modified, nothing is fetched or pushed.
 * @returns {Promise<object|null>} null without a git repository or a local base; else { moved,
 *   conflict, files, skipped, blocked, base, base_commit (the base commit the HEAD now sits on), from, to,
 *   count, commits: ['<sha> <subject>', ...] (the base commits brought in, or that did not apply), merged }
 * #197 keepMerges (a suite step's `keep_merges: true`, workflows/sync-fork.yaml): the moved base is merged
 * into the HEAD (a merge commit) instead of rebasing it, so a branch that carries a merge keeps it and its
 * conflict resolutions; a conflict aborts the merge the same way.
 */
async function syncWithBase({ repo, dir, base, keepMerges = false }) {
  const root = await repoRoot(repo);
  const ref = `refs/heads/${base}`;
  if (!root || !base || !(await refExists(root, ref))) return null;
  const from = await git(['rev-parse', 'HEAD'], dir);
  const tip = await git(['rev-parse', ref], root);
  const result = { moved: false, conflict: false, files: [], skipped: null, blocked: null, base, base_commit: tip, from, to: from, count: 0, commits: [] };
  if ((await currentBranch(dir)) === base) return result;
  if (await git(['merge-base', '--is-ancestor', ref, 'HEAD'], dir).then(() => true, () => false)) return result;
  result.base_commit = await tryGit(['merge-base', ref, 'HEAD'], dir);
  result.count = Number(await tryGit(['rev-list', '--count', `HEAD..${ref}`], dir)) || 0;
  result.commits = String(await tryGit(['log', '--max-count=10', '--format=%h %s', `HEAD..${ref}`], dir) || '').split('\n').filter(Boolean);
  if (await tryGit(['status', '--porcelain', '--untracked-files=no'], dir)) {
    result.skipped = 'the worktree has uncommitted changes';
    return result;
  }
  const r = keepMerges ? await mergeInto(dir, ref, root) : await rebaseOnto(dir, ref, root);
  const how = keepMerges ? 'merge of' : 'rebase onto';
  if (!r.ok) {
    if (!r.aborted) result.blocked = `the ${how} ${base} failed (${r.error}) and could not be aborted: the worktree ${dir} is mid-${keepMerges ? 'merge' : 'rebase'}; run \`git ${keepMerges ? 'merge' : 'rebase'} --abort\` there, then resume`;
    else if (r.files.length) { result.conflict = true; result.files = r.files; }
    else result.skipped = `the ${keepMerges ? 'merge' : 'rebase'} failed: ${r.error}`;
    return result;
  }
  result.moved = true;
  if (keepMerges) result.merged = true;
  result.base_commit = tip;
  result.to = await git(['rev-parse', 'HEAD'], dir);
  return result;
}

// The run's scratch workspace (<run>/scratch, #120) goes with its worktree; the run's logs/ and
// evidence/ (its screenshots, #146) stay. A folder still locked (a program left running) is left for the
// next cleanup. true when it was removed.
function removeScratch(runDir) {
  const dir = path.join(runDir, 'scratch');
  if (!fs.existsSync(dir)) return false;
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); return true; } catch { return false; }
}

// The run's temp folder (<run>/tmp, TMP/TEMP/TMPDIR of its processes, #414) goes when the run ends,
// like its scratch workspace. A folder still locked is left for the next cleanup. true when removed.
function removeRunTmp(runDir) {
  const dir = path.join(runDir, 'tmp');
  if (!fs.existsSync(dir)) return false;
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); return true; } catch { return false; }
}

// A folder younger than this that git does not know may be a worktree being created right now.
const ORPHAN_AGE_MS = 3600e3;
// How long the scratch workspace of an ended run without a worktree folder stays (#201).
const SCRATCH_DAYS = 3;

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

// A human gate asked and never answered (approval.requested without approval.resolved).
function openGate(runDir) {
  let text = '';
  try { text = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8'); } catch { return false; }
  const open = new Set();
  for (const line of text.split('\n')) {
    if (!line.includes('"approval.')) continue;
    try {
      const ev = JSON.parse(line);
      if (ev.type === 'approval.requested') open.add(ev.approval_id);
      else if (ev.type === 'approval.resolved') open.delete(ev.approval_id);
    } catch { /* a line being written */ }
  }
  return open.size > 0;
}

// What the cleanup may do with a run folder: { exists, live, endedAt, status }. live: no summary.json and
// either an owner process alive (this one or another app process, #112) or a human gate waiting; or a
// run that ended paused (#368): Resume continues in its folder, so it stays as it is. #789: a paused
// run a later run continued (`resumed`, its summary's resumed_by.run_id) stays live as long as that run
// is (live, paused, or itself resumed by a live one): the chain works in this run's worktree folder.
function runState(runDir, seen = new Set()) {
  if (!fs.existsSync(runDir)) return { exists: false, live: false, endedAt: 0 };
  const summary = readJson(path.join(runDir, 'summary.json'));
  const endedAt = Date.parse(summary?.finished_at || '') || mtime(path.join(runDir, 'events.jsonl'));
  if (summary) {
    const by = summary.status === 'resumed' && !seen.has(runDir) && summary.resumed_by?.run_id; // seen: stops a loop
    const live = summary.status === 'paused' || (!!by && runState(path.join(path.dirname(runDir), path.basename(String(by))), seen.add(runDir)).live);
    return { exists: true, live, endedAt, status: summary.status || null };
  }
  return { exists: true, live: ownerAlive(readOwner(runDir)) || openGate(runDir), endedAt, status: null };
}

// The worktree folders live runs work in (their worktree.ready events), whatever the folder's name:
// a resumed run reuses the folder named after the run it resumes, whose own run folder has ended
// (claimed from its workflow.started already, before its worktree.ready).
function liveWorktrees(runsDir, worktreesDir) {
  return worktreeRuns(runsDir, worktreesDir, { liveOnly: true }).flatMap((r) => r.dirs);
}

// #406: the worktree folders each run works or worked in, [{ runId, dirs, live }] (live as in
// liveWorktrees). A run without summary.json from its events, an ended one from its summary. `since`:
// only the runs whose id (it starts with the run's start time) is not older; `liveOnly`: live runs only.
// An ended run's dirs are cached by its summary.json path and mtime (the stray check reads them every minute).
const endedDirs = new Map();
function worktreeRuns(runsDir, worktreesDir, { since = '', liveOnly = false } = {}) {
  let names = [];
  try { names = fs.readdirSync(runsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name >= since).map((d) => d.name); } catch { names = []; }
  const resumedDir = (from) => from?.run_id && path.join(worktreesDir, String(from.run_id));
  const runs = [];
  for (const name of names) {
    const runDir = path.join(runsDir, name);
    const summaryFile = path.join(runDir, 'summary.json');
    if (fs.existsSync(summaryFile)) {
      if (liveOnly) continue;
      const at = mtime(summaryFile);
      let cached = endedDirs.get(summaryFile);
      if (!cached || cached.at !== at) {
        const summary = readJson(summaryFile);
        // the engine's summary has no resumed_from: a resumed run's worktree.dir is the reused folder
        cached = { at, dirs: [summary?.worktree?.dir, summary?.worktree?.work_dir].filter(Boolean) };
        endedDirs.set(summaryFile, cached);
      }
      runs.push({ runId: name, live: false, dirs: cached.dirs });
      continue;
    }
    const live = runState(runDir).live;
    if (liveOnly && !live) continue;
    let text = '';
    try { text = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8'); } catch { continue; }
    const dirs = [];
    for (const line of text.split('\n')) {
      if (!line.includes('"worktree.ready"') && !line.includes('"resumed_from"')) continue;
      try {
        const ev = JSON.parse(line);
        if (ev.type === 'worktree.ready') dirs.push(ev.dir, ev.work_dir);
        else if (ev.type === 'workflow.started') dirs.push(resumedDir(ev.resumed_from));
      } catch { /* a line being written */ }
    }
    runs.push({ runId: name, live, dirs: dirs.filter(Boolean) });
  }
  return runs;
}

// Records a worktree the cleanup removed in its run (events.jsonl, and summary.json when there).
function recordRemoved(runDir, { dir, branch, wipCommit }) {
  try {
    fs.appendFileSync(path.join(runDir, 'events.jsonl'), JSON.stringify({ ts: new Date().toISOString(), type: 'worktree.removed', dir, removed: true, branch, branch_deleted: false, wip_commit: wipCommit, by: 'cleanup' }) + '\n');
    const file = path.join(runDir, 'summary.json');
    const summary = readJson(file);
    if (summary?.worktree) fs.writeFileSync(file, JSON.stringify({ ...summary, worktree: { ...summary.worktree, branch, removed: true } }, null, 2));
  } catch { /* the run folder went away */ }
}

/**
 * Cleanup of <workspace>/worktrees and of the runs' scratch workspaces, at app start and then
 * periodically (#202, #201). Never touches `active` folders (runs of this process: a list, or a
 * function re-read before each folder since a run may start during the pass), nor the folder of a
 * run live in another app process or waiting at a human gate (by name, or named in its
 * worktree.ready: a resumed run works in the folder of the run it resumes). The worktree of any other run (succeeded,
 * failed, cancelled, interrupted) goes, its work kept on its branch (retireWorktree); the branch is
 * never deleted here. Folders git does not know (e.g. shots-*) go once older than an hour. A folder
 * a process still holds (EBUSY) stays for the next cleanup. The scratch and the temp folder (#414)
 * of an ended run go with its worktree, or `scratchDays` after the run ended without a worktree folder.
 * @returns {Promise<string[]>} removed folders
 */
async function cleanupWorktrees(/** @type {{ worktreesDir: string, runsDir: string, active?: string[] | (() => string[]), scratchDays?: number, log?: (line: any) => void }} */ { worktreesDir, runsDir, active = [], scratchDays = SCRATCH_DAYS, log = () => {} }) {
  let names = [];
  try { names = fs.readdirSync(worktreesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { names = []; }
  const removed = [];
  for (const name of names) {
    const dir = path.join(worktreesDir, name);
    const inUse = [...(typeof active === 'function' ? active() : active), ...liveWorktrees(runsDir, worktreesDir)];
    if (inUse.some((a) => a && samePath(a, dir))) continue;
    // <run_id>-base: the run's checkout of the base (#198), gone once its run is not live; #736: and
    // <run_id>-green, its checkout of the base's last green commit
    const baseOf = /-(base|green)$/.test(name) ? name.replace(/-(base|green)$/, '') : null;
    const runDir = path.join(runsDir, baseOf || name);
    const run = runState(runDir);
    if (run.live) continue;
    const common = await tryGit(['rev-parse', '--git-common-dir'], dir);
    const repo = common && canonicalPath(path.dirname(path.resolve(dir, common)));
    const young = Date.now() - Math.max(mtime(path.join(runDir, 'events.jsonl')), mtime(dir)) < ORPHAN_AGE_MS;
    try {
      if (!repo || !(await isWorktree(repo, dir))) {
        if (young) continue; // may be a worktree being created right now
        unlinkDeps(dir);
        unlinkBuildTarget(dir);
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      } else if (baseOf || run.status === 'success') {
        // a base checkout, or a succeeded run whose removal failed: nothing of its own to keep
        await removeWorktree({ repo, dir, log });
      } else {
        if (!run.exists && young) continue; // no run folder yet: may be a run starting
        const r = await retireWorktree({ repo, dir, runId: name, log });
        if (r.removed && run.exists) recordRemoved(runDir, { dir: canonicalPath(dir), branch: r.branch, wipCommit: r.wipCommit });
      }
    } catch (e) {
      log('warn', `worktree: could not clean up ${dir}: ${e.message.split('\n')[0]}`);
    }
    if (fs.existsSync(dir)) continue; // locked by a process: the worktree and its scratch stay for the next cleanup
    if (!baseOf) {
      removeScratch(runDir);
      removeRunTmp(runDir);
    }
    removed.push(dir);
    log('info', `worktree: removed ${dir}`);
  }
  removeEndedRunFolders({ worktreesDir, runsDir, scratchDays, log });
  return removed;
}

// #201, #414: the scratch workspace and the temp folder of an ended run whose worktree folder is
// already gone, `scratchDays` after it ended (a live run or one waiting at a gate keeps them).
function removeEndedRunFolders({ worktreesDir, runsDir, scratchDays, log }) {
  let runNames = [];
  try { runNames = fs.readdirSync(runsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { runNames = []; }
  for (const name of runNames) {
    const runDir = path.join(runsDir, name);
    const left = ['scratch', 'tmp'].some((d) => fs.existsSync(path.join(runDir, d)));
    if (!left || fs.existsSync(path.join(worktreesDir, name))) continue;
    const run = runState(runDir);
    if (run.live || Date.now() - run.endedAt < scratchDays * 864e5) continue;
    if (removeScratch(runDir)) log('info', `worktree: removed the scratch workspace of ended run ${name}`);
    if (removeRunTmp(runDir)) log('info', `worktree: removed the temp folder of ended run ${name}`);
  }
}

module.exports = {
  prepareWorktree, removeWorktree, mergeLocally, cleanupWorktrees, listWorktrees, isMerged, repoRoot, currentBranch, samePath, canonicalPath,
  git, gitStderr, identityArgs, FETCH_TIMEOUT_MS,
  FALLBACK_IDENTITY,
  baseCheckMessage,
  checkLocalBase,
  cleanHistory,
  compareWithOrigin,
  compareWithRemote,
  defaultBase,
  fastForwardBase,
  isUnder,
  localOrigin,
  mergeInto,
  prepareBaseWorktree,
  rebaseDir,
  rebaseDirIn,
  removeRunTmp,
  removeScratch,
  resolveBaseRef,
  resolveWorktreeBaseRef,
  restackOnBase,
  restackOnParent,
  restoreWork,
  retireWorktree,
  runBranch,
  runState,
  syncForkBase,
  syncWithBase,
  tryGit,
  validBranchName,
  wipCommits,
  worktreeRuns,
};
