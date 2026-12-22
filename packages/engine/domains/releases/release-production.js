// @ts-check
// #588 Two fixed branches per project: the work lands on the work branch, a version takes exactly the commit the
// release tested up to the production branch. The names come from the project's settings
// (domains/project/project-branches.js); nothing here looks for a branch by its name.
// - divergence: the commits on origin/<production> that origin/<work> lacks (a change made by hand on production),
//   said before anything and never overwritten;
// - whatGoesUp: what the person sees before Ship, the commits of origin/<work> not yet on origin/<production>;
// - landingMethod: a pull request when production is protected or the team works by pull request, else a merge;
// - shipToProduction: fetch, refuse a diverged pair (code `diverged`) or a work branch that moved since the check
//   (`moved`), push the tested commit to production (a fast-forward, or a merge with exactly its files when
//   production holds an earlier version's pull request merge; never forced; origin refusing it: a pull request when
//   one can be opened, else code `push_refused`, both branches as they were, no tag), then the tag, on production
//   once it landed. A restart finds production already there and only tags; a second call does nothing;
// - shipVersion: the release workflow's Ship (release-machine.js): divergence and tag checked first, the local work
//   branch pushed, then shipToProduction (`landing` pull_request: by pull request; code `pull_request` with its URL);
// - openProductionPullRequest: that pull request, opened with the platform's CLI (requestCreateCommand), a draft
//   (#621) the run marks ready once its checks passed (engine/run/pr-draft.js watchVersionDraft); a repository with
//   no draft gets it ready (`drafts_unavailable`), said in shipVersion's message;
// - bringBack: an urgent fix landed on production merged into the work branch on origin (mergeCommit, no checkout),
//   pushed as a fast-forward, never forced;
// - bringFix: a Local hotfix merged into the local production branch brought to the local work branch (mergeCommit,
//   then the branch moved as fastForwardBase moves a base; pushed when the run pushes), fix.yaml's push_main `bring_to`.
// #613 a team's version comes from where the team's work is:
// - whatGoesUp with the version's `commit`: origin/<production>..commit, the issues it closes and `notIncluded` (what
//   origin/<work> has that the version has not); remoteMoved: what origin/<work> got while the suites ran;
// - shipVersion `remote` (Remote and Fork modes): shipRemoteVersion ships the run's tested commit (made on top of the
//   fetched origin/<work>) without the local work branch, which only fast-forwards when it has nothing of its own; a
//   pull request opened is a wait ({ waiting: 'pull_request', url }), its description from releaseBody;
//   shipRemoteRelease: the same for a one-branch project (the tested commit to origin/<base>, then the tag);
//   checkBeforeShip / pushWorkBranch: the checks and the work branch's push both Ships share; checkLandedWithMore:
//   production got the tested commit with changes nobody tested (the pull request merged later work too): code
//   `landed_with_more`, nothing pushed nor tagged, the owner decides;
// - ciRunOf: the CI run a tag started, read from the platform (its link and state never come from an agent);
// - closeDeliveredIssues: an issue delivered into a work branch that is not the default one is commented and closed
//   (or kept open until the release), as the platform does not close it.
// A version's pull request merged with a squash counts as landed (landedAt: one commit on what production had, with
// exactly the tested commit's files).

const { runsOnPullRequests } = require('../../engine/ci-triggers');
const { git, identityArgs, tryGit } = require('../../engine/git-exec');
const { runText } = require('../../engine/probes');
const { issueList } = require('../../engine/closing-trailer');
const { classifyPushRefusal } = require('../../engine/push-refusal');
const { redactBaseline } = require('../../engine/redact-baseline');
const { filledTemplate, prTemplate } = require('../../engine/run/pr-footer');
const { prHeadings } = require('../../engine/run/pr-template-default');
const { fastForwardBase } = require('../../engine/worktree');
const {
  findPlatform,
  parseRepoUrl,
  platformOfRepoUrl,
  projectPlatform,
} = require('@craftorio/shared/platforms');
const I18n = require('@craftorio/shared/i18n');
const {
  closingCommits,
  commentAndClose,
  pushBase,
} = require('../local/local-push');
const { execCli } = require('../backlog/backlog');
const {
  pushTag,
  releaseSemver,
  tagName,
  tagsAt,
} = require('./releases');

const PUSH_TIMEOUT_MS = 120e3;

const fail = (message, code, extra = {}) => Object.assign(new Error(message), { code, ...extra });

// both branches of origin as origin has them now (the clone may be behind: somebody else pushed)
async function fetchBranches(repo, names) {
  const specs = [...new Set(names)].map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`);
  await git(['fetch', '--quiet', '--no-tags', 'origin', ...specs], repo, { timeout: PUSH_TIMEOUT_MS, auth: true });
}

const remoteHead = (repo, branch) => tryGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`], repo);

// commits on <a> not on <b>, merges left out (a pull request's merge commit carries nothing of its own), oldest first
async function onlyOn(repo, a, b) {
  const out = await git(['log', '--no-merges', '--reverse', '--format=%H %s', `refs/remotes/origin/${a}`, `^refs/remotes/origin/${b}`], repo);
  return out.split('\n').filter(Boolean).map((line) => ({ sha: line.slice(0, 40), subject: line.slice(41) }));
}

/**
 * What production has that the work branch has not (somebody changed production by hand).
 * @param {{ repo: string, work: string, production: string, fetch?: boolean }} o
 * @returns {Promise<{ diverged: boolean, commits: { sha: string, subject: string }[] }>}
 */
async function divergence({ repo, work, production, fetch = true }) {
  if (fetch) await fetchBranches(repo, [work, production]);
  const commits = await onlyOn(repo, production, work);
  return { diverged: commits.length > 0, commits };
}

// #613: the commits of a range (git log arguments), merges left out, oldest first, with the issues each closes
const commitsIn = (repo, args) => closingCommits(repo, ['--no-merges', '--reverse', ...args]).catch(() => []);
const issuesOf = (commits) => issueList(commits.flatMap((c) => c.issues || []));
const productionExcluded = async (repo, production) => (await remoteHead(repo, production) ? [`^refs/remotes/origin/${production}`] : []);

/**
 * What a version takes up: the commits of the work branch not yet on production, and to which branch. #613 with
 * `commit` (the version's tested commit): the commits origin/<production>..commit, the issues they close and
 * `notIncluded`, what origin/<work> has that the version has not; without it (no version yet), all of origin/<work>.
 * @param {{ repo: string, work: string, production: string, commit?: string|null, fetch?: boolean }} o
 * @returns {Promise<{ from: string, to: string, commits: { sha: string, subject: string, issues: number[] }[],
 *   issues: number[], notIncluded: { sha: string, subject: string, issues: number[] }[] }>}
 */
async function whatGoesUp({ repo, work, production, commit = null, fetch = true }) {
  if (fetch) await fetchBranches(repo, [work, production]);
  const head = commit || `refs/remotes/origin/${work}`;
  const commits = await commitsIn(repo, [head, ...(await productionExcluded(repo, production))]);
  const notIncluded = commit && await remoteHead(repo, work) ? await commitsIn(repo, [`refs/remotes/origin/${work}`, `^${commit}`]) : [];
  return { from: work, to: production, commits, issues: issuesOf(commits), notIncluded };
}

/**
 * #613: what origin/<base> got while the suites ran: its commits the tested commit has not (merges left out).
 * @param {{ repo: string, base: string, tested: string, fetch?: boolean }} o
 * @returns {Promise<{ moved: boolean, commits: { sha: string, subject: string, issues: number[] }[] }>}
 */
async function remoteMoved({ repo, base, tested, fetch = true }) {
  if (fetch) await fetchBranches(repo, [base]);
  if (!(await remoteHead(repo, base))) return { moved: false, commits: [] };
  const commits = await commitsIn(repo, [`refs/remotes/origin/${base}`, `^${tested}`]);
  return { moved: commits.length > 0, commits };
}

/**
 * #846 The user-facing summary is the released version's section of the changelog at the tested commit.
 * A project without that section can still open its version PR.
 * @param {string} repo @param {string} commit @param {string} tag @param {string} language
 */
async function releaseNotesExcerpt(repo, commit, tag, language) {
  const version = releaseSemver(tag);
  if (!version || !/^[0-9a-f]{40,64}$/i.test(commit)) return '';
  const files = language === 'pt-BR' ? ['CHANGELOG.pt-BR.md', 'CHANGELOG.md'] : ['CHANGELOG.md'];
  for (const file of files) {
    const text = await tryGit(['show', commit + ':' + file], repo, { timeout: 5000 });
    const lines = String(text || '').split(/\r?\n/);
    const heading = lines.findIndex((line) => line.match(/^##[ \t]+\[?v?([^ \]\t]+)/i)?.[1] === version);
    if (heading === -1) continue;
    const end = lines.findIndex((line, i) => i > heading && /^##[ \t]/.test(line));
    const notes = lines.slice(heading + 1, end === -1 ? undefined : end)
      .filter((line) => line.trim() && !/^###/.test(line)).slice(0, 5).join('\n');
    if (notes) return redactBaseline(notes);
  }
  return '';
}

// Only point to checks if the CI files we can read agree with the tested revision.
/** @param {string} repo @param {string} commit @param {string} branch @param {string} base */
async function releasePrHasChecks(repo, commit, branch, base) {
  if (!repo || !branch || !/^[0-9a-f]{40,64}$/i.test(commit) || !runsOnPullRequests(repo, { branch, base })) return false;
  const paths = ['.github/workflows', '.gitlab-ci.yml'];
  const [changed, untracked] = await Promise.all([
    tryGit(['diff', '--quiet', commit, '--', ...paths], repo, { timeout: 5000 }),
    tryGit(['ls-files', '--others', '--', ...paths], repo, { timeout: 5000 }),
  ]);
  return changed === '' && untracked === '';
}

/**
 * #613 #846 The description of a version's PR: its user-facing notes, changes, issues and recorded tests.
 * @param {{ repo: string, commit: string, tag: string, commits: { sha: string, subject: string }[],
 *   branch?: string, base?: string, issues: number[], tests?: any, language?: string }} o
 */
async function releaseBody({ repo, commit, tag, commits, issues, branch = '', base = '', tests = null, language = 'en' }) {
  const h = prHeadings(language);
  const t = (key) => I18n.t(key, null, language);
  const summary = await releaseNotesExcerpt(repo, commit, tag, language) || h.noNotes;
  const changes = commits.map((c) => c.subject + ' (' + c.sha.slice(0, 8) + ')');
  const closing = issues.map((n) => '- #' + n);
  const suites = Object.entries(tests || {}).filter(([, r]) => r && (r.passed != null || r.failed != null));
  const results = suites.map(([suite, r]) => '- ' + I18n.t('engine.release_pr_body_suite',
    { suite, passed: r.passed ?? 0, failed: r.failed ?? 0 }, language)).join('\n') || h.noTests;
  const checks = await releasePrHasChecks(repo, commit, branch, base);
  const template = prTemplate(repo);
  if (template) return filledTemplate(template, { summary, changes, tests: checks ? results + '\n\n' + h.checks : results, care: [], closing }, h);

  const blocks = [h.summary + '\n\n' + summary];
  if (changes.length) blocks.push('## ' + t('engine.release_pr_body_changes') + '\n\n' + changes.map((line) => '- ' + line).join('\n'));
  if (closing.length) blocks.push('## ' + t('engine.release_pr_body_issues') + '\n\n' + closing.join('\n'));
  blocks.push('## ' + t('engine.release_pr_body_tests') + '\n\n' + results);
  if (checks) blocks.push(h.ci + '\n\n' + h.checks);
  return blocks.join('\n\n');
}

/**
 * How a version lands on production, by the project's way of working.
 * @param {{ productionProtected?: boolean, byPullRequest?: boolean }} o
 * @returns {'pull_request'|'merge'}
 */
function landingMethod({ productionProtected = false, byPullRequest = false } = {}) {
  return productionProtected || byPullRequest ? 'pull_request' : 'merge';
}

const isAncestor = async (repo, a, b) => (await tryGit(['merge-base', '--is-ancestor', a, b], repo)) !== null;

// production already holds the tested commit, with exactly its files: at it, a pull request's merge of it, or its
// squash (one commit on what production had, which the tested commit holds; never one production was already at)
async function landedAt(repo, production, expect) {
  const head = await remoteHead(repo, production);
  if (!head) return null;
  if (head === expect) return head;
  const merged = await isAncestor(repo, expect, head);
  const squashed = !merged && !(await isAncestor(repo, head, expect))
    && !!(await tryGit(['rev-parse', '--verify', '--quiet', `${head}^1`], repo)) && await isAncestor(repo, `${head}^1`, expect);
  if (!merged && !squashed) return null;
  const [a, b] = await Promise.all([tryGit(['rev-parse', `${head}^{tree}`], repo), tryGit(['rev-parse', `${expect}^{tree}`], repo)]);
  return a && a === b ? head : null;
}

// a merge commit of <ours> and <theirs> written without a checkout (merge-tree + commit-tree); null when they change
// the same lines, or when `tree` is given and the merge would not hold exactly those files
async function mergeCommit(repo, ours, theirs, message, { tree: want = null } = {}) {
  const tree = await git(['merge-tree', '--write-tree', ours, theirs], repo).then((s) => s.split('\n')[0], () => null);
  if (!tree || (want && tree !== want)) return null;
  const ids = await identityArgs(repo);
  return git([...ids, 'commit-tree', tree, '-p', ours, '-p', theirs, '-m', message], repo);
}

const divergedError = (work, production, commits) => {
  const list = commits.map((c) => `${c.sha.slice(0, 8)} ${c.subject}`).join('; ');
  return fail(`${production} has ${commits.length} commit(s) ${work} has not (${list}): bring them to ${work} first. Nothing was pushed.`, 'diverged', { commits });
};

// what lands on production for <commit>: the commit itself (a fast-forward), or, when production holds merges the
// work branch lacks (an earlier version's pull request), a merge of both whose files are exactly <commit>'s; a
// production with changes of its own is never merged over (code `diverged`)
async function landingCommit(repo, work, production, commit) {
  const head = await remoteHead(repo, production);
  if (!head || await isAncestor(repo, head, commit)) return commit;
  const own = await tryGit(['rev-parse', `${commit}^{tree}`], repo);
  const merge = own ? await mergeCommit(repo, head, commit, `Merge ${work} into ${production}`, { tree: own }) : null;
  if (!merge) {
    throw fail(`${production} has merges ${work} has not, with changes of their own: bring ${production} to ${work} first (or open a pull request from ${work} to ${production}). Nothing was pushed.`, 'diverged', { commits: [] });
  }
  return merge;
}

/**
 * Takes the tested commit of the work branch to production, then tags it there.
 * @param {{ repo: string, work: string, production: string, tag: string, expect?: string|null,
 *   method?: 'pull_request'|'merge', openPullRequest?: ((o: { repo: string, head: string, base: string, title: string, body?: string }) => Promise<any>)|null,
 *   body?: string, head?: string, workAhead?: boolean }} o
 *   head (#613): the branch the pull request comes from (default: work); workAhead: origin/<work> may be past expect
 *   openPullRequest: with method pull_request, opens the pull request instead of pushing (the version lands when it
 *   is merged); with method merge, a push origin refuses (a protected production) opens it too
 * @returns {Promise<{ landed: boolean, tagged: boolean, resumed: boolean, commit: string, tag: string, from: string, to: string, pullRequest?: any, why?: string, alreadyTagged?: boolean }>}
 */
async function shipToProduction({ repo, work, production, tag, expect = null, method = 'merge', openPullRequest = null, body = '', head = work, workAhead = false }) {
  const name = tagName(tag);
  if (!name) throw new Error('A release needs a name or version to tag.');
  await git(['check-ref-format', `refs/tags/${name}`], repo).catch(() => { throw new Error(`"${name}" is not a valid tag name.`); });
  await fetchBranches(repo, [work, production]);
  const workHead = await remoteHead(repo, work);
  if (!workHead) throw new Error(`origin has no branch ${work}.`);
  const commit = expect || workHead;
  // landed already (a restart, a merged or squashed pull request): what production has more is that landing
  const already = await landedAt(repo, production, commit);
  const diverged = already ? null : await divergence({ repo, work, production, fetch: false });
  if (diverged?.diverged) throw divergedError(work, production, diverged.commits);
  // a version that landed already only gets its tag: the work branch may have moved on since
  // #613 workAhead: origin/<work> may hold more than the tested commit (it merged it with what the team pushed since)
  if (!already && workHead !== commit && !(workAhead && await isAncestor(repo, commit, workHead))) throw fail(`origin/${work} is at ${workHead.slice(0, 8)}, not at the commit the release was checked on (${commit.slice(0, 8)}): check the release again. Nothing was pushed.`, 'moved');
  // the tag is checked before anything goes out: one that names another commit ships nothing
  const tags = await tagsAt(repo, name, already || commit);
  /** @param {string|null} [why] */
  const byPullRequest = async (why = null) => {
    if (!openPullRequest) throw new Error(`No way to open a pull request from ${head} to ${production}.`);
    // #613: its description tells what goes up (shipVersion's releaseBody)
    const pullRequest = await openPullRequest({ repo, head, base: production, title: `Release ${name}`, ...(body ? { body } : {}) });
    return { landed: false, tagged: false, resumed: false, commit, tag: name, from: head, to: production, pullRequest, ...(why ? { why } : {}) };
  };
  let target = already;
  if (!already) {
    if (method === 'pull_request' && openPullRequest) return byPullRequest();
    target = await landingCommit(repo, work, production, commit);
    // the tag goes on what lands: the commit itself, or the merge holding exactly its files
    if (target !== commit && !tags.remote && !tags.local) Object.assign(tags, await tagsAt(repo, name, target));
    try {
      await git(['push', 'origin', `${target}:refs/heads/${production}`], repo, { timeout: PUSH_TIMEOUT_MS, auth: true });
    } catch (e) {
      const why = classifyPushRefusal(e.message);
      if (why.moved) throw fail(`origin/${production} moved while shipping: check the release again. Nothing was tagged.`, 'moved');
      if (why.refused && openPullRequest) return byPullRequest('push_refused');
      if (why.refused) throw fail(`origin refused the push to ${production} (${[why.line, ...why.remote].filter(Boolean).join(' ')}): it may be protected, open a pull request from ${work} to ${production}. ${production} and ${work} are as they were; nothing was tagged.`, 'push_refused');
      throw e;
    }
  }
  const hadTag = !!tags.remote;
  await pushTag(repo, name, target, tags);
  return { landed: true, tagged: true, resumed: !!already, commit: target, tag: name, from: work, to: production, ...(hadTag ? { alreadyTagged: true } : {}) };
}

const URL_RE = /https?:\/\/\S+/g;
const PR_URL_RE = /\/(pull|merge_requests)\/\d+/;

/**
 * Opens the version's pull request (GitHub) or merge request (GitLab) with the platform's CLI, in the clone; one that
 * is open already is reused (the CLI names it in its refusal).
 * @param {{ repo: string, head: string, base: string, title: string, body?: string }} o
 * @returns {Promise<{ url: string, drafts_unavailable?: true }>}
 */
async function openProductionPullRequest({ repo, head, base, title, body = '' }) {
  const origin = await tryGit(['remote', 'get-url', 'origin'], repo);
  const platform = platformOfRepoUrl(origin) || findPlatform((parseRepoUrl(origin)?.host || '').split('.').find((p) => findPlatform(p)));
  if (!platform?.requestCreateCommand) throw fail(`The platform of origin is unknown: open a pull request from ${head} to ${base} by hand, merge it, then ship again.`, 'pull_request_failed');
  const pr = { head, base, title, body: body || `${title}: ${head} up to ${base} (Craftorio).` };
  // #621: opened as a draft; where the repository has no draft (draftsUnavailable) it opens ready (the release's own
  // suites ran whole on this commit before Ship)
  let c = platform.requestCreateCommand(pr);
  let r = await runText(c.cli, c.args, { cwd: repo, timeout: PUSH_TIMEOUT_MS, keep: 4000 });
  const noDrafts = r.exit_code !== 0 && !!platform.draftsUnavailable?.(String(r.output || ''));
  if (noDrafts) {
    c = platform.requestCreateCommand({ ...pr, draft: false });
    r = await runText(c.cli, c.args, { cwd: repo, timeout: PUSH_TIMEOUT_MS, keep: 4000 });
  }
  // a refusal only counts when it names a pull or merge request (one already open); any other link is not one
  const urls = String(r.output || '').match(URL_RE) || [];
  const url = (r.exit_code === 0 ? urls : urls.filter((u) => PR_URL_RE.test(u))).pop();
  if (!url) throw fail(`Could not open the pull request from ${head} to ${base}: ${String(r.output || `${c.cli} exited with ${r.exit_code}`).trim().slice(0, 400)}`, 'pull_request_failed');
  return { url, ...(noDrafts ? { drafts_unavailable: /** @type {true} */ (true) } : {}) };
}

// Before anything goes out (shipVersion, shipRemoteVersion): production changed by hand (code `diverged`) or a tag
// naming another commit; → where production already holds <commit> (landedAt), else null
async function checkBeforeShip(repo, base, production, commit, name) {
  const hasProduction = !!(await remoteHead(repo, production));
  const landed = hasProduction ? await landedAt(repo, production, commit) : null;
  const before = hasProduction && !landed ? await onlyOn(repo, production, base).catch(() => []) : [];
  if (before.length && !(await isAncestor(repo, `refs/remotes/origin/${production}`, commit))) throw divergedError(base, production, before);
  await tagsAt(repo, name, landed || commit);
  return landed;
}

// #613: <head> squashes the version: its parent is behind <commit> and every file the version changed since that parent
// reads as in <commit> (production sitting on an earlier version's merge, the pull request closed, has not the files)
async function squashOf(repo, head, commit) {
  if (!(await tryGit(['rev-parse', '--verify', '--quiet', `${head}^1`], repo))) return false;
  if (!(await isAncestor(repo, `${head}^1`, commit))) return false;
  const files = String((await tryGit(['diff', '--name-only', `${head}^1`, commit], repo)) || '').split('\n').map((s) => s.trim()).filter(Boolean);
  if (!files.length) return false;
  return (await tryGit(['diff', '--quiet', head, commit, '--', ...files], repo)) !== null;
}

// #613: production holds the tested commit plus changes nobody tested (the version's pull request, from the work
// branch, merged what the team pushed while it waited; `resumed`, after that merge, a squash of both too): nothing is
// pushed nor opened, the owner decides (code `landed_with_more`, the commits production has beyond the tested one)
async function checkLandedWithMore(repo, production, commit, resumed) {
  const head = await remoteHead(repo, production);
  if (!head || head === commit) return;
  const merged = await isAncestor(repo, commit, head);
  const squashed = resumed && !merged && !(await isAncestor(repo, head, commit)) && await squashOf(repo, head, commit);
  if (!merged && !squashed) return;
  const more = merged ? await commitsIn(repo, [head, `^${commit}`]) : [];
  const list = more.map((c) => `${c.sha.slice(0, 8)} ${c.subject}`).join('; ');
  throw fail(`${production} got the version with changes that were not tested${list ? ` (${list})` : ''}: check them, then tag ${production} by hand or make a new version. Nothing was pushed nor tagged.`, 'landed_with_more', { commits: more });
}

const checkTestedCommit = async (repo, commit) => {
  if (!(await tryGit(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], repo))) throw new Error(`The tested commit ${String(commit).slice(0, 8)} is not in ${repo}. Nothing was pushed.`);
};

// #613: origin/<base> (at <head>) gets the tested <commit>: a fast-forward, or, when the team pushed since the suites
// ran (the owner shipped what was tested), a merge of both; never forced. → where origin/<base> is now
async function pushWorkBranch(repo, base, head, commit, name, untouched) {
  if (await isAncestor(repo, commit, head)) return head;
  const moved = !(await isAncestor(repo, head, commit));
  const workAt = moved ? await mergeCommit(repo, head, commit, `Merge release ${name} into ${base}`) : commit;
  if (!workAt) throw fail(`origin/${base} got changes since the suites ran that touch the same lines as the version: test the release again. Nothing was pushed.`, 'conflict');
  await pushRef(repo, workAt, base, `origin/${base} moved while shipping: test the release again. ${untouched}`);
  return workAt;
}

/**
 * The release workflow's Ship of a two-branch project (release-machine.js). Before anything goes out: production as
 * origin has it (a change by hand: code `diverged`, nothing pushed) and the tag. Then the local work branch is pushed
 * as a one-branch Ship does (pushBase, never forced) and that same commit goes up to production: a merge, or a pull
 * request (`landing` pull_request, or a protected production refusing the push). A pull request opened: code
 * `pull_request` with its URL; once merged, shipping again only tags.
 * @param {{ repo: string, base: string, production: string, tag: string, expect?: string|null, landing?: string,
 *   openPullRequest?: ((o: any) => Promise<any>)|null, remote?: boolean, tests?: any, language?: string,
 *   resumed?: boolean }} o
 *   expect: the commit the release was checked on; a local work branch at another commit ships nothing
 *   remote (#613, Remote and Fork modes): shipRemoteVersion, from the run's own copy, the local work branch not needed
 *   tests, language (#613): the pull request's description (releaseBody)
 */
async function shipVersion({ repo, base, production, tag, expect = null, landing = '', openPullRequest = openProductionPullRequest, remote = false, tests = null, language = 'en', resumed = false }) {
  if (remote) return shipRemoteVersion({ repo, base, production, tag, expect, landing, openPullRequest, tests, language, resumed });
  const local = await tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${base}^{commit}`], repo);
  if (!local) throw new Error(`The local branch ${base} does not exist.`);
  if (expect && local !== expect) throw fail(`The local ${base} is at ${local.slice(0, 8)}, not at the commit the release was checked on (${String(expect).slice(0, 8)}): check the release again. Nothing was pushed.`, 'moved');
  const name = tagName(tag);
  if (!name) throw new Error('A release needs a name or version to tag.');
  // said before the push: production changed by hand, or a tag naming another commit
  await fetchBranches(repo, [base, production]).catch(() => null);
  await checkBeforeShip(repo, base, production, local, name);
  const pushed = await pushBase({ repo, base });
  if (pushed.noRemote) throw new Error(`${pushed.reason} Nothing was tagged.`);
  if (pushed.rejected) throw fail(`origin/${base} has commits the local ${base} has not: update the local ${base}, then ship again. ${production} and the tag were not touched.`, 'moved');
  if (!pushed.pushed && pushed.commands?.length) throw new Error(`${pushed.reason} Nothing was tagged.`);
  const method = landingMethod({ byPullRequest: landing === 'pull_request' });
  const goes = await whatGoesUp({ repo, work: base, production, commit: local, fetch: false }).catch(() => null);
  const body = goes ? await releaseBody({ repo, commit: local, tag: name, branch: base, base: production, commits: goes.commits, issues: goes.issues, tests, language }) : '';
  const out = await shipToProduction({ repo, work: base, production, tag, expect: local, method, openPullRequest, body });
  if (out.pullRequest) {
    const url = out.pullRequest.url || '';
    const draft = out.pullRequest.drafts_unavailable ? 'The repository has no draft pull requests: it opened ready for review.' : 'It is a draft until its checks pass; the run then marks it ready for review.';
    throw fail(`${out.why ? `origin refused the push to ${production} (protected): ` : ''}the version waits for its pull request from ${base} to ${production}${url ? `: ${url}` : ''}. ${draft} Merge it once it is ready, then Try again: the tag goes on ${production} once it landed. ${base} is pushed; nothing was tagged.`, 'pull_request', { url });
  }
  return { tag: out.tag, base, production, commit: out.commit, pushed: !!pushed.pushed, landed: out.landed, resumed: out.resumed, commits: pushed.commits || [], issues: pushed.issues || [] };
}

/**
 * #613 Remote and Fork modes: the version was made in the run's own copy, on top of origin/<base> fetched at the
 * run's start (`expect`, the tested commit); the person's local <base> is neither needed nor changed (a
 * fast-forward to `expect` when it has nothing of its own). Production and the tag are checked first, then `expect`
 * goes to origin/<base> (a fast-forward, never forced) and up to production. origin/<base> got changes since the
 * suites ran (the owner chose to ship what was tested): <base> gets a merge of both, and production exactly
 * `expect` (by pull request: from `release/<tag>`, a branch at `expect`). A pull request opened is a wait, not a
 * failure: { waiting: 'pull_request', url } (the URL the platform's CLI answered); once merged, a second call
 * only tags (`resumed`).
 * @param {{ repo: string, base: string, production: string, tag: string, expect?: string|null, landing?: string,
 *   openPullRequest?: ((o: any) => Promise<any>)|null, tests?: any, language?: string, resumed?: boolean }} o
 *   resumed: a second call after the version's pull request merged (checkLandedWithMore accepts a squash)
 */
async function shipRemoteVersion({ repo, base, production, tag, expect = null, landing = '', openPullRequest = openProductionPullRequest, tests = null, language = 'en', resumed = false }) {
  const name = tagName(tag);
  if (!name) throw new Error('A release needs a name or version to tag.');
  await fetchBranches(repo, [base, production]);
  const head = await remoteHead(repo, base);
  if (!head) throw new Error(`origin has no branch ${base}. Nothing was pushed.`);
  const commit = expect || head;
  await checkTestedCommit(repo, commit);
  // said before anything goes out: production changed by hand, or a tag naming another commit
  const landed = await checkBeforeShip(repo, base, production, commit, name);
  if (!landed) await checkLandedWithMore(repo, production, commit, resumed);
  const goes = await whatGoesUp({ repo, work: base, production, commit, fetch: false });
  const workAt = landed ? head : await pushWorkBranch(repo, base, head, commit, name, `${production} and the tag were not touched.`);
  const byPullRequest = landing === 'pull_request';
  // production must get exactly the tested commit: with the work branch ahead of it, the pull request comes from a
  // branch of its own
  const prHead = workAt !== commit && byPullRequest ? `release/${name}` : base;
  if (prHead !== base && !landed) await pushRef(repo, commit, prHead, `origin/${prHead} exists at another commit: delete it, then ship again. ${production} and the tag were not touched.`);
  const body = await releaseBody({ repo, commit, tag: name, branch: prHead, base: production, commits: goes.commits, issues: goes.issues, tests, language });
  const out = await shipToProduction({ repo, work: base, production, tag, expect: commit, method: landingMethod({ byPullRequest }), openPullRequest, body, head: prHead, workAhead: true });
  // the person's local <base>: a fast-forward only when it has nothing of its own; none: none is created
  const local = await fastForwardBase({ repo, base, target: commit }).catch(() => ({ moved: false }));
  const shape = { tag: out.tag, base, production, commit: out.commit, pushed: true, localMoved: !!local.moved, commits: goes.commits, issues: goes.issues };
  if (out.pullRequest) return { ...shape, commit, waiting: 'pull_request', url: String(out.pullRequest.url || ''), landed: false, tagged: false, resumed: false, ...(out.why ? { why: out.why } : {}) };
  return { ...shape, landed: out.landed, tagged: out.tagged, resumed: out.resumed };
}

/**
 * #613 Remote and Fork modes, one branch (no production of its own): the run's tested commit (made on top of the
 * fetched origin/<base>) goes to origin/<base> from the run's own copy (pushWorkBranch, never forced) and is tagged;
 * the person's local <base> only fast-forwards when it has nothing of its own. The tag is checked first.
 * #687 `landing` pull_request (a team working by pull request): shipRemoteByRequest instead, never a push to <base>.
 * @param {{ repo: string, base: string, tag: string, expect?: string|null, landing?: string, openPullRequest?: ((o: any) => Promise<any>)|null,
 *   tests?: any, language?: string, resumed?: boolean }} o
 */
async function shipRemoteRelease({ repo, base, tag, expect = null, landing = '', openPullRequest = openProductionPullRequest, tests = null, language = 'en', resumed = false }) {
  const name = tagName(tag);
  if (!name) throw new Error('A release needs a name or version to tag.');
  await git(['check-ref-format', `refs/tags/${name}`], repo).catch(() => { throw new Error(`"${name}" is not a valid tag name.`); });
  await fetchBranches(repo, [base]);
  const head = await remoteHead(repo, base);
  if (!head) throw new Error(`origin has no branch ${base}. Nothing was pushed.`);
  const commit = expect || head;
  await checkTestedCommit(repo, commit);
  if (landing === 'pull_request') return shipRemoteByRequest({ repo, base, name, head, commit, openPullRequest, tests, language, resumed });
  const tags = await tagsAt(repo, name, commit);
  const commits = await commitsIn(repo, [commit, `^${head}`]);
  const workAt = await pushWorkBranch(repo, base, head, commit, name, 'The tag was not put.');
  await pushTag(repo, name, commit, tags);
  const local = await fastForwardBase({ repo, base, target: commit }).catch(() => ({ moved: false }));
  return { tag: name, base, commit, pushed: workAt !== head, localMoved: !!local.moved, commits, issues: issuesOf(commits) };
}

/**
 * #687 Remote and Fork modes, one branch, a team working by pull request: the version never goes straight to <base>.
 * Ship pushes the tested commit to `release/<tag>` and opens the version's pull request to <base> (a wait:
 * { waiting: 'pull_request', url }); the team's checks and merge happen on the platform (release.yaml wait_approval).
 * Once merged (`resumed`), the tag goes on the team's merge: <base> at the tested commit (a fast-forward), a squash
 * with exactly its files, else the first merge commit that brought it into <base>. A version <base> already holds
 * (nothing to propose) is only tagged; one it does not hold (the pull request closed unmerged) gets its pull request
 * again. The tag is checked before anything goes out.
 * @param {{ repo: string, base: string, name: string, head: string, commit: string, openPullRequest?: ((o: any) => Promise<any>)|null,
 *   tests?: any, language?: string, resumed?: boolean }} o
 */
async function shipRemoteByRequest({ repo, base, name, head, commit, openPullRequest = openProductionPullRequest, tests = null, language = 'en', resumed = false }) {
  const landed = await landedAt(repo, base, commit);
  const holds = !landed && await isAncestor(repo, commit, head);
  // the team's merge: the first merge commit on <base> that brought the version in (none: a fast-forward)
  const merge = holds && head !== commit ? String((await tryGit(['rev-list', '--ancestry-path', '--merges', '--reverse', `${commit}..${head}`], repo)) || '').split('\n')[0].trim() : '';
  const target = landed || (holds ? merge || commit : null);
  const local = async () => (await fastForwardBase({ repo, base, target: commit }).catch(() => ({ moved: false }))).moved;
  if (target) {
    const tags = await tagsAt(repo, name, target);
    const hadTag = !!tags.remote;
    await pushTag(repo, name, target, tags);
    return { tag: name, base, commit: target, pushed: false, landed: true, tagged: true, resumed: !!resumed, localMoved: !!(await local()), commits: [], issues: [], ...(hadTag ? { alreadyTagged: true } : {}) };
  }
  if (resumed && await squashOf(repo, head, commit)) {
    const tags = await tagsAt(repo, name, head);
    await pushTag(repo, name, head, tags);
    return { tag: name, base, commit: head, pushed: false, landed: true, tagged: true, resumed: true, localMoved: false, commits: [], issues: [] };
  }
  // resumed with <base> holding neither (the pull request closed without a merge, then Try again): opened again, as
  // shipRemoteVersion does
  await tagsAt(repo, name, commit);
  const commits = await commitsIn(repo, [commit, `^${head}`]);
  const issues = issuesOf(commits);
  const branch = `release/${name}`;
  await pushRef(repo, commit, branch, `origin/${branch} exists at another commit: delete it, then ship again. ${base} and the tag were not touched.`);
  if (!openPullRequest) throw new Error(`No way to open a pull request from ${branch} to ${base}.`);
  const body = await releaseBody({ repo, commit, tag: name, branch, base, commits, issues, tests, language });
  const pr = await openPullRequest({ repo, head: branch, base, title: `Release ${name}`, body });
  return { tag: name, base, commit, pushed: true, localMoved: false, commits, issues, waiting: 'pull_request', url: String(pr?.url || ''), landed: false, tagged: false, resumed: false };
}

/**
 * #613: the CI run a tag started, read from the platform (its CLI, the adapter's ciRunsCommand), never from an agent:
 * { url, status, conclusion } of the latest one, null when none (or the platform is unknown or unreadable).
 * @param {{ repo: string, ref: string, exec?: (cli: string, args: string[]) => Promise<any>, platform?: string|null }} o
 */
async function ciRunOf({ repo, ref, exec = execCli, platform = null }) {
  const url = await tryGit(['remote', 'get-url', 'origin'], repo);
  const p = url && projectPlatform({ repo: url, platform });
  const target = parseRepoUrl(url)?.path;
  if (!p?.ciRunsCommand || !target || !ref) return null;
  try {
    const c = p.ciRunsCommand({ target, limit: 5, ref });
    const runs = p.parseCiRuns(await exec(c.cli, c.args));
    const run = runs.find((r) => r.url);
    return run ? { url: String(run.url), status: run.status || null, conclusion: run.conclusion || null } : null;
  } catch { return null; }
}

// a commit pushed to origin's <branch>, never forced; origin moving meanwhile: code `moved` with `movedText`
async function pushRef(repo, commit, branch, movedText) {
  try {
    await git(['push', 'origin', `${commit}:refs/heads/${branch}`], repo, { timeout: PUSH_TIMEOUT_MS, auth: true });
  } catch (e) {
    const why = classifyPushRefusal(e.message);
    if (why.moved) throw fail(movedText, 'moved');
    if (why.refused) throw fail(`origin refused the push to ${branch} (${[why.line, ...why.remote].filter(Boolean).join(' ')}). Nothing was tagged.`, 'push_refused');
    throw e;
  }
}

// #613: the repository's default branch as the platform has it (origin's HEAD, `git ls-remote --symref`), else the
// clone's origin/HEAD; null when neither says (never the branch checked out)
async function remoteDefaultBranch(repo) {
  const out = await tryGit(['ls-remote', '--symref', 'origin', 'HEAD'], repo);
  const m = out && /^ref:\s+refs\/heads\/(\S+)\s+HEAD/m.exec(out);
  if (m) return m[1];
  const head = await tryGit(['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD'], repo);
  return head ? head.replace(/^origin\//, '') : null;
}

/**
 * #613: the issues a run delivered into the work branch (its pull request merged there): GitHub/GitLab close an issue
 * only from the default branch, so when <branch> is not it, each issue the platform still shows open gets a comment
 * naming <branch> and <commit>, then is closed (`until` 'merge', the default), or is left open until the version goes
 * up (`until` 'release': `kept`). On the default branch the platform closes them: nothing is called (`skipped`).
 * Never throws: a read or a close that fails is in `failed`. Same loop as local-push.js closeLeftOpen.
 * @param {{ repo: string, branch: string, defaultBranch?: string|null, issues?: number[], commit: string, dir: string,
 *   exec?: (cli: string, args: string[]) => Promise<any>, until?: 'merge'|'release', platform?: string|null, language?: string }} o
 * @returns {Promise<{ closed: { number: number, commit: string }[], already: number[], kept: number[], failed: { number: number, error: string }[], skipped?: string }>}
 */
async function closeDeliveredIssues({ repo, branch, defaultBranch = null, issues = [], commit, dir, exec = execCli, until = 'merge', platform = null, language = 'en' }) {
  /** @type {{ closed: { number: number, commit: string }[], already: number[], kept: number[], failed: { number: number, error: string }[] }} */
  const out = { closed: [], already: [], kept: [], failed: [] };
  const wanted = [...new Set(issues.map(Number))].filter((n) => n > 0);
  if (!wanted.length) return out;
  // the platform's default branch (origin's HEAD read from the remote), never the clone's checked-out branch
  const theDefault = defaultBranch || await remoteDefaultBranch(repo);
  if (!theDefault) return { ...out, skipped: `the repository's default branch could not be read from origin: the issues were left as they are` };
  if (!branch || branch === theDefault) return { ...out, skipped: `${branch || 'the branch'} is the default branch: the platform closes the issues itself` };
  if (until === 'release') return { ...out, kept: wanted };
  const url = await tryGit(['remote', 'get-url', 'origin'], repo);
  const p = url && projectPlatform({ repo: url, platform });
  if (!p) return { ...out, skipped: `origin (${url || 'none'}) is not a GitHub or GitLab repository: nothing to close there` };
  const text = `${I18n.t(commit ? 'engine.release_issue_delivered_comment' : 'engine.release_issue_delivered_comment_no_commit', { branch, commit }, language)}\n`;
  await commentAndClose({ out, platform: p.id, url, numbers: wanted, dir, exec, file: 'delivered-issue', commitOf: () => commit, textOf: () => text });
  return out;
}

/**
 * Brings what landed on <from> (an urgent fix on production) to <to> (the work branch): a merge pushed as a
 * fast-forward, never forced. Nothing to bring: nothing pushed.
 * @param {{ repo: string, from: string, to: string }} o
 * @returns {Promise<{ brought: boolean, commit: string|null }>}
 */
async function bringBack({ repo, from, to }) {
  await fetchBranches(repo, [from, to]);
  const src = await remoteHead(repo, from);
  const dst = await remoteHead(repo, to);
  if (!src || !dst) throw new Error(`origin needs both ${from} and ${to}.`);
  if (await isAncestor(repo, src, dst)) return { brought: false, commit: dst };
  // <to> has nothing of its own: a fast-forward; else a merge
  const commit = await isAncestor(repo, dst, src) ? src : await mergeCommit(repo, dst, src, `Merge ${from} into ${to}`);
  if (!commit) throw fail(`${from} and ${to} change the same lines: merge ${from} into ${to} by hand. Nothing was pushed.`, 'conflict');
  try {
    await git(['push', 'origin', `${commit}:refs/heads/${to}`], repo, { timeout: PUSH_TIMEOUT_MS, auth: true });
  } catch (e) {
    const why = classifyPushRefusal(e.message);
    if (why.moved) throw fail(`origin/${to} moved meanwhile: bring ${from} again. Nothing was pushed.`, 'moved');
    if (why.refused) throw fail(`origin refused the push to ${to}: open a pull request from ${from} to ${to}.`, 'push_refused');
    throw e;
  }
  return { brought: true, commit };
}

/**
 * Brings a Local hotfix merged into the local <from> (production) to the local <to> (the work branch): a
 * fast-forward or a merge, never forced, the branch moved as fastForwardBase moves a base (worktree.js: checked out
 * with changes not committed, it stays); a conflict or a branch not moved: nothing changes and the reason says what
 * to run. `push`: the work branch is then pushed as push_main pushes (pushBase).
 * @param {{ repo: string, from: string, to: string, push?: boolean }} o
 * @returns {Promise<{ brought: boolean, commit: string|null, pushed?: boolean, reason?: string }>}
 */
async function bringFix({ repo, from, to, push = false }) {
  const src = await tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${from}^{commit}`], repo);
  const dst = await tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${to}^{commit}`], repo);
  if (!src || !dst) throw new Error(`The local branches ${from} and ${to} must both exist.`);
  const by = `run: git switch ${to} && git merge ${from}`;
  let commit = dst;
  if (!(await isAncestor(repo, src, dst))) {
    commit = await isAncestor(repo, dst, src) ? src : await mergeCommit(repo, dst, src, `Merge ${from} into ${to}`);
    if (!commit) throw fail(`${from} and ${to} change the same lines: nothing was brought; ${by}.`, 'conflict');
    const moved = await fastForwardBase({ repo, base: to, target: commit });
    if (!moved.moved) throw fail(`${to} was not moved (${moved.reason}): nothing was brought; ${by}.`, 'not_moved');
  }
  if (!push) return { brought: commit !== dst, commit };
  const pushed = await pushBase({ repo, base: to });
  return { brought: commit !== dst, commit, pushed: !!pushed.pushed, ...(pushed.pushed || pushed.noRemote ? {} : { reason: pushed.reason || `origin/${to} moved: push ${to} from the Backlog.` }) };
}

module.exports = {
  bringBack,
  bringFix,
  ciRunOf,
  closeDeliveredIssues,
  divergence,
  fetchBranches,
  landingMethod,
  openProductionPullRequest,
  releaseBody,
  remoteMoved,
  shipRemoteRelease,
  shipToProduction,
  shipVersion,
  whatGoesUp,
};
