// Skills screen: the workspace's skills (<workspace>/skills/<id>/SKILL.md), the learnings inbox (#728) and
// Self-improvement (#785: the automatic retrospectives and their switch).

const path = require('path');
const learnings = require('../../domains/agents/learnings-inbox');
const skills = require('../../domains/agents/skills');
const runs = require('../../domains/run');
const workspace = require('../../domains/workspace');
const {
  requireId,
  requireObject,
  requireText,
} = require('../common');
const {
  ANY,
  args,
  BOOL,
  listOf,
  NUMBER,
  OBJECT,
  shape,
  SKILL_ID,
  STRING,
  text,
} = require('../schemas');

// a path given for a skill is reduced to its folder's name; '', '.' or '..' (the skills folder
// itself, or above it) is refused
const skillName = (id) => requireId(path.basename(requireText(id, 'skill id', 200)), 'skill id');

// a skill's fields ({ name, description, body, ... }), checked by packages/engine/domains/agents/skills.js
const SKILL_DATA = OBJECT;
const LEARNING_ID = args({ id: text(64) }, ['id']);
const LEARNING = shape({
  id: STRING,
  file: STRING,
  diff: STRING,
  evidence: shape({ runId: STRING, lines: listOf(STRING) }, ['runId', 'lines']),
  trigger: shape({ kind: STRING, workflow: STRING, step: STRING, runId: STRING, focus: STRING }),
  // #785: partial, the analysis (`text`) of a retrospective cut twice by the output limit
  state: { type: 'string', enum: ['proposed', 'applied', 'dismissed', 'partial'] },
  text: STRING,
  stale: BOOL,
  // #785: base, the hash of the file the diff was filed for; invalid, a diff that never applied to it (not stale)
  base: STRING,
  invalid: BOOL,
  weakensChecks: BOOL,
  appliedBy: STRING,
  appliedAt: STRING,
}, ['id', 'file', 'diff', 'evidence', 'trigger', 'state', 'weakensChecks']);

// #785: an automatic retrospective (learnings-inbox.js retrospectiveHistory) with its run's state: status (null while
// not started), costUsd (what it cost, else the estimate reserved), error
const RETROSPECTIVE = shape({
  kind: STRING, workflow: STRING, step: STRING, runId: STRING, retrospectiveRunId: { type: ['string', 'null'] },
  queuedAt: NUMBER, pending: BOOL, proposals: NUMBER, partial: BOOL, focus: STRING,
  status: { type: ['string', 'null'] }, costUsd: { type: ['number', 'null'] }, error: { type: ['string', 'null'] },
}, ['runId', 'status']);
// the most retrospectives Self-improvement lists
const RETROSPECTIVES_SHOWN = 50;

function withRun(ctx, entry) {
  const run = entry.retrospectiveRunId ? runs.findRun(ctx.ws.runs, entry.retrospectiveRunId) : null;
  const { estimatedUsd, ...rest } = entry;
  const cost = run && Number.isFinite(run.costUsd) ? run.costUsd : estimatedUsd;
  return { ...rest, status: run?.status || null, costUsd: Number.isFinite(cost) ? cost : null, error: run?.error ? String(run.error) : null };
}

// #983: an owner's answer to a proposal can free a finding that waits for it
function answered(ctx, item) {
  ctx.checkRetrospectives?.();
  return item;
}

module.exports = (ctx) => [
  // #785: Skills › Self-improvement: the switch and caps (settings `retrospectives`, saved with settings:set) and the
  // automatic retrospectives, newest first
  {
    channel: 'skills:selfImprovement', method: 'selfImprovement',
    schema: { result: shape({ settings: shape({ mode: STRING, perDay: NUMBER, perRun: NUMBER }), retrospectives: listOf(RETROSPECTIVE) }, ['settings', 'retrospectives']) },
    fn: () => ({
      settings: workspace.readSettings(ctx.ws).retrospectives,
      retrospectives: learnings.retrospectiveHistory(ctx.ws.root).slice(0, RETROSPECTIVES_SHOWN).map((entry) => withRun(ctx, entry)),
    }),
  },
  // #785: the automatic retrospectives of one finished run (the Run screen's note), newest first
  {
    channel: 'skills:runRetrospectives', method: 'runRetrospectives', params: ['runId'],
    schema: { params: args({ runId: text(200) }, ['runId']), result: listOf(RETROSPECTIVE) },
    fn: ({ runId }) => learnings.retrospectiveHistory(ctx.ws.root).filter((entry) => entry.runId === runId).map((entry) => withRun(ctx, entry)),
  },
  { channel: 'skills:learnings', method: 'listLearnings', schema: { result: listOf(LEARNING) }, fn: () => learnings.listLearnings(ctx.ws.root) },
  { channel: 'skills:applyLearning', method: 'applyLearning', params: ['id'], schema: { params: LEARNING_ID, result: LEARNING }, fn: ({ id }) => answered(ctx, learnings.applyLearning(ctx.ws.root, requireId(id, 'learning id'))) },
  { channel: 'skills:dismissLearning', method: 'dismissLearning', params: ['id'], schema: { params: LEARNING_ID, result: LEARNING }, fn: ({ id }) => answered(ctx, learnings.dismissLearning(ctx.ws.root, requireId(id, 'learning id'))) },
  { channel: 'skills:list', method: 'listSkills', schema: { result: listOf(OBJECT) }, fn: () => skills.listSkills(ctx.ws.skills) },
  { channel: 'skills:create', method: 'createSkill', params: 'data', schema: { params: SKILL_DATA, result: OBJECT }, fn: (data) => skills.createSkill(ctx.ws.skills, requireObject(data, 'skill')) },
  { channel: 'skills:save', method: 'saveSkill', params: ['id', 'data'], schema: { params: args({ id: SKILL_ID, data: SKILL_DATA }, ['id']), result: OBJECT }, fn: ({ id, data }) => skills.saveSkill(ctx.ws.skills, requireId(id, 'skill id'), requireObject(data, 'skill')) },
  // Moves to the trash (recoverable), does not delete permanently. id: the skill's id or its folder's
  // path (reduced to its name); the result is the host's trashItem's.
  { channel: 'skills:remove', method: 'removeSkill', params: 'id', schema: { params: text(200), result: ANY }, fn: (id) => ctx.host.trashItem(path.join(ctx.ws.skills, skillName(id))) },
];
