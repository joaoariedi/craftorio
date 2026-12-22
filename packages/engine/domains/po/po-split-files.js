// @ts-check
// #640 The Product Owner's one question about a planned issue's expected path that git cannot place: a folder split
// in several (or a file rewritten, deleted in a commit that adds others beside it): which of the candidates the issue
// means now. One read-only Claude Code turn in the project's folder (SPLIT_SCHEMA), recorded with the Product Owner's
// usage and refused past its budget (product-owner.js recordUsage, checkBudget); `mock` answers null (no call, no
// cost): the path stays to review. The service's roadmap file check (packages/engine/service/roadmap-files.js) asks it in the
// background, never during a dispatch, and never in a simulation. Kept out of product-owner.js (at its size ceiling):
// the turn is refactor-priority.js readOnlyTurn. #698 poFileTurn (budget, turn, usage, the valid JSON) and issuesData
// (the item's issues as the turn's data) are shared with po-item-files.js.

'use strict';

const SKILLS = ['backlog-product-owner'];
const STEP_ID = 'product-owner-split-files';

const SPLIT_SCHEMA = {
  type: 'object',
  required: ['paths', 'reason'],
  properties: {
    paths: { type: 'array', items: { type: 'string', minLength: 1 } },
    reason: { type: 'string' },
  },
};

const RULES = `## Place an expected path that moved
A planned issue (one of the issues below, planned together) lists the path below under "## Expected files", but the main branch no longer has it: git shows it split into the candidates below (or rewritten beside them).
Read the issue and the candidates' code, and answer which candidates the issue's change will touch now, as repository paths (a folder with its trailing slash).
Answer an empty list when you cannot tell. Never change a file.`;

/** The paths of a valid answer that are among the candidates, else null. */
function answeredPaths(raw, candidates) {
  const list = Array.isArray(raw?.paths) ? raw.paths.map((p) => String(p).trim()).filter((p) => candidates.includes(p)) : [];
  return list.length ? [...new Set(list)] : null;
}

/**
 * The Product Owner's answer for a split path: the candidates the item's issues mean (null: none certain).
 * @param {{ path: string, candidates: string[], issues: Array<{ number?: number, title?: string, body?: string }>, mock?: boolean,
 *   backlogDir?: string, projectId?: string, folder?: string, agent?: any, skillsDirs?: string[], resolveCommand?: (c: string) => any,
 *   budget?: any, language?: string | null }} options the roadmap item's issues, all of them (a group run's item has several)
 * @returns {Promise<string[] | null>}
 */
async function askSplitFiles({ path: entry, candidates, issues, ...options }) {
  const data = [
    issuesData(issues),
    `## The path\n${entry}`,
    `## The candidates\n${candidates.map((c) => `- ${c}`).join('\n')}`,
  ].join('\n\n');
  const raw = await poFileTurn({ ...options, data, rules: RULES, schema: SPLIT_SCHEMA, stepId: STEP_ID });
  return raw ? answeredPaths(raw, candidates) : null;
}

/** The issues of a roadmap item as the turn's data, each with its number, title and body. */
const issuesData = (/** @type {Array<{ number?: number, title?: string, body?: string }>} */ issues) => (issues || [])
  .map((issue) => `## The issue\n#${issue?.number ?? '?'} ${issue?.title || ''}\n\n${issue?.body || ''}`).join('\n\n');

/**
 * #698 The Product Owner's one read-only turn about a roadmap item's files (this file's split path, po-item-files.js's
 * item that names no file): refused past its budget, recorded with its usage; the answer's JSON when it is valid
 * against `schema`, else null (`mock`: null, no call, no cost).
 * @param {{ data: string, rules: string, schema: object, stepId: string, skills?: string[], mock?: boolean, backlogDir?: string,
 *   projectId?: string, folder?: string, agent?: any, skillsDirs?: string[], resolveCommand?: (c: string) => any,
 *   budget?: any, language?: string | null }} options
 * @returns {Promise<any>}
 */
async function poFileTurn({ data, rules, schema, stepId, skills = SKILLS, mock, backlogDir, projectId, folder, agent, skillsDirs, resolveCommand, budget, language = null }) {
  if (mock) return null;
  const productOwner = require('./product-owner');
  await productOwner.checkBudget(budget);
  const { readOnlyTurn } = require('../refactor/refactor-priority');
  const res = await readOnlyTurn({ data, folder, agent, skillsDirs, resolveCommand, language, skills, rules, schema, stepId, timeoutMs: 10 * 60e3 });
  productOwner.recordUsage(backlogDir, { projectId, model: agent.model, tokens: res.usage, costUsd: res.costUsd || 0, sessionId: res.providerSessionId || null });
  const { extractJson, validateSchema } = require('../../engine/run/outputs');
  try {
    const raw = extractJson(res.text);
    return validateSchema(raw, schema).length ? null : raw;
  } catch { return null; }
}

module.exports = {
  answeredPaths,
  askSplitFiles,
  issuesData,
  poFileTurn,
  SPLIT_SCHEMA,
};
