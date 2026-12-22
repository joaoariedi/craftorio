// Service area: what 'run:meta' pushes about a run, its PR (#84) and its title. The PR is read
// with gh/glab (no LLM), cached by URL: the runs in progress every minute and on their events,
// finished runs when a list shows them (runs:prState). A change is pushed as { runId, pr } or
// { runId, title, customTitle }. A simulated run's PR is not real: never read (unless
// host.readPrJson stands in for gh/glab).
// #169: the first time a run's PR is read merged, the run's project's default branch is brought up to its remote
// (domains/project/default-branch-update.js, #137's rules), in the background: every tab then reads the merged code.
// A merge commit the local branch already contains is skipped without a fetch (hasCommit).
// #596: overviewPr, a run's PR as the runs' summary shows it (run-pr.js RUN_PR_STATES), from a second cache read in
// the background (run-pr.js fetchRunPrState: it also reads the review a branch rule requires).

const path = require('path');
const {
  hasCommit,
  updateDefaultBranch,
} = require('../../domains/project/default-branch-update');
const projects = require('../../domains/project/projects');
const runs = require('../../domains/run/runs');
const runPr = require('../../domains/run/run-pr');
const { timedAs } = require('../../engine/blocking');

const SIMULATED_PR = { state: 'unknown', detail: 'simulated run: its PR is not real, so it is not read' };

module.exports = (ctx) => {
  const { host, events } = ctx;
  const prs = runPr.prCache({ reader: host.readPrJson });
  const unreadPr = (mock) => !!mock && !host.readPrJson;
  const prSeen = new Map(); // run id → "url state" last pushed

  function withPrState(pr, mock) {
    if (!pr) return null;
    if (unreadPr(mock)) return { ...pr, ...SIMULATED_PR, checkedAt: null };
    const hit = prs.get(pr.url);
    return hit ? runPr.withRead(pr, hit) : { ...pr, state: null, detail: null, checkedAt: null };
  }

  // #797: a PR read through the same cache the lists use (areas/roadmap.js: the PRs its items wait for)
  const refreshPr = (pr, options) => prs.refresh(pr, options);

  // #596: a run's PR as the runs' summary shows it ({ number, url, state }: run-pr.js RUN_PR_STATES, null while
  // unread or unreadable), from its own cache: a reading never waits for the platform. A PR not read yet (or older
  // than the cache's 5 minutes, an ended one never) is read in the background; `onRead` is called when a read ends.
  // maxAgeMs 0 reads it again now (the PR's state changed in the lists' cache: run:meta { pr }).
  const runStates = runPr.prCache({ reader: host.readPrJson, fetch: runPr.fetchRunPrState });
  function overviewPr(pr, mock, onRead = () => {}, { maxAgeMs = undefined } = {}) {
    if (!pr) return null;
    const shown = (hit) => ({ number: pr.number ?? null, url: pr.url ?? null, state: runPr.RUN_PR_STATES.includes(hit?.state) ? hit.state : null });
    if (unreadPr(mock) || !pr.url) return shown(null);
    const before = runStates.get(pr.url);
    runStates.refresh(pr, maxAgeMs === undefined ? undefined : { maxAgeMs })
      .then((after) => { if (after?.checkedAt !== before?.checkedAt) onRead(); })
      .catch((e) => console.error('run PR:', e.message));
    return shown(before);
  }

  // #169: a run's PR read merged → its project's default branch follows (once per PR), never for a simulated run;
  // a merge the local branch already contains (an old run in a list) needs no fetch
  const followed = new Set(); // PR urls
  async function follow(folder, mergedCommit) {
    if (await hasCommit(folder, mergedCommit)) return;
    const out = await updateDefaultBranch(folder);
    if (!out.ok && out.reason === 'fetch-failed') console.error('run PR merged: the default branch was not updated:', out.text);
  }
  function followMain(pr, projectId, mock) {
    if (pr?.state !== 'merged' || !projectId || mock || followed.has(pr.url)) return pr;
    followed.add(pr.url);
    let folder = null;
    try { folder = projects.readProject(ctx.ws.projects, projectId)?.folder || null; } catch { folder = null; }
    if (folder) follow(folder, pr.mergedCommit).catch((e) => console.error('run PR merged:', e.message));
    return pr;
  }

  async function refreshLivePr(run, maxAgeMs) {
    if (!run.pr) return;
    const pr = unreadPr(run.mock) ? withPrState(run.pr, true) : followMain(await prs.refresh(run.pr, { maxAgeMs }), run.projectId, run.mock);
    const key = `${pr.url} ${pr.state}`;
    if (prSeen.get(run.runId) === key) return;
    prSeen.set(run.runId, key);
    events.emit('run:meta', { runId: run.runId, pr });
  }

  // { title, customTitle } of a run in progress (meta.json, the run it resumes, its issue or task)
  // #207: a run recorded (or resumed) before #207 has its local issues marked first, as the lists do (run-lists.js)
  const marked = (issues, projectId) => (ctx.withLocalRunIssues && Array.isArray(issues) ? ctx.withLocalRunIssues({ issues }, projectId).issues : issues);
  const liveTitle = (run) => runs.runTitle(ctx.ws.runs, run.runId, { issues: marked(run.issues, run.projectId), inputs: run.inputs });

  const prTimer = setInterval(timedAs('run PR check', () => {
    for (const run of ctx.active.values()) refreshLivePr(run, 0).catch((e) => console.error('run PR:', e.message));
  }), 60 * 1000);
  prTimer.unref?.();

  // The PR of a run with its state read now (or from the cache, under 5 minutes old): the lists ask
  // for the runs they show. null when the run opened none.
  async function runPrState({ runId }) {
    const id = path.basename(ctx.runFolder(runId));
    const run = ctx.active.get(id);
    const r = run ? { pr: run.pr, mock: run.mock, projectId: run.projectId } : runs.readRun(ctx.ws.runs, id);
    if (!r?.pr) return null;
    return unreadPr(r.mock) ? withPrState(r.pr, true) : followMain(await prs.refresh(r.pr), r.projectId, r.mock);
  }

  // The owner's title for a run (empty: back to the default), in runs/<id>/meta.json: events.jsonl
  // is never touched. Pushed on 'run:meta' so every window and list shows it.
  function setRunTitle({ runId, title }) {
    const dir = ctx.runFolder(runId);
    const id = path.basename(dir);
    runPr.writeTitle(dir, title);
    const run = ctx.active.get(id);
    const r = run ? null : runs.readRun(ctx.ws.runs, id);
    const out = { runId: id, ...runs.runTitle(ctx.ws.runs, id, run ? { issues: marked(run.issues, run.projectId), inputs: run.inputs } : { issues: marked(r?.issues, r?.projectId), task: r?.task }) };
    events.emit('run:meta', out);
    return out;
  }

  return {
    liveTitle,
    overviewPr,
    refreshLivePr,
    refreshPr,
    runPrState,
    setRunTitle,
    stopPrTimer: () => clearInterval(prTimer),
    withPrState,
  };
};
