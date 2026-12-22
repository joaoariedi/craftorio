// @ts-check
// How a roadmap item names its issues (#207, moved out of roadmap.js): a project's local issues (the local backlog,
// a private Security issue: `local: true`, no URL) have their own identity, apart from the platform's issues and
// PRs, whose counter may later reach a local number. `issuesByKey` indexes the backlog by issueKey (the platform's
// number, "L-<n>" for a local issue) and URL; `issueOf` resolves one ref (URL, then the local id, then the bare
// number); `withLocalCopies` marks the item copies of local issues saved before #207. #956 `issueRefreshField`: the
// refinement an edit keeps on an item that did not start. #1036 `refinementStops`: whether an item's refinement waits for
// the owner, the one rule of the dispatch (service/issue-refresh.js hold) and the schedule (roadmap-schedule.js);
// `inRefinement`: whether one is in progress.
const { itemIssues } = require('../backlog/issues');
const issueAuthor = require('../backlog/issue-author');
const { localRefMarker, readLocalIssues } = require('../backlog/local-backlog');
const {
  isLocalRef,
  issueKey,
  issueLabel,
  keyRef,
  refNumber,
} = require('@craftorio/shared/roadmap-model');

/** A project's issues (synced and local, backlog.js readBacklog) by issueKey and, for the platform's, by URL too. */
function issuesByKey(issues) {
  const known = new Map();
  for (const i of issues || []) {
    if (!i) continue;
    known.set(issueKey(i), i);
    if (i.url) known.set(i.url, i);
  }
  return known;
}

/**
 * One issue of an item, from a number, an issue of the synced backlog or an item's issue. A ref with a URL is that
 * platform issue; one marked `local` the local issue; a bare number the platform's issue, else the local one with
 * that number (a project with no repository). Never a local issue for a platform ref, nor the other way round.
 * #956: a copy read from the platform after the last sync keeps its text: the older backlog does not replace it.
 */
function issueOf(ref, known) {
  if (typeof ref === 'string') ref = keyRef(ref); // "L-<n>": the local issue (a screen's, the Product Owner's)
  const number = refNumber(ref);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`Not an issue number: ${JSON.stringify(ref)}`);
  const given = ref && typeof ref === 'object' ? ref : { number };
  const bare = !given.url && !given.local;
  const synced = (given.url && known.get(given.url)) || known.get(issueKey(given)) || (bare ? known.get(issueKey({ number, local: true })) : null);
  const newer = synced && typeof given.body === 'string' && given.updatedAt && String(synced.updatedAt || '') < String(given.updatedAt);
  const { title, body, labels, updatedAt } = given;
  const src = { ...given, ...(synced || {}), ...(newer ? { title, body, labels, updatedAt } : {}) };
  return {
    number, url: src.url || '', title: src.title || issueLabel(src), body: src.body || '', labels: src.labels || [], updatedAt: src.updatedAt || null,
    knownPullRequests: src.knownPullRequests || (src.pullRequests || []).map((p) => p.url),
    ...(isLocalRef(src) ? { local: true } : {}),
    ...issueAuthor.trustFields(src),
  };
}

/**
 * An item that points to a local issue keeps pointing to it when a writer sends it back as a bare number:
 * keepLocal(old item) maps a ref sent for it to the local one when the old item held that local issue.
 */
function keepLocal(old) {
  const oldLocal = new Set(old ? itemIssues(old).filter(isLocalRef).map((i) => refNumber(i)) : []);
  return (r) => {
    const given = r && typeof r === 'object' ? r : { number: refNumber(r) };
    return !given.url && !given.local && oldLocal.has(refNumber(given)) ? { ...given, local: true } : r;
  };
}

/**
 * The items' copies of local issues saved before #207 (no url, no `local`) get `local: true` (local-backlog.js
 * localRefMarker), so they stay the local issue's when a platform issue takes its number; the next write keeps
 * them. The local backlog is read only when such a copy exists.
 */
function withLocalCopies(dir, projectId, stages) {
  const legacy = (i) => !!i && !i.url && !i.local;
  const items = (s) => (Array.isArray(s?.items) ? s.items : []);
  if (!stages.some((s) => items(s).some((x) => itemIssues(x).some(legacy)))) return stages;
  const own = readLocalIssues(dir, projectId);
  if (!own?.length) return stages;
  const mark = localRefMarker(own.map((i) => ({ ...i, local: true })));
  const marked = (x) => {
    const list = itemIssues(x);
    const next = list.map(mark);
    return next.every((i, n) => i === list[n]) ? x : { ...x, ...next[0], issues: next };
  };
  return stages.map((s) => (items(s).length ? { ...s, items: s.items.map(marked) } : s));
}

/**
 * #956: the refinement state an edited item keeps (roadmap.js cleanItem): the stored one, never what the screen sends,
 * while the item has no run and still holds the issue it is about.
 * @param {any} old the item before the save
 * @param {any[]} issues the item's issues after it
 * @returns {{ issueRefresh?: any }}
 */
function issueRefreshField(old, issues) {
  const refresh = old?.issueRefresh;
  if (!refresh || old.runId) return {};
  return refresh.issueKey == null || issues.some((i) => issueKey(i) === refresh.issueKey) ? { issueRefresh: refresh } : {};
}

/**
 * #1036: whether a planned item's refinement keeps it from starting until the owner acts: it failed, or asks a question,
 * about an issue the item still holds open. A simulated item (`mock`) is never refined for real: nothing stops it.
 * @param {any} item
 * @param {{ mock?: boolean, closed?: (key: string | number) => boolean }} [options] closed: the issue with this key is known closed
 * @returns {boolean}
 */
function refinementStops(item, { mock = false, closed = () => false } = {}) {
  const refresh = item.issueRefresh;
  if (mock || item.runId || !['failed', 'question'].includes(refresh?.state)) return false;
  return itemIssues(item).some((i) => issueKey(i) === refresh.issueKey) && !closed(refresh.issueKey);
}

/**
 * #1036: whether a planned item's refinement is in progress: it ends by itself, with a new dispatch.
 * @param {any} item
 * @param {{ mock?: boolean }} [options]
 * @returns {boolean}
 */
const inRefinement = (item, { mock = false } = {}) => !mock && !item.runId && ['refreshing', 'correcting'].includes(item.issueRefresh?.state);

module.exports = {
  inRefinement,
  issueOf,
  issueRefreshField,
  issuesByKey,
  keepLocal,
  refinementStops,
  withLocalCopies,
};
