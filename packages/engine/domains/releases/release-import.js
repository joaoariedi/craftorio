// @ts-check
// #274: a project's existing release history, imported read-only: the release tags of its folder (each matched to
// its product by the repository's `tag_prefix`, #46) and, when the platform answers, its GitHub / GitLab releases
// (name, date, notes, pre-release, link). For a fork (#738) the platform read is the upstream's: the whole list is
// labelled as the upstream's. Merged with Craftorio's own history (./releases.js readReleases) by tag into one list,
// each entry with its `source`: `craftorio` (a release run shipped it: runs, cost, tests) or `imported` (no runs,
// cost or tests). The same tag in both is one entry: Craftorio's record wins and the platform fills its link and
// what else it lacks. Nothing here writes Craftorio's history; the service caches what was read
// (packages/engine/service/areas/releases.js).
//   parseTagRefs(text)                 git for-each-ref (TAG_FORMAT) → [{ tag, date, commit }]
//   classifyTag(tag, products)         { product (null: the main one), semver } of a release tag, or null
//   parsePlatformReleases(adapter, json)  a platform's release list (read by its adapter) → [{ tag, name, date, notes, prerelease, url }] (drafts dropped)
//   mergeHistory({ releases, tags, platform, products, upstream })  the one list, newest first (releases.js sortReleases)
//   readTags(folder, git)              the folder's tags, read with the injected git(args, cwd)
//   readPlatformReleases({ platform, repo, reader })  every page of the platform's releases (rejects on a failed read)
//   takenTag(folder, version, products, git)  the existing tag a release named `version` would be, or null
//   containingTags(folder, commits, git)      the oldest release tag containing each commit (a contribution's release)
//   baseCommitsSince(folder, tag, base, gitSync)  #686: the base's commits since a tag with the issues they close or name
//   readIssueLabels({ platform, repo, reader, numbers })  #686: the labels of the next release's issues on the platform,
//                                      for a project whose backlog is not synced ({ [n]: names }; an unread issue left out)

const { CLOSING_LOG_FORMAT, parseClosingLog } = require('../local/local-push');
const { readPages } = require('../run/paged');
const { compareSemver, releaseSemver, SEMVER } = require('./semver');
const { mainProduct, sortReleases, tagName } = require('./releases');

// one tag a line: name, creation date (a lightweight tag: its commit's), the object, the commit an annotated tag names
const TAG_FORMAT = '%(refname:strip=2)%00%(creatordate:iso-strict)%00%(objectname)%00%(*objectname)';

/** git for-each-ref refs/tags with TAG_FORMAT → [{ tag, date, commit }] */
function parseTagRefs(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.split('\0')).filter((p) => p[0]?.trim())
    .map(([tag, date, object, peeled]) => ({ tag: tag.trim(), date: toIso(date), commit: (peeled || object || '').trim() || null }));
}

const toIso = (d) => {
  const at = Date.parse(String(d || ''));
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};

/**
 * A release tag's product and semver: with products (#46), the product whose `tag_prefix` it starts with (the
 * longest prefix first) and a semver after it; without, a semver tag (`v1.2.0` or `1.2.0`). product: null for the
 * main product (the one tagged vX.Y.Z, releases.js mainProduct). null: not a release tag.
 * @returns {{ product: string|null, semver: string } | null}
 */
function classifyTag(tag, products = []) {
  const name = String(tag || '').trim();
  if (!products?.length) {
    const semver = releaseSemver(name);
    return semver ? { product: null, semver } : null;
  }
  const main = mainProduct(products);
  for (const p of [...products].sort((a, b) => String(b.tag_prefix).length - String(a.tag_prefix).length)) {
    const prefix = String(p.tag_prefix ?? '');
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length);
    if (SEMVER.test(rest)) return { product: p === main ? null : p.id, semver: rest };
  }
  return null;
}

const text = (v) => String(v ?? '').trim();

/**
 * A platform's release list as [{ tag, name, date, notes, prerelease, url }], each read by its adapter
 * (packages/shared/platforms: `parseRelease`); a draft is not a release.
 * @param {{ parseRelease: (r: any) => { tag: string, name: string, date: any, notes: string, prerelease: boolean, draft: boolean, url: string|null } }} platform
 */
function parsePlatformReleases(platform, list) {
  return (Array.isArray(list) ? list : []).filter((r) => r && typeof r === 'object').map((r) => platform.parseRelease(r))
    .filter((r) => r.tag && !r.draft).map(({ draft: _, ...r }) => ({ ...r, date: toIso(r.date), url: text(r.url) || null }));
}

/**
 * The one release list: Craftorio's `releases` (readReleases().releases) and the imported ones (the folder's
 * release `tags`, the `platform` releases: the upstream's for a fork, `upstream` its owner/repo), merged by tag,
 * newest first. Craftorio's record of a tag wins; the platform fills its `url` and, when it has none, its notes.
 * A platform release whose tag the folder lacks (not fetched) is listed too. Each entry has `source`.
 * @param {{ releases?: any[], tags?: { tag: string, date: string|null, commit: string|null }[], platform?: any[] | null,
 *   products?: any[], upstream?: string | null, candidates?: string[] }} o candidates: the tags of Craftorio's release
 *   candidates (#489, vX.Y.Z-rc.N): listed as candidates, never as imported releases
 */
function mergeHistory({ releases = [], tags = [], platform = null, products = [], upstream = null, candidates = [] } = {}) {
  const byTag = new Map((platform || []).map((p) => [p.tag, p]));
  const own = (releases || []).filter((r) => r && typeof r === 'object').map((r) => {
    const p = r.tag ? byTag.get(r.tag) : null;
    return { ...r, source: 'craftorio', ...(p?.url && !r.url ? { url: p.url } : {}), ...(p?.notes && !text(r.notes) ? { notes: p.notes } : {}) };
  });
  const known = new Set([...own.map((r) => r.tag), ...(candidates || [])].filter(Boolean));
  // one card a version too: "1.4.0" recorded by Craftorio and a "v1.4.0" tag are the same release (by product)
  const versionKey = (product, semver) => `${product || ''}@${semver}`;
  const versions = new Set(own.map((r) => {
    const semver = releaseSemver(r.tag) || releaseSemver(r.version);
    return semver ? versionKey(r.product, semver) : null;
  }).filter(Boolean));
  const imported = new Map();
  /** @param {string} tag @param {{ date?: string | null, commit?: string | null }} [at] */
  const add = (tag, { date = null, commit = null } = {}) => {
    if (known.has(tag) || imported.has(tag)) return;
    const kind = classifyTag(tag, products);
    if (!kind || versions.has(versionKey(kind.product, kind.semver))) return;
    versions.add(versionKey(kind.product, kind.semver));
    const p = byTag.get(tag);
    imported.set(tag, {
      version: tag, tag, date: p?.date || date, commit, source: 'imported', status: 'shipped',
      issues: [], runs: null, cost: null, tests: null,
      notes: p?.notes || '', ...(p?.name && p.name !== tag ? { title: p.name } : {}),
      ...(p?.url ? { url: p.url } : {}), ...(p?.prerelease || SEMVER.exec(kind.semver)?.[4] ? { prerelease: true } : {}),
      ...(kind.product ? { product: kind.product } : {}), ...(upstream ? { upstream } : {}),
    });
  };
  for (const t of tags || []) add(t.tag, t);
  for (const p of platform || []) add(p.tag);
  return sortReleases([...own, ...imported.values()]);
}

/** The folder's tags ([{ tag, date, commit }]); [] when git cannot read them (not a repository). */
async function readTags(folder, git) {
  if (!folder) return [];
  try { return parseTagRefs(await git(['for-each-ref', `--format=${TAG_FORMAT}`, 'refs/tags'], folder)); } catch { return []; }
}

/**
 * Every page of the platform's releases of `repo` ({ host, path }), through its CLI (`reader(cli, args)` → JSON,
 * run-pr.js readJson); rejects on a failed read (offline, no CLI, no access).
 * @param {{ platform: any, repo: { host: string, path: string }, reader: (cli: string, args: string[]) => Promise<any> }} o
 */
async function readPlatformReleases({ platform, repo, reader }) {
  const list = await readPages((r) => reader(platform.cli, ['api', ...platform.apiHostArgs({ host: repo.host }), r]), platform.releasesRoute(repo));
  return parsePlatformReleases(platform, list);
}

/**
 * #686: the commits of `base` (and of origin's `base` as last fetched: a team merging by pull request merges there)
 * since `tag`, each with the issues it closes (`Closes #n`) or names in its subject (`(#n)`), read with the
 * injected synchronous `git(cwd, args)` (null when git fails: none); [] without a folder or a tag.
 * @param {string|null} folder @param {string|null|undefined} tag @param {string} base
 * @param {(cwd: string, args: string[]) => string|null} gitSync
 */
function baseCommitsSince(folder, tag, base, gitSync) {
  if (!folder || !tag) return [];
  const origin = base !== 'HEAD' && gitSync(folder, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`]) ? [`refs/remotes/origin/${base}`] : [];
  const log = gitSync(folder, ['log', CLOSING_LOG_FORMAT, '--no-merges', base, ...origin, `^refs/tags/${tag}`, '--']);
  return log ? parseClosingLog(log, { withMessage: true }).map((c) => ({
    ...c, issues: [...new Set([...c.issues, ...[...String(c.subject).matchAll(/\(#(\d+)\)/g)].map((m) => Number(m[1]))])],
  })) : [];
}

// #686: an issue's REST route on the platform (GitHub, GitLab), null for another one
const ISSUE_ROUTES = {
  github: ({ path }, n) => `repos/${path}/issues/${n}`,
  gitlab: ({ path }, n) => `projects/${encodeURIComponent(path)}/issues/${n}`,
};

/**
 * #686: the labels of `numbers` (at most `limit`) as the platform has them, one API read each with the injected
 * `reader(cli, args)`; an issue the platform does not answer is left out (its type then comes from its commit).
 * @param {{ platform: any, repo: { host: string, path: string }, reader: (cli: string, args: string[]) => Promise<any>, numbers: number[], limit?: number }} o
 * @returns {Promise<Record<string, string[]>>}
 */
async function readIssueLabels({ platform, repo, reader, numbers, limit = 40 }) {
  const route = ISSUE_ROUTES[platform?.id];
  /** @type {Record<string, string[]>} */
  const out = {};
  if (!route) return out;
  for (const n of [...new Set((numbers || []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, limit)) {
    try {
      const issue = await reader(platform.cli, ['api', ...platform.apiHostArgs({ host: repo.host }), route(repo, n)]);
      out[n] = (issue?.labels || []).map((/** @type {any} */ l) => String(typeof l === 'string' ? l : l?.name || '').trim()).filter(Boolean);
    } catch { /* not read: left out */ }
  }
  return out;
}

/**
 * The existing tag a release named `version` would be ("v3.7.2", "3.7.2"; with products, the main product's tag),
 * or null when none exists (or the name is no tag at all).
 */
async function takenTag(folder, version, products, git) {
  const name = text(version);
  if (!folder || !name) return null;
  const semver = releaseSemver(name);
  const main = mainProduct(products || []);
  const names = main
    ? [semver || (SEMVER.test(name.slice(String(main.tag_prefix).length)) ? name.slice(String(main.tag_prefix).length) : null)].filter(Boolean).map((v) => `${main.tag_prefix}${v}`)
    : [...new Set([tagName(name), ...(semver ? [`v${semver}`, semver] : [])].filter(Boolean))];
  for (const tag of names) {
    const sha = await git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`], folder).catch(() => null);
    if (sha) return tag;
  }
  return null;
}

/**
 * The oldest main-product release tag (semver order) that contains each commit: { [sha]: tag | null }.
 * One `git tag --contains` per commit.
 */
async function containingTags(folder, commits, products, git) {
  const out = {};
  for (const sha of commits || []) {
    let found = null;
    try {
      /** @type {{ tag: string, semver: string }[]} */
      const tags = [];
      for (const tag of String(await git(['tag', '--contains', sha], folder)).split(/\r?\n/).map((t) => t.trim())) {
        const kind = classifyTag(tag, products);
        if (kind && !kind.product && !SEMVER.exec(kind.semver)?.[4]) tags.push({ tag, semver: kind.semver });
      }
      found = tags.sort((a, b) => compareSemver(a.semver, b.semver))[0]?.tag || null;
    } catch { found = null; }
    out[sha] = found;
  }
  return out;
}

module.exports = {
  baseCommitsSince,
  classifyTag,
  containingTags,
  mergeHistory,
  parsePlatformReleases,
  parseTagRefs,
  readIssueLabels,
  readPlatformReleases,
  readTags,
  TAG_FORMAT,
  takenTag,
};
