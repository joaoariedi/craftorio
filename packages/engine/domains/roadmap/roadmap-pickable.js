// @ts-check
// Which backlog issues new work may still pick up: open and to do, not an epic, not on the roadmap nor in the queue,
// no open PR/MR, no run in progress, not flagged to enrich first (#103). One rule for the live roadmap's refill
// (live-roadmap.js candidates, #164) and the Roadmap's free lane (roadmap-schedule.js freeLane, #640). Kept apart from
// both so that neither requires the other (live-roadmap.js requires roadmap.js, which requires roadmap-schedule.js).
// The issues are the Backlog's with their runs (the service's withIssueRuns, or backlog.js linkRuns): `column`,
// `queued`, `roadmap`, `runs`; an issue without them is taken as to do and at rest.

'use strict';

const { issueKey } = require('@craftorio/shared/roadmap-model');
const { itemIssues } = require('../backlog/issues');

// labels that say an issue must be enriched before it is implemented (#103)
const ENRICH_LABEL = /^(needs[-_ ]?(info|details|enrich\w*)|enrich\w*)$/i;

const labelName = (l) => String(l?.name ?? l);

/**
 * The keys of the issues of a roadmap's or a queue's items (#207: by issueKey, a planned local L-17 never takes out
 * the platform's #17).
 * @param {any[]} items
 * @returns {Set<string | number>}
 */
const itemKeys = (items) => new Set((items || []).flatMap((x) => itemIssues(x).map(issueKey)));

/**
 * The keys of the issues a roadmap plans.
 * @param {any} roadmap
 */
const plannedKeys = (roadmap) => itemKeys((roadmap?.stages || []).flatMap((s) => s.items || []));

/**
 * Whether new work may pick `issue` up.
 * @param {any} issue
 * @param {{ planned?: Set<string | number>, queued?: Set<string | number> }} [taken] the keys already planned or queued
 * @returns {boolean}
 */
function pickable(issue, { planned = new Set(), queued = new Set() } = {}) {
  if (!issue || issue.state !== 'open') return false;
  const labels = (issue.labels || []).map(labelName);
  if (issue.isEpic || labels.some((l) => /^epic$/i.test(l))) return false;
  if ((issue.column && issue.column !== 'todo') || issue.queued || issue.roadmap) return false;
  if (queued.has(issueKey(issue)) || planned.has(issueKey(issue))) return false;
  if ((issue.pullRequests || []).length || (issue.runs || []).some((r) => ['pending', 'running'].includes(r?.status))) return false;
  return !labels.some((l) => ENRICH_LABEL.test(l));
}

module.exports = {
  itemKeys,
  pickable,
  plannedKeys,
};
