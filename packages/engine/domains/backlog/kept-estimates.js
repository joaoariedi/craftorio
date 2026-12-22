// @ts-check
// #1048 the estimates the platform did not take: the `complexity:n`, `impact:n` and `area:*` labels of an issue the
// Product Owner filed that could not be created or applied (domains/po/po-triage-labels.js). They live in
// <workspace>/backlog/<project id>.estimates.json ({ <issue number>: { labels, at } }), apart from the synced cache, so
// a sync keeps them. backlog.js joins them to the issues it reads as labels marked `kept: true`, after the platform's:
// the Backlog's scores and a run's size read them as any other label. A label of the same group on the platform wins.
//   keepEstimate(dir, projectId, number, labels)   keeps them for one issue (throws when the file cannot be written)
//   readKept(dir, projectId)                       the file, {} without one
//   withKept(issue, labels)                        the issue with the kept labels of the groups it lacks
//   joinKept(issues, kept)                         withKept for each platform issue, by its number
//   keptLabels(issue), platformLabels(issue)       the issue's labels that are kept, and the ones that are not

const fs = require('fs');
const path = require('path');
const { estimateGroup, triageLabel } = require('./issues');
const { writeFileAtomic } = require('../workspace-files/atomic-state');

/** @typedef {Record<string, { labels: string[], at: string }>} Kept */

/** @param {string} dir @param {string} projectId */
const keptFile = (dir, projectId) => path.join(dir, `${path.basename(String(projectId))}.estimates.json`);
/** @param {any} label @returns {string} */
const nameOf = (label) => String(label?.name ?? label);

/** @param {string} dir @param {string} projectId @returns {Kept} */
function readKept(dir, projectId) {
  let text;
  try { text = fs.readFileSync(keptFile(dir, projectId), 'utf8'); } catch { return {}; } // nothing kept yet
  try { return JSON.parse(text) || {}; } catch (e) {
    console.error('kept estimates:', projectId, e instanceof Error ? e.message : e);
    return {};
  }
}

/** @param {string} dir @param {string} projectId @param {number} number @param {string[]} labels */
function keepEstimate(dir, projectId, number, labels) {
  const kept = { ...readKept(dir, projectId), [number]: { labels, at: new Date().toISOString() } };
  writeFileAtomic(keptFile(dir, projectId), JSON.stringify(kept, null, 2));
}

/** @param {any} issue @returns {any[]} */
const keptLabels = (issue) => (issue?.labels || []).filter((/** @type {any} */ l) => l?.kept);
/** @param {any} issue @returns {any[]} */
const platformLabels = (issue) => (issue?.labels || []).filter((/** @type {any} */ l) => !l?.kept);

/**
 * @template T
 * @param {T} issue
 * @param {any[] | null | undefined} labels the kept ones: names, or labels an issue already carries
 * @returns {T}
 */
function withKept(issue, labels) {
  const own = platformLabels(issue);
  const groups = new Set(own.map((l) => estimateGroup(nameOf(l))));
  const added = (labels || []).map(nameOf).filter((name) => estimateGroup(name) && !groups.has(estimateGroup(name)));
  if (!added.length) return issue;
  return { ...issue, labels: [...own, ...added.map((name) => ({ name, color: `#${triageLabel(name).color}`, kept: true }))] };
}

/** @param {any[]} issues @param {Kept} kept @returns {any[]} */
const joinKept = (issues, kept) => (issues || []).map((i) => withKept(i, kept[i.number]?.labels));

module.exports = {
  joinKept,
  keepEstimate,
  keptLabels,
  platformLabels,
  readKept,
  withKept,
};
