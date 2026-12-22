// @ts-check
// #581: which of a repository's branches is where work starts and where a version goes, told by what each branch
// does in the history, not by its name (owner, 2026-12-10). Read-only, offline: the local branches and origin's
// remote-tracking ones, and what the CI deploys from (`deploysFrom`, release-analysis.js deployBranches). The platform
// (its default and protected branches) is not asked: it needs the network.
// branchRoles(folder, git, { defaultBranch, deploysFrom }) → { fixed, base, release, reason }; `git(folder, argv)` →
// stdout or null (service/seed-runs.js git). How it reads them:
// - each commit belongs to the branch whose first-parent line holds it and the most merges (a topic branch forked
//   from develop holds develop's earlier merges too, but develop went on); a tie goes to the shorter line (a topic
//   has commits of its own on top), then to the name;
// - a merge comes in from a topic (a branch gone, a branch with no merge, or one read as a topic) or from another
//   fixed branch; a branch taking work from topics is fixed;
// - a release/* branch is transient unless it is the default branch or explicitly deploys from CI;
// - a branch taking only from fixed branches is a topic keeping up when it never went anywhere and holds commits of
//   its own ("Merge main into feature-x", never merged), or when it went back once to the branches it took from with
//   commits of its own on its line (a branch that only receives, main taking develop's releases and giving one
//   back-merge, is not); the default branch and a branch the CI deploys from are never topics, and the default
//   branch is fixed even with no merge; two branches merged into each other repeatedly (a release develop → main, a
//   back-merge main → develop) both stay fixed;
// - one fixed branch (or none: the default one): work and versions both on it; with a known name beside it
//   (develop, dev, staging, homolog...) and a short history (fewer than SHORT merges): asked;
// - two: the production branch only receives (every change it holds is already in the other one); with nothing of
//   its own on either (just after a release), the one taking fewer topics; then the one the CI deploys from; and the
//   work branch's line was taken up to it (its commits are in it, or the production branch was moved up along it by
//   fast-forward and the work branch's line past it holds only merges). A branch never taken up beside the default one
//   (a merge from a branch gone: a `git pull`, a stacked pull request) is no fixed branch: the default answers;
//   else not known (asked);
// - more than two (dev, staging, main): listed in `fixed`, base and release not known: the person says which is which.
// Each answer's reason is data: { seen, where, ... }. Not a repository: fixed [], base and release null; a git read
// that fails: base and release null, "git could not be read".
// Limits: at most MAX_BRANCHES branches (the most recently committed, read PARALLEL at a time) and MAX_COMMITS
// commits per branch are read.

const MAX_BRANCHES = 60;
const MAX_COMMITS = 5000;
const PARALLEL = 8;
const SHORT = 3;
const { WORK_BRANCHES: KNOWN_NAMES } = require('../../engine/ci-triggers');
const WHERE = 'git history: the merges of every local branch and of origin\'s';
const UNREAD = Object.freeze({ fixed: [], base: null, release: null, reason: { seen: 'git could not be read: the branches are not known', where: WHERE } });

const lines = (out) => String(out || '').split('\n').map((l) => l.trim()).filter(Boolean);

// the branch names to read: local ones, then origin's not also local (origin/HEAD aside)
function namesOf(out) {
  const names = [];
  for (const ref of lines(out)) {
    if (ref === 'origin' || ref.endsWith('/HEAD')) continue;
    const name = ref.replace(/^origin\//, '');
    if (!names.some((n) => n.name === name)) names.push({ name, ref });
  }
  return names;
}

/** @template T, R @param {T[]} items @param {(item: T) => Promise<R>} fn @returns {Promise<R[]>} */
async function inBatches(items, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += PARALLEL) out.push(...await Promise.all(items.slice(i, i + PARALLEL).map(fn)));
  return out;
}

// per branch: the merges it owns, counted by the branch they came from (-1: a branch no longer there)
function ownership(refs, chains, merges) {
  const isMerge = new Set(merges.map(([sha]) => sha));
  // per branch: the merges on its first-parent line; a topic forked from a branch holds fewer (the branch went on)
  // and more commits of its own on top
  const received = chains.map((chain) => chain.filter((sha) => isMerge.has(sha)).length);
  const holders = new Map(); // commit → the branches whose first-parent line holds it
  chains.forEach((chain, i) => chain.forEach((sha) => holders.set(sha, [...(holders.get(sha) || []), i])));
  const better = (i, best) => {
    if (received[i] !== received[best]) return received[i] > received[best];
    if (chains[i].length !== chains[best].length) return chains[i].length < chains[best].length;
    return refs[i].name < refs[best].name;
  };
  const ownerOf = (sha) => (holders.get(sha) || []).reduce((best, i) => (best == null || better(i, best) ? i : best), null);
  const owned = refs.map(() => ({ merges: 0, from: new Map() }));
  for (const [sha, , second] of merges) {
    const owner = ownerOf(sha);
    if (owner == null) continue;
    owned[owner].merges += 1;
    const from = second ? ownerOf(second) : null;
    const k = from == null ? -1 : from;
    if (k !== owner) owned[owner].from.set(k, (owned[owner].from.get(k) || 0) + 1);
  }
  return owned;
}

// the merges a branch took from topics (or from branches gone)
const intakeOf = (owned, topic, i) => [...owned[i].from].filter(([k]) => k === -1 || topic.has(k)).reduce((sum, [, n]) => sum + n, 0);

// the branches read as topics (see the header); null when a git read fails
async function topicsOf(folder, git, { refs, owned, kept, ownLine }) {
  const all = refs.map((_, i) => i);
  const topic = new Set(all.filter((i) => owned[i].merges === 0 && !kept(i)));
  const givenTo = (i, j) => owned[j].from.get(i) || 0;
  for (let pass = 0; pass < 2; pass += 1) {
    for (const i of all.filter((x) => owned[x].merges > 0 && !topic.has(x) && !kept(x) && !intakeOf(owned, topic, x))) {
      const sources = [...owned[i].from.keys()];
      const targets = all.filter((j) => j !== i && givenTo(i, j) > 0);
      // kept up with the branches it went back to, once each, with commits of its own on its line: a topic; one that
      // only receives (main taking develop's releases, one back-merge) or merged into each other repeatedly: fixed
      if (targets.length) {
        if (sources.every((s) => targets.includes(s)) && targets.every((j) => givenTo(i, j) === 1) && ownLine(i, sources) > 0) topic.add(i);
        continue;
      }
      // never went anywhere: a topic when it holds commits of its own
      const mine = await git(folder, ['rev-list', '--no-merges', '--count', refs[i].ref, '--not', ...sources.map((s) => refs[s].ref)]);
      if (mine == null) return null;
      if (Number(mine) > 0) topic.add(i);
    }
  }
  return topic;
}

// one fixed branch or none: work and versions on it, unless a known name beside it and a short history ask
function oneBranch(refs, fixedIdx, counts, def) {
  const only = fixedIdx.length ? refs[fixedIdx[0]].name : def || refs[0].name;
  const known = refs.map((r) => r.name).filter((n) => n !== only && KNOWN_NAMES.includes(n.toLowerCase()));
  if (known.length && (!fixedIdx.length || counts[only] < SHORT)) {
    const fixed = [only, ...known].sort();
    return { fixed, base: null, release: null, reason: { seen: `${known.join(', ')} beside ${only}, and too few merges (${counts[only] || 0}) to tell what each does: which is the work's base and which is production is asked`, where: WHERE, merges: counts } };
  }
  const reason = counts[only]
    ? { seen: `only ${only} takes work in (${counts[only]} merges)`, where: WHERE }
    : { seen: `no branch takes merges from another: every change lands on ${only}, the default branch`, where: WHERE };
  return { fixed: [only], base: only, release: only, reason };
}

// whether `work`'s line was taken up to `prod`: its oldest commit off prod's first-parent line is in prod (its
// commits went there by a merge); a line wholly on prod's is taken; prod moved up along work's line by fast-forward
// (prod's tip on it) while work's line past it holds only merges (work enters by merges, a topic has commits of its
// own) is taken. null when git cannot be read
async function takenUp(folder, git, { refs, chains, work, prod, isMerge }) {
  const prodLine = new Set(chains[prod]);
  const off = chains[work].filter((sha) => !prodLine.has(sha));
  if (!off.length) return true;
  if (chains[work].includes(chains[prod][0]) && off.every((sha) => isMerge.has(sha))) return true;
  const oldest = off[off.length - 1];
  const out = await git(folder, ['merge-base', oldest, refs[prod].ref]);
  return out == null ? null : String(out).trim() === oldest;
}

// which of two fixed branches only receives: { prod, why } (prod null when the history does not tell)
function productionOf({ refs, pair: [a, b], ownA, ownB, intake, deploysFrom }) {
  if (ownA === 0 && ownB > 0) return { prod: a, why: `every change on ${refs[a].name} is already on the other one` };
  if (ownB === 0 && ownA > 0) return { prod: b, why: `every change on ${refs[b].name} is already on the other one` };
  const [ia, ib] = [intake(a), intake(b)];
  if (ownA === 0 && ownB === 0 && ia !== ib) {
    const prod = ia < ib ? a : b;
    return { prod, why: `neither holds a change of its own; ${refs[prod === a ? b : a].name} takes the topics (${Math.max(ia, ib)} against ${Math.min(ia, ib)})` };
  }
  const [da, db] = [deploysFrom.includes(refs[a].name), deploysFrom.includes(refs[b].name)];
  if (da !== db) {
    const prod = da ? a : b;
    return { prod, why: `the CI deploys from ${refs[prod].name} only` };
  }
  return { prod: null, why: '' };
}

// two fixed branches: the production one holds no change of its own (merge commits aside) the other one lacks, and
// the work branch's line was taken up to it; else, with the default branch one of them, the other is no fixed
// branch (a topic with a merge from a branch gone: a pull, a stacked pull request) and the default answers
async function twoBranches(folder, git, { refs, chains, isMerge, pair: [a, b], fixed, counts, intake, deploysFrom, defIdx, one }) {
  const own = (x, y) => git(folder, ['rev-list', '--no-merges', '--count', `${refs[y].ref}..${refs[x].ref}`]);
  const [outA, outB] = await Promise.all([own(a, b), own(b, a)]);
  if (outA == null || outB == null) return UNREAD;
  const [ownA, ownB] = [Number(outA) || 0, Number(outB) || 0];
  const [na, nb] = [refs[a].name, refs[b].name];
  const { prod, why } = productionOf({ refs, pair: [a, b], ownA, ownB, intake, deploysFrom });
  // the pair to check: the one read, else the other branch going to the default one
  const hasDef = a === defIdx || b === defIdx;
  const work = prod == null ? (hasDef ? (a === defIdx ? b : a) : null) : prod === a ? b : a;
  const into = prod ?? (hasDef ? defIdx : null);
  const taken = work == null ? false : await takenUp(folder, git, { refs, chains, work, prod: into, isMerge });
  if (taken == null) return UNREAD;
  if (!taken && hasDef) return one([defIdx]);
  if (!taken || prod == null) {
    return { fixed, base: null, release: null, reason: { seen: `${na} and ${nb} both take merges and the history does not tell production apart (changes of their own: ${ownA} and ${ownB}); which one is production is asked`, where: WHERE, merges: counts } };
  }
  return {
    fixed,
    base: refs[work].name,
    release: refs[prod].name,
    reason: { seen: `work enters ${refs[work].name} and is taken up to ${refs[prod].name}: ${why}`, where: why.startsWith('the CI') ? `${WHERE}; the CI files` : WHERE, merges: counts },
  };
}

/**
 * The repository's branch roles (see the header). `defaultBranch`: the folder's default branch (project-inputs.js
 * listBranches, or engine/git-exec.js defaultBase, read by the caller; null: not known); `deploysFrom`: the branches
 * the CI deploys from.
 * @param {string} folder
 * @param {(folder: string, argv: string[]) => Promise<string | null>} git
 * @param {{ defaultBranch?: string | null, deploysFrom?: string[] }} [opts]
 */
async function branchRoles(folder, git, { defaultBranch = null, deploysFrom = [] } = {}) {
  const refs = namesOf(await git(folder, ['for-each-ref', '--sort=-committerdate', `--count=${MAX_BRANCHES}`, '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin']))
    .filter(({ name }) => !name.startsWith('release/') || name === defaultBranch || deploysFrom.includes(name));
  if (!refs.length) return { fixed: [], base: null, release: null, reason: { seen: 'no git repository or no branch', where: folder } };
  const def = defaultBranch || null;
  const chainOut = await inBatches(refs, (b) => git(folder, ['rev-list', '--first-parent', `--max-count=${MAX_COMMITS}`, b.ref]));
  const mergeOut = await git(folder, ['rev-list', '--merges', '--parents', `--max-count=${MAX_COMMITS}`, ...refs.map((b) => b.ref)]);
  if (mergeOut == null || chainOut.includes(null)) return UNREAD;
  const chains = chainOut.map(lines);
  const merges = lines(mergeOut).map((l) => l.split(' '));
  const owned = ownership(refs, chains, merges);
  const isMerge = new Set(merges.map(([sha]) => sha));
  const lineSets = chains.map((c) => new Set(c));
  // the commits that are no merge on a branch's first-parent line and on none of the given branches' lines
  const ownLine = (i, others) => chains[i].filter((sha) => !isMerge.has(sha) && !others.some((s) => s >= 0 && lineSets[s].has(sha))).length;
  const kept = (i) => refs[i].name === def || deploysFrom.includes(refs[i].name); // never a topic
  const topic = await topicsOf(folder, git, { refs, owned, kept, ownLine });
  if (!topic) return UNREAD;
  // the default branch is fixed even with no merge (work pushed straight or squashed onto it)
  const defIdx = refs.findIndex((r) => r.name === def);
  const fixedIdx = refs.map((_, i) => i).filter((i) => (owned[i].merges > 0 && !topic.has(i)) || i === defIdx);
  const counts = Object.fromEntries(fixedIdx.map((i) => [refs[i].name, owned[i].merges]));
  const one = (idx) => oneBranch(refs, idx, Object.fromEntries(idx.map((i) => [refs[i].name, owned[i].merges])), def);
  if (fixedIdx.length <= 1) return one(fixedIdx);
  const fixed = fixedIdx.map((i) => refs[i].name).sort();
  if (fixedIdx.length > 2) {
    return { fixed, base: null, release: null, reason: { seen: `${fixed.length} long-lived branches take merges: ${fixed.join(', ')}; which is the work's base and which is production is asked`, where: WHERE, merges: counts } };
  }
  const intake = (i) => intakeOf(owned, topic, i);
  return twoBranches(folder, git, { refs, chains, isMerge, pair: [fixedIdx[0], fixedIdx[1]], fixed, counts, intake, deploysFrom, defIdx, one });
}

module.exports = {
  branchRoles,
};
