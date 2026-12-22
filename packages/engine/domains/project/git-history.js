// @ts-check
// What a project's git history tells of its people and of how changes land, read by code (no model). Shared by the
// Ways of working interview (service/areas/workflow-interview.js, #581 / #844) and the import's readings
// (domains/project/import-readings.js, #599).
// git(folder, argv) → stdout trimmed, or null when it fails (not a repository, unknown commit): never rejects.
// shortlogOf(`git shortlog -sne` output) → [{ identity, n }]; peopleOf(identities) → { personOf, count, identities }
// (#723: e-mail, after git's mailmap, identifies a person); person(x): not a bot or AI;
// firstParentOf(log) / squashesOf(read, personOf): the squashed pull requests and the straight pushes (#581);
// landingOf(...) → { mode: remote | local | fork | null, ownerStraightCommits, reason: { seen, where } } (#844, #581);
// teamLandingOf(git's answers) → { authorList, team, merges, squashes, landing }: the above put together (#599);
// landingRef(folder, base): the ref of the base branch (local, else origin's), else HEAD;
// historyAnswersOf(folder, base) → { landed, authors, merges, commits, tags, head, mergers, firstParent, files,
// upstream }: git's answers teamLandingOf reads, and the counts and files around them (#599).

const { execFile } = require('child_process');
const { engineGitEnv, withSafeGit } = require('../../engine/engine-git');

const GIT_TIMEOUT_MS = 15e3;

/** git in the project's folder → stdout trimmed, or null when it fails (not a repository, unknown commit). */
const git = (/** @type {string} */ folder, /** @type {string[]} */ argv) => new Promise((resolve) => {
  execFile('git', withSafeGit(argv), { env: engineGitEnv(), cwd: folder, timeout: GIT_TIMEOUT_MS, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim()));
});

const str = (/** @type {any} */ v) => (v == null ? '' : String(v).trim());

// `git shortlog -sne` lines ("  6\tName <e-mail>") → [{ identity, n }]
const shortlogOf = (/** @type {any} */ out) => String(out || '').split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m) => m !== null).map((m) => ({ identity: str(m[2]), n: Number(m[1]) }));

// E-mail identifies a person. Git has already applied .mailmap to these identities.
function peopleOf(/** @type {string[]} */ identities) {
  const list = [...new Set(identities)];
  const ids = new Map();
  const personOf = new Map(list.map((identity) => {
    const email = /<([^>]+)>$/.exec(identity)?.[1];
    const key = str(email || identity).toLowerCase();
    if (!ids.has(key)) ids.set(key, ids.size);
    return [identity, ids.get(key)];
  }));
  return { personOf, count: ids.size, identities: list.length };
}

// #581: robots are not people: dependency and release bots, the platform itself ("Name <e-mail>" identities)
const ROBOT = /\[bot\]|(^|[\s._-])bot\b|<noreply@github\.com>|^(dependabot|github-actions|release-please|renovate|semantic-release)\b/i;
const AI = /<noreply@(?:anthropic\.com|openai\.com)>|(?:^|[\s<+])(?:claude(?:-code)?|codex|copilot|cursoragent)(?:\[bot\])?\s*(?=[<@]|$)/i;
const person = (/** @type {{ identity: string }} */ x) => !ROBOT.test(x.identity) && !AI.test(x.identity);
// #581: a squash merge as the platform makes it: the pull request's number closing the subject, or committed by GitHub
const SQUASH_SUBJECT = /\(#\d+\)\s*$/;
const PR_MERGE = /^(?:merge pull request #\d+|merge branch .*\bmerge request\b)/im;
const PLATFORM_COMMITTER = 'noreply@github.com';
const WHERE_HISTORY = 'git history of the base branch, else of the checked-out one (merge commits, squashed pull requests, authors)';

// #581: the first-parent commits that are no merge ("author\tcommitter e-mail\tsubject" lines, newest first), the root
// commit (the last line) left out → the squashed pull requests (the number closing the subject), the commits the
// platform committed without one (identities: a squash only when two or more people's, else a web edit) and the
// straight pushes per identity ([{ identity, n }], as shortlogOf)
function firstParentOf(/** @type {any} */ out) {
  let numbered = 0;
  /** @type {string[]} */
  const byPlatform = [];
  const straight = new Map();
  for (const l of String(out || '').split('\n').filter((x) => x.trim()).slice(0, -1)) {
    const [identity, committer = '', subject = ''] = l.split('\t');
    if (SQUASH_SUBJECT.test(subject)) numbered += 1;
    else if (str(committer).toLowerCase() === PLATFORM_COMMITTER) byPlatform.push(str(identity));
    else straight.set(str(identity), (straight.get(str(identity)) || 0) + 1);
  }
  return { numbered, byPlatform, straight: [...straight].map(([identity, n]) => ({ identity, n })) };
}

// #581: the squashed pull requests of firstParentOf's answer: the numbered ones, and the platform's commits when they
// are two or more people's (one person's are web edits: straight pushes) → { squashes, straight }
function squashesOf(/** @type {{ numbered: number, byPlatform: string[], straight: { identity: string, n: number }[] }} */ { numbered, byPlatform, straight }, /** @type {Map<string, number>} */ personOf) {
  if (new Set(byPlatform.map((x) => personOf.get(x) ?? x)).size >= 2) return { squashes: numbered + byPlatform.length, straight };
  const all = new Map(straight.map((x) => [x.identity, x.n]));
  for (const x of byPlatform) all.set(x, (all.get(x) || 0) + 1);
  return { squashes: numbered, straight: [...all].map(([identity, n]) => ({ identity, n })) };
}

// #844: how changes land, weighed by who merges: merges whose mergers also push straight to main (first-parent
// commits that are not merges, the root commit left out) at least as often as they merge are outside pull
// requests on a local flow, not the owner's pull requests.
// #581: squashed pull requests count as merges, weighed against every straight push (who merged a squash is not in
// git); an `upstream` remote is a fork (pull requests to the original); several people and nothing that says pull
// requests is direct; straight pushes outweighing a team's squashes are ambiguous. No repository:
// null. Each with its reason ({ seen, where }).
/** @param {{ merges: number, squashes?: number, mergers: { identity: string, n: number }[], straight: { identity: string, n: number }[], personOf: Map<string, number>, people?: number, upstream?: string | null, repo?: boolean }} facts */
function landingOf({ merges, squashes = 0, mergers, straight, personOf, people = 1, upstream = null, repo = true }) {
  if (!repo) return { mode: null, ownerStraightCommits: 0, reason: { seen: 'no git repository: how changes land is not known', where: 'the project folder' } };
  if (upstream) return { mode: 'fork', ownerStraightCommits: 0, reason: { seen: `an upstream remote (${upstream}): changes go to the original by pull request`, where: 'git remote upstream' } };
  const prs = merges + squashes;
  const doubt = (/** @type {string} */ seen) => ({ mode: null, ownerStraightCommits: 0, reason: { seen: `${seen}: in doubt, a team is never read as Local; asked`, where: WHERE_HISTORY } });
  if (!prs) {
    return { mode: 'local', ownerStraightCommits: straight.reduce((n, entry) => n + entry.n, 0), reason: { seen: `${people} author(s), no merge commit or pull request number: changes pushed straight`, where: WHERE_HISTORY } };
  }
  const sum = (/** @type {{ n: number }[]} */ list) => list.reduce((s, x) => s + x.n, 0);
  const mergedBy = new Set(mergers.map((x) => personOf.get(x.identity)));
  const ownMerged = merges ? sum(straight.filter((x) => mergedBy.has(personOf.get(x.identity)))) : 0;
  const own = Math.max(ownMerged, squashes ? sum(straight) : 0);
  const what = `${merges} merge commit(s) and ${squashes} squashed pull request(s)`;
  if (own < prs) return { mode: 'remote', ownerStraightCommits: own, reason: { seen: `${what}, ${own} straight push(es): changes land by pull request`, where: WHERE_HISTORY } };
  // the merges' own weighing (#844) settles Local; squashes outweighed by a team's straight pushes do not
  if (people > 1 && !(merges && ownMerged >= prs)) return { ...doubt(`${what} against ${own} straight pushes by ${people} people`), ownerStraightCommits: own };
  return { mode: 'local', ownerStraightCommits: own, reason: { seen: `${what}, pushed straight at least as often (${own}): outside pull requests on a local flow`, where: WHERE_HISTORY } };
}

// #581 / #599: the people and how changes land from git's answers (shortlog -sne, rev-list --merges --count, shortlog
// -sne --merges, the first-parent log, the upstream remote), robots left out → { authorList, team, merges, squashes,
// landing, usesAi, pullRequests (#723: a squash or a platform's merge subject, not a merge of one's own branch) };
// shared by the simulated analysis and the import's history reading
/** @param {{ authors: string | null, merges: string | null, mergers: string | null, firstParent: string | null, upstream: string | null, coauthors?: string | null, mergeSubjects?: string | null, repo?: boolean }} out */
function teamLandingOf({ authors, merges, mergers, firstParent, upstream, coauthors, mergeSubjects, repo = true }) {
  const identities = shortlogOf(authors);
  const authorList = identities.filter(person);
  const team = peopleOf(authorList.map((x) => x.identity));
  const read = firstParentOf(firstParent);
  const { squashes, straight } = squashesOf({ ...read, byPlatform: read.byPlatform.filter((identity) => person({ identity })) }, team.personOf);
  const nMerges = Number(merges) || 0;
  const landing = landingOf({
    merges: nMerges,
    squashes,
    mergers: shortlogOf(mergers).filter(person),
    straight: straight.filter(person),
    personOf: team.personOf,
    people: team.count,
    upstream: str(upstream) || null,
    repo,
  });
  const pullRequests = !!squashes || PR_MERGE.test(mergeSubjects || '');
  if (repo && team.count === 1 && pullRequests && !upstream) {
    landing.mode = 'remote';
    landing.reason = { seen: 'one contributor, with pull request merges or squashes', where: WHERE_HISTORY };
  }
  const usesAi = identities.some(({ identity }) => AI.test(identity)) || String(coauthors || '').split('\n').some((line) => AI.test(line.trim()));
  return { authorList, team, merges: nMerges, squashes, landing, usesAi, pullRequests };
}

// #581: the ref of the base branch read by branch-roles.js (local, else origin's), else HEAD
async function landingRef(/** @type {string} */ folder, /** @type {string | null | undefined} */ base) {
  if (!str(base)) return 'HEAD';
  for (const ref of [`refs/heads/${base}`, `refs/remotes/origin/${base}`]) {
    if (await git(folder, ['rev-parse', '--verify', '--quiet', ref]) != null) return ref;
  }
  return 'HEAD';
}

// #581 / #599: git's answers about the history, read where work enters (`base`, the branch-roles.js base branch, else
// HEAD), each null when git fails; shared by the simulated analysis and the import's history reading
async function historyAnswersOf(/** @type {string} */ folder, /** @type {string | null | undefined} */ base, { fromFiles = false } = {}) {
  const landed = await landingRef(folder, base);
  // Folder import creates the first commit itself. Ignore it even after the person adds real commits.
  const first = fromFiles ? await git(folder, ['rev-list', '--first-parent', '--max-parents=0', 'HEAD']) : null;
  const actual = first && /^[0-9a-f]{40,64}$/.test(first) ? ['HEAD', `^${first}`] : ['HEAD'];
  const [authors, merges, commits, tags, head, mergers, firstParent, files, upstream, coauthors, mergeSubjects, mergeCommitters] = await Promise.all([
    git(folder, ['shortlog', '-sne', ...actual]),
    git(folder, ['rev-list', '--merges', '--count', landed]),
    git(folder, ['rev-list', '--count', ...actual]),
    git(folder, ['tag', '--list']),
    git(folder, ['rev-parse', '--short', 'HEAD']),
    git(folder, ['shortlog', '-sne', '--merges', landed]),
    git(folder, ['log', '--first-parent', '--no-merges', '--format=%aN <%aE>%x09%cE%x09%s', landed]),
    git(folder, ['ls-files']),
    git(folder, ['remote', 'get-url', 'upstream']),
    git(folder, ['log', '-n', '100', '--format=%(trailers:key=Co-authored-by,valueonly)', ...actual]),
    git(folder, ['log', '--first-parent', '--merges', '-n', '100', '--format=%s', landed]),
    git(folder, ['shortlog', '-sne', '--committer', '--first-parent', '--merges', landed]),
  ]);
  return { landed, authors, merges, commits, tags, head, mergers, firstParent, files, upstream, coauthors, mergeSubjects, mergeCommitters };
}

// A maintainer repeatedly lands other people's work. The author of a squash cannot identify who landed it.
function singleMerger(/** @type {string | null} */ shortlog) {
  const mergers = shortlogOf(shortlog).filter(person);
  return mergers.reduce((n, m) => n + m.n, 0) >= 2 && peopleOf(mergers.map((m) => m.identity)).count === 1;
}

// #772: a merge bot (Mergify, bors, Kodiak, a CI app) lands most of the merges: the project already lets automation
// merge once the checks pass. The platform's own committer of a web merge is not one: its author is the person.
const MERGE_BOT = /\[bot\]|(^|[\s._-])bot\b|^(bors|github-actions|kodiak|marge|mergify)\b/i;
function botMerger(/** @type {string | null} */ shortlog) {
  const all = shortlogOf(shortlog).filter((m) => !AI.test(m.identity));
  const total = all.reduce((n, m) => n + m.n, 0);
  const bots = all.filter((m) => MERGE_BOT.test(m.identity)).reduce((n, m) => n + m.n, 0);
  return bots >= 2 && bots * 2 >= total;
}

// A remote can contain credentials. Keep its address for the reading without credentials or URL parameters.
function upstreamAddress(/** @type {string} */ remote) {
  try {
    const url = new URL(remote);
    if (url.hostname) return `${url.host}${url.pathname.replace(/\.git$/, '')}`;
  } catch { /* scp-style address or local path */ }
  return remote.replace(/^[^@/]+@(?=[^:/]+:)/, '').replace(/[?#].*$/, '').replace(/\.git$/, '');
}

module.exports = {
  botMerger,
  firstParentOf,
  git,
  historyAnswersOf,
  landingOf,
  landingRef,
  peopleOf,
  person,
  ROBOT,
  shortlogOf,
  singleMerger,
  squashesOf,
  teamLandingOf,
  upstreamAddress,
};
