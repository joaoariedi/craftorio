// Local merges waiting to be pushed (software-development-local-hero, issue #89).
//
// A local workflow merges its branch into the LOCAL <base> of the project's repository and never
// pushes (see mergeLocally in packages/engine/engine/worktree.js). Its commits end with "Closes #n", so the
// issues only close on GitHub/GitLab once <base> is pushed. This module tells what is waiting
// (the commits on <base> that are not on origin/<base>, and the issues they close) and pushes it:
//   - pushBase: `git push origin <base>:<base>`; never forced, never another branch. #861: when origin is
//     the person's own repository on this machine (a project created from a local folder) with <base>
//     checked out, git refuses that push: <base> is fast-forwarded there instead (clean and behind only),
//     else nothing changes and the result gives the reason and the commands to run;
//   - updateAndPush: when the push is rejected (origin/<base> moved), `git pull --rebase origin
//     <base>` where <base> is checked out (a temporary worktree when it is checked out nowhere),
//     then the push. A conflict aborts the rebase: <base> is left exactly as it was, nothing is lost;
//     that update is packages/engine/engine/base-update.js updateBase (#358, sdlc-record's push_docs uses it too);
//   - #370: pushBase tells origin moving (`rejected`, `moved`) apart from a refusal by origin itself (a protected
//     branch, a hook: thrown, code push_refused) with engine/push-refusal.js classifyPushRefusal; a run's push_main
//     then puts the local <base> back on origin/<base> with base-update.js rewindToOrigin, so resolve_merge rebases
//     onto it. Not a local-folder origin (#861): its checkout dirty or diverged stays `pushed: false` with the
//     commands for the owner (no `rejected`), so the run ends merged locally as #861 decided;
//   - #467 closeLeftOpen: after a push that landed, each of a run's issues a pushed commit closes and still open
//     on GitHub/GitLab (gh/glab) is closed with a comment naming the commit (a run's push_main calls it).

const { defaultBase, NO_BASE, updateBase } = require('../../engine/base-update');
const { classifyPushRefusal } = require('../../engine/push-refusal');
const {
  compareWithOrigin,
  git,
  localOrigin,
  repoRoot,
} = require('../../engine/worktree');
const fs = require('fs');
const path = require('path');
const { projectPlatform } = require('@craftorio/shared/platforms');
const {
  execCli,
  fetchIssue,
  issueCloseCommand,
  issueSaveCommand,
} = require('../backlog/backlog');
// the issues a commit message closes: "Closes #12", "Fixes #3, #4" (closing keywords only)
const { closingIssues } = require('../../engine/closing-trailer');

const PUSH_TIMEOUT_MS = 120e3;
const tryGit = (...a) => git(...a).catch(() => null);
// A read-only query asked twice before a ref counts as missing: a git process that dies without a
// word while the machine is busy (seen under the full test suite on Windows) is not a missing branch.
const refExists = async (repo, ref) => {
  const args = ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`];
  return !!((await tryGit(args, repo)) || (await tryGit(args, repo)));
};

const NO_REMOTE = 'This project has no remote: there is nothing to push to.';

// origin's URL, or null when the repository has none (asked twice, as refExists: a lost git process is not a missing remote).
const originUrl = async (repo) => {
  const args = ['remote', 'get-url', 'origin'];
  return (await tryGit(args, repo)) || (await tryGit(args, repo));
};

/** The commits `git log <args>` lists, newest first, with the issues each message closes: { sha, subject, issues }[]
 * (#280 `withMessage`: and the whole `message`, for its footers such as BREAKING CHANGE). */
async function closingCommits(root, args, { withMessage = false } = {}) {
  return parseClosingLog(await git(['log', CLOSING_LOG_FORMAT, ...args], root), { withMessage });
}

/** #280: the `git log` format closingCommits reads, and its parser (for a caller that runs git synchronously). */
const CLOSING_LOG_FORMAT = '--format=%H%x1f%s%x1f%B%x1e';
function parseClosingLog(log, { withMessage = false } = {}) {
  return String(log || '').split('\x1e').map((c) => c.trim()).filter(Boolean).map((c) => {
    const [sha, subject, message] = c.split('\x1f');
    return { sha, subject, issues: closingIssues(message), ...(withMessage ? { message } : {}) };
  });
}

/**
 * What the local <base> has that origin/<base> has not. #73: a repository with no origin has nothing to push
 * (`noRemote`), which is no error.
 * @param {{ repo: string, base?: string, fetch?: boolean }} o fetch: false reads the last fetch (no network)
 * @returns {Promise<{ repo, base, ahead, behind, commits: { sha, subject, issues }[], issues: number[],
 *   fetchError: string|null, error: string|null, noRemote?: boolean, checkedAt: string }>}
 */
async function localStatus({ repo, base = null, fetch = true }) {
  const root = await repoRoot(repo);
  if (!root) throw new Error(`${repo || '(no folder)'} is not a git repository.`);
  base = base || await defaultBase(root);
  if (!base) throw new Error(NO_BASE); // #579
  if (!(await originUrl(root))) return { repo: root, base, ahead: 0, behind: 0, commits: [], issues: [], fetchError: null, error: null, noRemote: true, checkedAt: new Date().toISOString() };
  const { ahead, behind, compared, fetchError } = await compareWithOrigin({ root, base, fetch });
  const out = { repo: root, base, ahead: 0, behind: 0, commits: [], issues: [], fetchError, error: null, checkedAt: new Date().toISOString() };
  if (!(await refExists(root, `refs/heads/${base}`))) return { ...out, error: `The local branch ${base} does not exist.` };
  if (!(await refExists(root, `refs/remotes/origin/${base}`))) return { ...out, error: `origin/${base} not found: nothing to compare the local ${base} with.` };
  if (!compared) return { ...out, error: `Could not compare the local ${base} with origin/${base}.` };
  const range = `refs/remotes/origin/${base}..refs/heads/${base}`;
  out.commits = await closingCommits(root, [range]);
  out.issues = [...new Set(out.commits.flatMap((c) => c.issues))].sort((a, b) => a - b);
  return { ...out, ahead, behind };
}

// #861: the commands a person runs in their own repository to bring the clone's <base> over by hand.
const syncCommands = (origin, clone, base, ffOnly = true) => [
  `git -C "${origin}" fetch "${clone}" ${base}`,
  ffOnly ? `git -C "${origin}" merge --ff-only FETCH_HEAD` : `git -C "${origin}" merge FETCH_HEAD`,
];

/**
 * #861: origin is the person's own non-bare repository with <base> checked out (a project created from a
 * local folder): git refuses a push there, so <base> is fast-forwarded in that checkout instead (fetch from
 * the clone, `merge --ff-only FETCH_HEAD`). Uncommitted changes to tracked files, or a <base> that diverged,
 * leave it untouched: the result says why and gives the commands. Never a reset, never another branch.
 */
async function fastForwardLocalOrigin(before, origin) {
  const { base, repo: clone, commits, issues } = before;
  // where <base> is checked out (the repository's root or one of its linked worktrees): the fetch, the merge
  // and the commands a person runs by hand all go there, never to a checkout of another branch
  const target = origin.checkout.dir;
  const keep = (reason, ffOnly = true) => {
    const commands = syncCommands(target, clone, base, ffOnly);
    return { pushed: false, how: 'fast-forward', target, reason: `${reason} Nothing changed in ${target}.`, commands, commits, issues, status: before };
  };
  if (await tryGit(['status', '--porcelain', '--untracked-files=no'], target)) {
    return keep(`${target} has uncommitted changes on ${base}: commit or stash them first.`);
  }
  const ancestor = await git(['merge-base', '--is-ancestor', `refs/remotes/origin/${base}`, `refs/heads/${base}`], clone).then(() => true, () => false);
  if (!ancestor) return keep(`${base} in ${target} has diverged from the merged ${base}: it has commits the run's ${base} has not.`, false);
  try {
    await git(['fetch', '--end-of-options', clone, `refs/heads/${base}`], target, { timeout: PUSH_TIMEOUT_MS });
    await git(['merge', '--ff-only', '-q', 'FETCH_HEAD'], target);
  } catch (e) {
    return keep(`Could not fast-forward ${base} in ${target} (${e.message.split('\n')[0]}).`);
  }
  // origin is a folder on this machine: fetching it again is cheap and brings origin/<base> up to date
  return { pushed: true, how: 'fast-forward', target, reason: `${base} in ${target} fast-forwarded to the merged ${base}.`, commits, issues, status: await localStatus({ repo: clone, base }) };
}

/**
 * Pushes the local <base> to origin/<base> (fetched first, to report what goes). #861: when origin is the
 * person's own repository on this machine with <base> checked out, fastForwardLocalOrigin moves it instead.
 * #73: with no origin there is nowhere to push: `noRemote`, with the reason, never an error.
 * @param {{ repo: string, base?: string|null }} o
 * @returns {Promise<{ pushed: boolean, rejected?: boolean, moved?: boolean, noRemote?: boolean, error?: string, how?: 'push'|'fast-forward',
 *   target?: string, reason?: string, commands?: string[], commits, issues, status }>}
 *   rejected (and moved, #370): origin/<base> has commits the local <base> has not (see updateAndPush; a refusal
 *   by origin itself, e.g. a protected branch, throws with code push_refused); target: origin's folder or URL;
 *   commands: what to run by hand when nothing moved (local origin, dirty or diverged).
 */
async function pushBase({ repo, base = null }) {
  const before = await localStatus({ repo, base });
  const { commits, issues } = before;
  if (before.error) throw new Error(before.error);
  if (before.noRemote) return { pushed: false, noRemote: true, reason: NO_REMOTE,commits, issues, status: before };
  if (!commits.length) return { pushed: false, commits, issues, status: before };
  const origin = await localOrigin(before.repo, before.base);
  if (origin?.checkout) return fastForwardLocalOrigin(before, origin);
  const target = origin?.dir || await originUrl(before.repo);
  try {
    await git(['push', 'origin', `refs/heads/${before.base}:refs/heads/${before.base}`], before.repo, { timeout: PUSH_TIMEOUT_MS, auth: true });
  } catch (e) {
    // #370: only origin moving is `rejected` (Update and push, a rebase, fixes it); a refusal by origin
    // (a protected branch, a hook) throws with its reason, as an auth or network failure does
    const why = classifyPushRefusal(e.message);
    if (!why.moved) {
      if (why.refused) throw Object.assign(new Error(`origin refused the push of ${before.base}: ${why.line}`), { code: 'push_refused' });
      throw e;
    }
    return { pushed: false, rejected: true, moved: true, how: 'push', target, error: e.message, reason: `origin/${before.base} moved: the push was rejected.`, commits, issues, status: await localStatus({ repo, base: before.base, fetch: false }) };
  }
  return { pushed: true, how: 'push', target, commits, issues, status: await localStatus({ repo, base: before.base, fetch: false }) };
}

/**
 * Brings the local <base> up to date with origin/<base> (updateBase) and pushes it (pushBase).
 * @returns {Promise<{ pushed: boolean, conflict?: boolean, files?: string[], checkout?: string, error?: string, commits?, issues?, status }>}
 */
async function updateAndPush({ repo, base = null }) {
  const updated = await updateBase({ repo, base });
  if (updated.conflict) {
    const { root, base: b, ...rest } = updated;
    return { pushed: false, ...rest, status: await localStatus({ repo: root, base: b, fetch: false }) };
  }
  return pushBase({ repo: updated.root, base: updated.base });
}

/**
 * #467: the safety net after a push of <base> that landed. GitHub/GitLab close an issue from a pushed commit's
 * closing keyword, but not always (a keyword the platform does not read, a push it did not process): each of
 * `issues` that a pushed commit closes (`commits`: pushBase's, with their `issues`) and that the platform still
 * shows open is closed, with a comment naming that commit. An issue no pushed commit closes is never touched.
 * `settleMs`: the platform's own close is given that long first. Never throws: a read or a close that fails is
 * in `failed`; an origin that is not a GitHub/GitLab repository (a local folder) closes nothing (`skipped`).
 * @param {{ repo: string, base: string, issues?: number[], commits?: { sha: string, issues: number[] }[],
 *   platform?: string|null, dir: string, exec?: (cli: string, args: string[]) => Promise<any>, settleMs?: number }} o
 *   platform: the project's (self-hosted GitLab); origin's host decides first. dir: where gh's comment file goes.
 * @returns {Promise<{ closed: { number: number, commit: string }[], already: number[], failed: { number: number, error: string }[], skipped?: string }>}
 */
async function closeLeftOpen({ repo, base, issues = [], commits = [], platform = null, dir, exec = execCli, settleMs = 0 }) {
  const out = { closed: [], already: [], failed: [] };
  const closer = (n) => commits.find((c) => (c.issues || []).includes(n));
  const wanted = [...new Set(issues.map(Number))].filter((n) => closer(n));
  if (!wanted.length) return out;
  const url = await originUrl(repo);
  const p = url && projectPlatform({ repo: url, platform });
  if (!p) return { ...out, skipped: `origin (${url || 'none'}) is not a GitHub or GitLab repository: nothing to close there` };
  if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
  return commentAndClose({ out, platform: p.id, url, numbers: wanted, dir, exec, file: 'close-issue', commitOf: (n) => closer(n).sha, textOf: (n, commit) => `Closed by ${commit}, pushed to ${base}.\n` });
}

/**
 * The loop closeLeftOpen and release-production.js closeDeliveredIssues (#613) share: each issue the platform still
 * shows open gets a comment (`textOf`), then is closed; one already closed goes to `already`, a failure to `failed`.
 * @param {{ out: { closed: any[], already: number[], failed: any[] }, platform: string, url: string, numbers: number[],
 *   dir: string, exec: (cli: string, args: string[]) => Promise<any>, file: string, commitOf: (n: number) => string,
 *   textOf: (n: number, commit: string) => string }} o
 */
async function commentAndClose({ out, platform, url, numbers, dir, exec, file, commitOf, textOf }) {
  for (const number of numbers) {
    const commit = commitOf(number);
    try {
      const issue = await fetchIssue({ platform, repo: url, number, exec });
      if (issue?.state !== 'open') { out.already.push(number); continue; }
      const text = textOf(number, commit);
      const where = path.join(dir, `${file}-${number}.md`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(where, text);
      const comment = issueSaveCommand({ platform, repo: url, number, mode: 'comment', file: where, text });
      await exec(comment.cli, comment.args);
      const close = issueCloseCommand({ platform, repo: url, number });
      await exec(close.cli, close.args);
      out.closed.push({ number, commit });
    } catch (e) {
      out.failed.push({ number, error: String(e?.message || e).split('\n')[0] });
    }
  }
  return out;
}

/**
 * The task of the run a push conflict is handed to (a local workflow: its developer resolves it,
 * then review, tests, build and verification, then its local merge). The run's branch starts at
 * the local <base>, so merging the already-fetched origin/<base> into it (a merge, not a rebase)
 * keeps every local commit as it is: the local merge fast-forwards <base> and the next push is a
 * fast-forward too.
 * @param {{ base: string, files?: string[], commits?: { sha, subject }[], issues?: number[] }} o
 */
function conflictTask({ base, files = [], commits = [], issues = [] }) {
  return [
    `Bring the local ${base} up to date with origin/${base}, so it can be pushed.`,
    '',
    `The push was rejected (origin/${base} moved) and \`git pull --rebase origin ${base}\` conflicted${files.length ? ` in: ${files.join(', ')}` : ''}. The update was undone: the local ${base} still has every local commit.`,
    '',
    `Your branch starts at the local ${base}. origin/${base} is already fetched: do not fetch, pull or push.`,
    `1. \`git merge origin/${base}\` on your branch (a merge, not a rebase: the local commits must stay as they are).`,
    '2. Resolve every conflict following the merge-conflict-resolver skill: keep the intent of both sides, never drop the other change.',
    '3. Commit the merge, run the project\'s test suite and fix what the merge broke.',
    '',
    commits.length ? `Local commits waiting to be pushed:\n${commits.map((c) => `- ${String(c.sha).slice(0, 8)} ${c.subject}`).join('\n')}` : '',
    issues.length ? `\nThey close ${issues.map((n) => `#${n}`).join(', ')} once pushed; this run closes nothing itself (no "Closes" line needed).` : '',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n').trim();
}

module.exports = {
  closedIssues: closingIssues,
  closeLeftOpen,
  CLOSING_LOG_FORMAT,
  closingCommits,
  commentAndClose,
  conflictTask,
  defaultBase,
  localStatus,
  NO_BASE,
  NO_REMOTE,
  originUrl,
  parseClosingLog,
  pushBase,
  updateAndPush,
};
