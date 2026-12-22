// @ts-check
// #425: the run's branch history before it lands. wipCommits lists its work-in-progress commits (the engine's
// WIP commit of an ended run, worktree.js saveWork, and the developer's "wip" steps): mergeLocally refuses a branch
// with any of them. cleanHistory squashes the branch into the merge agent's clean commits (the clean_history step,
// fragments/local-merge-pipeline.yaml and pr-pipeline.yaml), deterministically: same tree, checked.
// worktree.js re-exports both.

const {
  checkCommitMessages,
  commitConvention,
  commitSubjectMax,
  parseCommitMessage,
} = require('./conventional-commits');
const {
  currentBranch,
  git,
  identityArgs,
  tryGit,
} = require('./git-exec');

// The subject of the commit that keeps an ended run's uncommitted work (worktree.js saveWork; a resume restores it).
const WIP_SUBJECT = 'WIP: uncommitted work of run';

// "wip" as a marker: at the start ("wip screens"), not the product's WIP limits ("WIP limit per column")
const WIP_START = /^wip\b(?!\s+limits?\b)/i;
// … or at the end, before an issue suffix: "add the screens (WIP) (#346)", "pt-BR texts, wip (#374)"
const WIP_END = /(\(wip\)|[,;]\s*wip)\s*(\(#\d+(,\s*#\d+)*\))?$/i;

// #425: a work-in-progress subject: the engine's WIP commit above, or a subject (past a conventional
// `type(scope)!: ` prefix, conventional-commits.js parseCommitMessage) marked "wip": "wip screens", "feat(ui): wip
// state", "texts, wip (#374)", not "wipe the cache" nor "refuse a push with wip commits"
const isWipSubject = (subject) => {
  const s = String(subject || '').trim();
  if (s.startsWith(WIP_SUBJECT)) return true;
  const rest = parseCommitMessage(s)?.subject ?? s;
  return WIP_START.test(rest) || WIP_END.test(rest);
};

// The commits git log / rev-list read: the run's own ones (`own.revs`, secret-scan.js rangeArgs: HEAD --not the
// refs whose commits are not the run's) when given, else base..HEAD
const revsOf = ({ base, own }) => (own?.revs?.length ? own.revs : [`${base}..HEAD`]);

/**
 * #425: the work-in-progress commits of the run's branch (the engine's WIP commit, the developer's "wip" steps,
 * isWipSubject): a branch with any of them never lands (mergeLocally) and goes back to the clean_history step.
 * `own` (optional): the run's own commits, { revs } (run/history-guard.js runCommitRange); without it base..HEAD.
 * @param {{ dir: string, base?: string, own?: { revs: string[], from?: string } | null }} options
 * @returns {Promise<Array<{ sha: string, subject: string }>>}
 */
async function wipCommits({ dir, base, own = null }) {
  const out = await tryGit(['log', '--no-merges', '--format=%H%x1f%s', ...revsOf({ base, own })], dir);
  return String(out || '').split('\n').filter(Boolean)
    .map((line) => { const [sha, subject = ''] = line.split('\x1f'); return { sha, subject }; })
    .filter((c) => isWipSubject(c.subject));
}

// #425: why cleanHistory refuses the merge agent's messages, null when they can be used; #703: a subject longer than
// the project's limit (conventional-commits.js commitSubjectMax) is refused too, so the engine's own squashed commit
// never turns the team's commit subject check red
function cleanMessagesProblem(commits, convention, subjectMax) {
  if (!Array.isArray(commits) || !commits.length) return 'no clean commits were given';
  const messages = commits.map((c) => String(c?.message || '').replace(/\r\n?/g, '\n').trim());
  if (messages.some((m) => !m)) return 'a clean commit has no message';
  const wip = messages.find((m) => isWipSubject(m.split('\n')[0]));
  if (wip) return `"${wip.split('\n')[0]}" is itself a work-in-progress message`;
  const check = checkCommitMessages(messages, { convention, subjectMax });
  return check.status === 'pass' ? null : check.findings.join(' ');
}

/**
 * #425: rewrites the run's own branch (checked out in `dir`, never `base`) into clean commits before it
 * lands: every commit of <merge-base>..HEAD is replaced by `commits`, in order, each { message, through? }
 * (`through`: the last original commit it covers; the last entry up to HEAD). Deterministic: each new
 * commit takes the tree of its `through` (git commit-tree), so the code is not changed, and the final tree
 * is checked byte-identical to the one before; the branch moves with a compare-and-swap. The messages follow
 * the project's commit convention (`.craftorio` commit_convention) and are never a WIP.
 * `own` (optional, run/history-guard.js runCommitRange): the run's own commits { revs, from } (HEAD --not the refs whose
 * commits are not the run's: origin/<base> in Remote, the parent's branch of a stacked run), so a stale local base
 * never folds someone else's merged commits into the run's; `from` (their fork point) is the new commits' parent.
 * Without it, <merge-base base HEAD>..HEAD.
 * @param {{ dir: string, base: string, commits: Array<{ message: string, through?: string }>, own?: { revs: string[], from: string } | null, log?: (level: string, message: string) => void }} options
 * @returns {Promise<{ status: 'cleaned'|'unchanged'|'refused', reason?: string, branch?: string, before?: string, after?: string, replaced?: number, commits?: number }>}
 */
async function cleanHistory({ dir, base, commits, own = null, log = () => {} }) {
  /** @param {string} reason @returns {{ status: 'refused', reason: string }} */
  const refused = (reason) => { log('warn', `clean history: refused, ${reason}`); return { status: 'refused', reason }; };
  const branch = await currentBranch(dir);
  if (!branch) return refused('the worktree is not on a branch (detached HEAD)');
  if (branch === base) return refused(`the worktree is on ${base} itself; only the run's own branch is rewritten`);
  if (await tryGit(['status', '--porcelain', '--untracked-files=no'], dir)) return refused(`${branch} has uncommitted changes; commit them first`);
  const fork = own?.revs?.length ? own.from : await tryGit(['merge-base', base, 'HEAD'], dir);
  if (!fork) return refused(`${branch} has no common commit with ${base}`);
  const list = String(await git(['rev-list', '--reverse', '--topo-order', ...(own?.revs?.length ? own.revs : [`${fork}..HEAD`])], dir)).split('\n').filter(Boolean);
  if (!list.length) return { status: 'unchanged', branch };
  const problem = cleanMessagesProblem(commits, commitConvention(dir), commitSubjectMax(dir));
  if (problem) return refused(problem);
  const head = list[list.length - 1];
  if (head !== await git(['rev-parse', 'HEAD'], dir)) return refused(`the run's commits of ${branch} do not end at its tip`);
  // each entry's last original commit, in the branch's order
  const ends = [];
  for (const [i, c] of commits.entries()) {
    const last = i === commits.length - 1;
    if (!c.through) {
      if (!last) return refused(`clean commit ${i + 1} of ${commits.length} names no \`through\` commit`);
      ends.push(list.length - 1);
      continue;
    }
    const sha = await tryGit(['rev-parse', '--verify', '-q', `${c.through}^{commit}`], dir);
    const at = sha ? list.indexOf(sha) : -1;
    if (at < 0) return refused(`\`through\` ${c.through} is not a commit of ${branch} ahead of ${base}`);
    if (ends.length && at <= ends[ends.length - 1]) return refused(`\`through\` ${c.through} is not after the previous clean commit's`);
    if (last && at !== list.length - 1) return refused(`the last clean commit must cover the branch up to its tip (${head.slice(0, 8)})`);
    ends.push(at);
  }
  const treeBefore = await git(['rev-parse', 'HEAD^{tree}'], dir);
  const ident = [...(await identityArgs(dir)), '-c', 'commit.gpgsign=false'];
  let parent = fork;
  for (const [i, c] of commits.entries()) {
    const tree = await git(['rev-parse', `${list[ends[i]]}^{tree}`], dir);
    parent = await git([...ident, 'commit-tree', tree, '-p', parent, '-m', String(c.message).replace(/\r\n?/g, '\n').trim()], dir);
  }
  const treeAfter = await git(['rev-parse', `${parent}^{tree}`], dir);
  if (treeAfter !== treeBefore) return refused(`the cleaned tree ${treeAfter.slice(0, 8)} differs from ${treeBefore.slice(0, 8)}`);
  await git(['update-ref', '-m', 'craftorio: clean history (#425)', `refs/heads/${branch}`, parent, head], dir);
  log('info', `clean history: ${list.length} commit(s) of ${branch} squashed into ${commits.length} (${head.slice(0, 8)} → ${parent.slice(0, 8)}), same tree`);
  return { status: 'cleaned', branch, before: head, after: parent, replaced: list.length, commits: commits.length };
}

module.exports = {
  cleanHistory,
  isWipSubject,
  WIP_SUBJECT,
  wipCommits,
};
