// Service area: usage, budgets and prices (the Usage screen, packages/engine/domains/usage/usage.js) and analytics (tokens
// and session metrics over a date range, packages/engine/domains/analytics/analytics.js), with the supervisor's report on it, and
// Analytics' Repository performance tab (packages/engine/domains/project/repo-performance.js, #159) and Agents tab (#280,
// packages/engine/domains/agents/agents-usage.js: what the Oracle, the Product Owner and the Supervisor chat cost).
// `agentUsageRuns` is the spend that is in no run folder, for Usage and every monthly budget check; #721:
// `agentUsageTurns`, the same spend per turn, for the day's and the night's budget (areas/budget.js budgetNow).
// `supportBudget` (#914): a provider's monthly budget for a call outside a run (packages/engine/domains/accounts/support-turn.js).
// `monthBudget` (#983): what each provider used this month, for every monthly budget check: computed in the usage worker,
// once until something it counts changes.

const path = require('path');
const {
  resolveCommand,
  resolveCommandAsync,
} = require('../../engine/providers');
const simulation = require('../../engine/simulation');
const workspace = require('../../domains/workspace/workspace');
const projects = require('../../domains/project/projects');
const usage = require('../../domains/usage/usage');
const agentsUsage = require('../../domains/agents/agents-usage');
const analytics = require('../../domains/analytics/analytics');
const oracle = require('../../domains/oracle/oracle');
const productOwner = require('../../domains/po/product-owner');
const supervisorChat = require('../../domains/supervisor/supervisor-chat');
const repoPerformance = require('../../domains/project/repo-performance');
const roadmap = require('../../domains/roadmap/roadmap');
const runs = require('../../domains/run/runs');
const { isRelease, itemRuns } = require('@craftorio/shared/roadmap-model');
const localUsageWorker = require('../../domains/local/local-usage');
const { storeFor } = require('../../domains/workspace/store');
const supervisor = require('../../domains/supervisor/supervisor');
const {
  BUNDLED_SKILLS_DIR,
  folderMatcher,
  num,
} = require('../common');

module.exports = (ctx) => {
  const oracleDir = () => ctx.ws.oracle || path.join(ctx.ws.root, 'oracle');
  const supervisorDir = () => ctx.ws.supervisor || path.join(ctx.ws.root, 'supervisor');

  // The Oracle's, (#280) the Supervisor chat's and (#72) the Product Owner's spend is in no run folder:
  // their days are added as runs (computeUsage's and budgetBaseline's `extraRuns`).
  function agentUsageRuns() {
    const { timeZone } = workspace.readSettings(ctx.ws);
    return [
      ...oracle.usageRuns(oracleDir(), timeZone),
      ...productOwner.usageRuns(ctx.ws.backlog, timeZone),
      ...supervisorChat.usageRuns(supervisorDir(), timeZone),
    ];
  }

  // #721: the same spend, one line per real turn (the day's budget counts each at its own time: agents-usage.js agentTurnRuns)
  function agentUsageTurns() {
    return [...oracle.usageLines(oracleDir()), ...productOwner.usageLines(ctx.ws.backlog), ...supervisorChat.usageTurns(supervisorDir())];
  }

  // Analytics' Agents tab (#280): the three agents' totals, days and sessions in a range of the
  // owner's local days (#273), and the Oracle's spend today against its daily budget
  function agentsSnapshot({ from, to } = {}) {
    const settings = workspace.readSettings(ctx.ws);
    const { timeZone } = settings;
    const range = analytics.dateRange({ from, to, timeZone });
    // strict: a usage file that cannot be read is an error on the tab, not an agent without turns
    const strict = { strict: true };
    const out = agentsUsage.agentsAnalytics({
      oracle: oracle.usageLines(oracleDir(), strict), productOwner: productOwner.usageLines(ctx.ws.backlog, strict), supervisor: supervisorChat.usageTurns(supervisorDir(), strict),
      from: range.from, to: range.to, timeZone,
    });
    const { dailyBudgetUsd } = oracle.oracleSettings(settings);
    out.agents.oracle.today = { spentUsd: oracle.spentOn(oracleDir(), new Date(), timeZone), limitUsd: dailyBudgetUsd };
    return out;
  }

  // #389: the CLIs' transcripts are scanned in a worker thread, incrementally, with each file's state
  // kept in the workspace's index: the main process never blocks on them. #408: under host.cliHome when
  // set (tests), the user's home otherwise
  const localUsage = () => localUsageWorker.readLocalUsageAsync({ home: ctx.host.cliHome, index: storeFor(ctx.ws.runs)?.path });

  // #983: usage.sharedBaseline over this workspace. `outside`: with the CLIs' own use, for the budgets that count it;
  // `listed`: the caller has just listed the runs, so the index already has what another process recorded
  const baseline = usage.sharedBaseline((options) => localUsageWorker.budgetBaselineAsync({
    ...options, home: ctx.host.cliHome, index: storeFor(options.runsDir)?.path,
  }));
  async function monthBudget({ ws = ctx.ws, settings = workspace.readSettings(ws), outside = false, listed = false } = {}) {
    if (!listed) await runs.rebuildIndexAsync(ws.runs);
    if (ctx.ws !== ws) throw new Error('The workspace changed.');
    return baseline({ runsDir: ws.runs, settings, extraRuns: agentUsageRuns(), outside, revision: () => storeFor(ws.runs)?.spendRevision() ?? null });
  }

  // #914: the provider's monthly budget and what counts in it now, null when it has none: the finished runs, the agents'
  // turns, the sessions of the runs in progress and, with countOutside, the CLIs' own logs
  async function supportBudget(ws, provider) {
    const settings = workspace.readSettings(ws);
    const own = settings.budgets?.[provider];
    if (!own?.monthlyUsd && !own?.monthlyTokens) return null;
    const used = await monthBudget({ ws, settings, outside: own.countOutside });
    return usage.withPeerUsage(used, ctx.activePeerSessions?.() || [], settings.prices)[provider];
  }

  // the totals are computed in the usage worker (#389), from the run folders and the CLIs' transcripts
  async function usageSnapshot(scope = 'orchestrator') {
    const found = await Promise.all(usage.PROVIDERS.map((p) => resolveCommandAsync(p.command)));
    const live = [...ctx.active.values()].filter((r) => r.status === 'running' && !r.mock).map((r) => ({
      run_id: r.runId, workflow: r.wf.metadata?.name, started_at: new Date(r.startedAt).toISOString(), sessions: [...r.sessions.values()].map((x) => r.snapshot(x)),
    }));
    const installed = Object.fromEntries(usage.PROVIDERS.map((p, i) => [p.id, !!found[i]]));
    const out = await localUsageWorker.computeUsageAsync({
      runsDir: ctx.ws.runs, settings: workspace.readSettings(ctx.ws), live, installed, scope, extraRuns: agentUsageRuns(), home: ctx.host.cliHome, index: storeFor(ctx.ws.runs)?.path,
    });
    // #206: today's (or tonight's) spending against the budget, for the top bar ("$38 / $60 today")
    let spending = null;
    try { spending = ctx.budgetNow(); } catch (e) { console.error('budget:', e); }
    return { ...out, spending };
  }

  // The CLIs' transcripts are read in both scopes: they add tool calls, prompts, files... to run sessions.
  async function analyticsSnapshot({ scope, from, to } = {}) {
    const local = await localUsage();
    const within = folderMatcher();
    const projectList = projects.listProjects(ctx.ws.projects);
    const projectOf = (cwd) => {
      const p = cwd && projectList.find((x) => [x.folder, ...(x.previousFolders || [])].some((d) => within(cwd, d)));
      return p ? { id: p.id, name: p.name } : null;
    };
    return analytics.computeAnalytics({
      runsDir: ctx.ws.runs, local, settings: workspace.readSettings(ctx.ws), projects: projectList, projectOf,
      scope: scope === 'machine' ? 'machine' : 'orchestrator', from, to,
    });
  }

  // Analytics' Repository performance tab (#159): one project's runs in a range, from the run folders,
  // the index and the project's local clone. Default project: the one with the latest run.
  async function repositoryPerformance({ projectId, from, to, marker } = {}) {
    const started = Date.now();
    const projectList = projects.listProjects(ctx.ws.projects);
    const all = runs.listRuns(ctx.ws.runs).filter((r) => !r.mock);
    const project = projectList.find((p) => p.id === projectId)
      || projectList.find((p) => all.some((r) => runs.projectOf(r, projectList)?.id === p.id)) || projectList[0] || null;
    const list = project ? runs.runsForProject(all, project) : [];
    // #555: the stages only, not the release entries between them
    const stages = project ? roadmap.readRoadmap(ctx.ws.backlog, project.id).stages.filter((s) => !isRelease(s)).map((s, i) => ({
      name: s.name || `Stage ${i + 1}`, runIds: s.items.flatMap(itemRuns),
    })) : [];
    const perf = await repoPerformance.repositoryPerformance({
      runs: list, repo: project?.isGit ? project.folder : null, store: storeFor(ctx.ws.runs), from, to, marker, stages,
    });
    return {
      ...perf,
      // #197: the project picker: every project, one without a git folder listed with the reason
      projects: projectList.map((p) => ({
        id: p.id, name: p.name, folder: p.folder || null, isGit: !!p.isGit,
        reason: p.isGit ? null : p.folder ? 'Its folder is not a git repository: no commits to count.' : 'It has no folder.',
      })),
      project: project ? { id: project.id, name: project.name, folder: project.folder, isGit: !!project.isGit } : null,
      elapsedMs: Date.now() - started,
    };
  }

  // The supervisor's report on the range; it calls a real model unless `mock` (the UI asks first).
  // attachments: images for the question (#129)
  async function analyzeAnalytics({ scope, from, to, question, mock, attachments } = {}) {
    if (!mock) simulation.refuseReal('the supervisor\'s CLI (claude)');
    const a = await analyticsSnapshot({ scope, from, to });
    return supervisor.analyzeSessions({
      report: analytics.analyticsReport(a), from: a.from, to: a.to, scope: a.scope, question, mock: !!mock,
      attachments: Array.isArray(attachments) ? attachments : [],
      reportsDir: ctx.ws.reports, skillsDirs: [ctx.ws.skills, BUNDLED_SKILLS_DIR], resolveCommand,
      language: workspace.readSettings(ctx.ws).language, // #327
    });
  }

  function setBudget({ provider, budget, scope }) {
    if (!usage.PROVIDERS.some((p) => p.id === provider)) throw new Error(`Unknown provider: ${provider}`);
    const budgets = { ...workspace.readSettings(ctx.ws).budgets };
    budgets[provider] = {
      monthlyUsd: num(budget?.monthlyUsd), monthlyTokens: num(budget?.monthlyTokens),
      blockOnLimit: budget?.blockOnLimit !== false, countOutside: !!budget?.countOutside,
    };
    ctx.events.emit('settings:changed', workspace.writeSettings(ctx.ws, { budgets })); // #983: a finding may wait for it
    return usageSnapshot(scope);
  }

  function setPrice({ model, price, scope }) {
    if (!String(model || '').trim()) throw new Error('Model is required.');
    const prices = { ...workspace.readSettings(ctx.ws).prices };
    const clean = { input: +price?.input || 0, output: +price?.output || 0, cache_read: +price?.cache_read || 0 };
    if (!clean.input && !clean.output && !clean.cache_read) delete prices[model];
    else prices[model] = clean;
    ctx.events.emit('settings:changed', workspace.writeSettings(ctx.ws, { prices })); // #983
    return usageSnapshot(scope);
  }

  return {
    agentsSnapshot,
    agentUsageRuns,
    agentUsageTurns,
    analyticsSnapshot,
    analyzeAnalytics,
    localUsage,
    monthBudget,
    repositoryPerformance,
    setBudget,
    setPrice,
    supportBudget,
    usageSnapshot,
  };
};
