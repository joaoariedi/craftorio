// @ts-check
// The pull request side of a live run in areas/runs.js (split out of it at the file-size cap): the PR monitor's
// probe (prMonitorProbe), the account's rights on the PR (prRights), the card's Merge / Close / Ask for a fix
// (prActions) and the Roadmap card's reload after a monitor read (prCardChanged).

const { readProject } = require('../domains/project');
const runPr = require('../domains/run/run-pr');
const { buildFixRequest } = require('../engine/run/pr-fix');
const { parseTarget } = require('../engine/probes');
const { clientError } = require('./common');

// #809: the WorkflowRun `probe` option. A `pr_monitor` read is run-pr.js fetchPrMonitor (gh/glab, no LLM,
// the card's CI, review, conflicts, comments and result), through host.readPrJson when the host gives one
// (tests, UI checks); a simulated run without it, and every other probe, stay the machine's.
// #810: each read also gives the card's merge choices (run-pr.js mergeOptions), with the account's rights read
// once per run (a simulated run without the host's reader: it may merge, never bypass).
function prMonitorProbe(ctx, getRun) {
  return async (a) => {
    const reader = ctx.host?.readPrJson;
    const run = getRun();
    const simulated = run?.mock && !reader;
    if (a.probe !== 'pr_monitor') return run.machine.probe(a);
    const card = simulated ? await run.machine.probe(a) : await runPr.fetchPrMonitor({ url: a.target }, reader ? { reader } : {});
    const rights = await prRights(ctx, run, a.target);
    // #422: native_auto_merge, the repository has the platform's own auto-merge on (the same read as the rights)
    // #787: can_bypass, the account may merge ignoring the protection (a hotfix's auto-merge, engine/run/pr-auto-merge.js)
    return { ...card, merge_options: runPr.mergeOptions(card, { ...rights, fork: run.ctx?.inputs?.mode === 'fork' }), ...(rights.nativeAutoMerge ? { native_auto_merge: true } : {}), ...(rights.canBypass ? { can_bypass: true } : {}) };
  };
}

// #810: the account's rights on a run's PR, read once per run ({ canMerge, canBypass, login })
function prRights(ctx, run, url) {
  const reader = ctx.host?.readPrJson;
  if (run?.mock && !reader) return Promise.resolve({ canMerge: true, canBypass: false, login: null });
  if (!run.prRights || run.prRights.url !== url) {
    const opts = reader ? { reader } : {};
    run.prRights = { url, read: Promise.all([runPr.readMergeRights({ url }, opts), runPr.readLogin({ url }, opts)]).then(([r, login]) => ({ ...r, login })) };
  }
  return run.prRights.read;
}

// #810: Merge (admin: ignoring the protection) and Close from the PR monitor's card, on a live run waiting in
// it. The platform's command goes through host.runPrCommand when the host gives one (tests, UI checks), else
// the run's machine (a simulated run reaches no platform). mergePr reads the PR again first and refuses what
// the card should not have offered; the run records the outcome (WorkflowRun.prActedFromApp).
function prActions(ctx, liveRun, active) {
  const target = (runId) => {
    const run = liveRun(runId);
    if (!run) throw clientError(`Run ${runId} is not running in this app window.`);
    const at = run.prMonitorTarget?.();
    if (!at) throw clientError(`Run ${run.runId} is not waiting for its pull/merge request's merge.`);
    return { run, at };
  };
  const runner = (run) => (cli, args) => (ctx.host?.runPrCommand ? ctx.host.runPrCommand(cli, args) : run.machine.prCommand({ cli, args }));
  const projectOf = (run) => {
    if (!run.projectId || !ctx.ws) return null;
    try { return readProject(ctx.ws.projects, run.projectId); } catch { return null; /* a project removed meanwhile */ }
  };

  // #807: a live run stacked on this PR (its parent_pr) moves its own PR onto the base after the merge
  // (transitions.js holdForStackParent): the parent's branch stays until then, or its PR would close
  const hasStacked = (run, url) => {
    const n = String(parseTargetId(url) ?? '');
    return [...active.values()].some((r) => r !== run && [url, n].includes(String(r.ctx?.inputs?.parent_pr ?? '').trim()));
  };

  async function mergeRunPr(/** @type {{ runId?: string, admin?: boolean }} */ { runId, admin = false } = {}) {
    const { run, at } = target(runId);
    const rights = await prRights(ctx, run, at.url);
    const fork = run.ctx?.inputs?.mode === 'fork';
    const simulated = run.mock && !ctx.host?.readPrJson;
    // the project's setting (project settings: "Delete the branch after a merge from the app")
    const deleteBranch = projectOf(run)?.deleteBranchAfterMerge === true && !simulated && !hasStacked(run, at.url);
    const r = simulated ? await simulatedMerge(run, at, { admin: !!admin, fork })
      : await runPr.mergePr({ url: at.url }, { admin: !!admin, ...rights, fork, deleteBranch, reader: ctx.host?.readPrJson || undefined, run: runner(run) });
    run.prActedFromApp({ action: 'merge', admin: !!admin, by: rights.login, merged: r.merged, commit: r.commit, error: r.error });
    return { merged: !!r.merged, ...(r.commit ? { commit: r.commit } : {}), ...(r.error ? { error: r.error } : {}), ...(r.blockers ? { blockers: r.blockers } : {}) };
  }

  // a simulated run without the host's reader: the card's last choices decide, the machine merges nothing
  async function simulatedMerge(run, at, { admin, fork }) {
    const o = at.card?.merge_options || runPr.mergeOptions(at.card, { fork });
    if (!(admin ? o.bypass : o.merge)) return { merged: false, blockers: o.blockers || [], error: `blocked: ${(o.blockers || []).join(', ') || 'not mergeable'}` };
    await run.machine.prCommand({ cli: 'simulated', args: ['pr', 'merge'] });
    return { merged: true };
  }

  async function closeRunPr(/** @type {{ runId?: string }} */ { runId } = {}) {
    const { run, at } = target(runId);
    if (run.ctx?.inputs?.mode === 'fork') throw clientError('Fork + PR: the upstream\'s maintainers close the pull request.');
    const rights = await prRights(ctx, run, at.url);
    const r = await runPr.closePr({ url: at.url }, { run: runner(run) });
    run.prActedFromApp({ action: 'close', by: rights.login, closed: r.closed, error: r.error });
    return { closed: !!r.closed, ...(r.error ? { error: r.error } : {}) };
  }

  // #811: "Ask for a fix" from the card: the requests the owner picked among the card's (only trusted authors'
  // are sent, as quoted data: run-pr.js buildFixRequest) and their note; nothing to send → the run gets nothing
  async function askRunPrFix(/** @type {{ runId?: string, ids?: any[], note?: string }} */ { runId, ids = [], note = '' } = {}) {
    const { run, at } = target(runId);
    const requests = at.card?.requests || [];
    const r = buildFixRequest({ requests, ids: ids || [], note: note || '', round: (run.prFixRounds || 0) + 1 });
    if (!r.ok) return { queued: false, refused: r.refused, error: r.error };
    const rights = await prRights(ctx, run, at.url);
    const sent = new Set(r.sent.map(String));
    const out = await run.prFixFromApp({ prompt: r.prompt, ids: r.sent, note: String(note || '').trim(), by: rights.login, requests: requests.filter((q) => sent.has(String(q.id))) });
    return { ...out, refused: r.refused };
  }

  // #811: a fix round that pushed a commit: the run replies on each thread it fixed (never resolving it)
  function replyPrFix(run, ev) {
    if (ev.type !== 'pr.fix' || ev.status !== 'fixed' || !ev.url || !(ev.requests || []).some((q) => q.thread)) return;
    if (run.mock && !ctx.host?.runPrCommand) return; // a simulated run reaches no platform
    runPr.replyToFixed({ url: ev.url }, { requests: ev.requests, commit: ev.commit || '', run: runner(run) })
      .then((r) => {
        for (const e of r.errors) run.emitEvent?.('log', { level: 'warn', step_id: ev.step_id, message: `Could not reply on the pull request's thread ${e.id}: ${e.error}` });
      })
      .catch((e) => console.error('PR reply:', e.message));
  }

  return { askRunPrFix, closeRunPr, mergeRunPr, replyPrFix };
}
const parseTargetId = (url) => parseTarget(url)?.id ?? null;

// #809: a monitor read of a roadmap item's run changes its card on the Roadmap: the Backlog reloads it
// (#810: and a merge tried from the app, its message on the card)
function prCardChanged(ctx, run, ev) {
  if (!['pr.fix', 'pr.merge', 'pr.monitor'].includes(ev.type) || !run.projectId) return;
  ctx.events?.emit('backlog:changed', { projectId: run.projectId, file: 'roadmap', watching: !!ctx.backlogWatching?.() });
}

module.exports = {
  prActions,
  prCardChanged,
  prMonitorProbe,
};
