// Service area: the spending budget (#206, packages/engine/domains/usage/budget.js). `budgetNow` is today's (and the Night
// watch's) spending against the caps of settings.json, from the run list (live runs included) and, #721, the agents'
// turns (areas/usage.js agentUsageTurns: the Oracle's, so the import's analyses, the Product Owner's, the Supervisor chat's);
// `budgetBlock` is the cap the next roadmap start would pass, for the roadmaps (areas/roadmap.js) and
// the live roadmap's refills (areas/live-roadmap.js); `budgetAction` is the paused roadmap's "Raise
// for today" / "Resume anyway". The top bar reads `budgetNow` (channel budget:get).

const agentsUsage = require('../../domains/agents/agents-usage');
const budget = require('../../domains/usage/budget');
const roadmaps = require('../../domains/roadmap/roadmap');
const runs = require('../../domains/run/runs');
const workspace = require('../../domains/workspace/workspace');
const { nightWatch } = require('../../domains/oracle/oracle-actions');

module.exports = (ctx) => {
  // `list`: the runs, when the caller has listed them (#983)
  function budgetNow(now = new Date(), list = runs.listRuns(ctx.ws.runs)) {
    const { ws } = ctx;
    const settings = workspace.readSettings(ws);
    const caps = budget.budgetSettings(settings);
    const night = nightWatch(ws.oracle, now.getTime());
    // #721: the agents' turns too (the import's analyses are the Oracle's): the top bar's "today" includes them
    let turns = [];
    try { turns = ctx.agentUsageTurns?.() || []; } catch (e) { console.error('budget: the agents\' usage:', e); }
    const state = budget.budgetState({ settings, runs: [...list, ...agentsUsage.agentTurnRuns(turns)], night, now });
    return { ...state, caps, text: budget.meterText(state) };
  }

  /** The cap a start of `next` (US$, or { usd, tokens }: #143) would pass for this roadmap (null: none, or "Resume anyway" covers it). */
  function budgetBlock(roadmap, next = 0) {
    const caps = budget.budgetSettings(workspace.readSettings(ctx.ws));
    if (!budget.hasCaps(caps)) return null;
    const state = budgetNow();
    if (budget.waived(roadmap, state)) return null;
    const over = budget.overBudget(state, next);
    return over ? { ...over, state } : null;
  }

  // "Raise for today" (the cap becomes what is spent plus the next stage, for this day or night) or
  // "Resume anyway" (this roadmap ignores the cap until the day or the night ends); both start it again.
  async function budgetAction({ projectId, action }) {
    const { ws } = ctx;
    const id = String(projectId);
    const r = roadmaps.readRoadmap(ws.backlog, id);
    const state = budgetNow();
    if (action === 'raise') {
      const paused = r.budget || {};
      const period = paused.period || (state.night ? 'night' : 'day');
      const p = (period === 'night' ? state.night : state.day) || {};
      const settings = workspace.readSettings(ws);
      // #143: a pause by a token cap raises the token cap
      workspace.writeSettings(ws, { budget: budget.raiseFor(settings, {
        period,
        unit: paused.unit === 'tokens' ? 'tokens' : 'usd',
        spentUsd: p.spentUsd,
        nextUsd: paused.stageUsd ?? paused.nextUsd ?? 0,
        spentTokens: p.spentTokens,
        nextTokens: paused.stageTokens ?? paused.nextTokens ?? 0,
        night: state.night ? { startedAt: state.night.since } : null,
      }) });
      ctx.events.emit('settings:changed', workspace.readSettings(ws));
      roadmaps.setState(ws.backlog, id, 'running');
    } else if (action === 'resume') {
      roadmaps.waiveBudget(ws.backlog, id, budget.waiverKey(state));
    } else {
      throw new Error(`Unknown budget action: ${action}`);
    }
    await ctx.dispatchRoadmaps?.();
    return roadmaps.readRoadmap(ws.backlog, id);
  }

  return {
    budgetAction,
    budgetBlock,
    budgetNow,
  };
};
