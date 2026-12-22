// @ts-check
// #640 Service side of the Roadmap's file check (packages/engine/domains/roadmap/roadmap-files.js), used by
// areas/roadmap.js:
// - checkRoadmap(projectId, runOf): on every dispatch (after a merge, an edit, the start-up), before the roadmap
//   advances, also while it is still `planned`: each planned item's expected files against the committed tree of the
//   project's base (its base branch, origin/<base> first for a project with a repository: baseRefCandidates), its
//   `fileMap` stored on the item, then the order built again (roadmap-schedule.js rebuildOrder) stored as the roadmap's
//   `fileOrder` (the stored one, with what changed last time, is kept when nothing new). Written only when something
//   changed. A project with no folder, no git or no base is not checked and nothing is removed.
// - the running items' changed files (`changedOf(runId)`, the area's roadmapRun): read here once per dispatch of their
//   project, and again right before a start (#1035), from each run's worktree (its worktree.ready event) and kept in
//   memory with the project they belong to (a dispatch forgets only its own project's ended runs): a draw or a poll
//   never runs git. #618: with the keys each changed translation catalog really changed (its base commit's JSON against the worktree's), null when
//   one cannot be read (the schedule then holds). #1035: a recorded worktree that is gone keeps its files, its keys null.
// - startHold(projectId, item, others): the last look right before a start: the item's files against the base as it is
//   now (the issues just read again), against what the running items (and the ones started in the same step) changed.
//   #1035: their changes are read again here, as the dispatch may have read them long before this start. With no base to
//   check, or a check that fails, its stored files and the ones its text lists now: either one holds.
//   #1036: so too for an item its refinement stopped, compared with nobody by the schedule, which may start after all
//   (the failed issue of its group was closed on the platform).
// - baseMoved(projectId): whether the base moved since the last check (a push from outside the app): the area's
//   minute check dispatches again.
// A split (or rewritten) path asks the Product Owner (domains/po/po-split-files.js) in the background, never in a
// simulation nor for a simulated item, with the text of all the item's issues; the answer is kept per item, path and
// candidates, in memory and in the item's stored map (the change's `chosen`: a later merge or a restart does not ask
// again), and the roadmaps are dispatched again with it.
// #698 An item that names no file (the check's `question`, "Which files will this change?") asks the Product Owner
// once in the background for a guess (domains/po/po-item-files.js), the same way: the paths on the base (or new) are
// written back into its first issue as `## Expected files` and kept in the stored map's `question.answer` (kept even
// when the write fails); until then, and with no answer, the item has no files and waits for nobody. A question that
// gets no answer (the budget, a failed turn) is marked in memory only: the next start of the app asks again.

'use strict';

const fs = require('fs');
const path = require('path');
const simulation = require('../engine/simulation');
const { baseRefCandidates } = require('../engine/base-ref');
const { gitOut } = require('./common');
const { projectBaseBranchNow } = require('../domains/project');
const { itemIssues } = require('../domains/backlog/issues');
const roadmaps = require('../domains/roadmap/roadmap');
const backlog = require('../domains/backlog/backlog');
const {
  checkItemFiles,
  commitOf,
  present,
  treeOf,
} = require('../domains/roadmap/roadmap-files');
const { filesHold, rebuildOrder, sameOrder } = require('../domains/roadmap/roadmap-schedule');
const { changedCatalogKeys, isCatalog } = require('../engine/expected-files');
const { gitSync } = require('../engine/engine-git');

// #618: the keys a run changed in a catalog of its worktree, or null (it cannot be read). A side without the file is an
// empty catalog: every key of the other side was added or removed.
function catalogKeys({ dir, base }, file) {
  try {
    const from = gitSync(dir, ['merge-base', base, 'HEAD']).trim();
    const onBase = gitSync(dir, ['ls-tree', '--name-only', '--full-tree', from, '--', file]).trim();
    const before = onBase ? gitSync(dir, ['show', `${from}:${file}`]) : '{}';
    const now = path.join(dir, file);
    return changedCatalogKeys(before, fs.existsSync(now) ? fs.readFileSync(now, 'utf8') : '{}');
  } catch { return null; }
}

/**
 * @param {any} ctx the service's context (ws, productOwnerAgentOptions)
 * @param {{ readProject: (id: string) => any, runEvents: (runId: string) => any[], redispatch: () => any }} deps
 */
module.exports = (ctx, { readProject, runEvents, redispatch }) => {
  const changed = new Map(); // runId → { projectId, files, keys }: the files its worktree changed, as last read, and its catalogs' keys (#618)
  const worktrees = new Map(); // runId → { projectId, worktree: { dir, base } } (once the run recorded it)
  const maps = new Map(); // "<projectId>|<itemId>" → { key, fileMap } (the base's commit and the issues' text)
  const answers = new Map(); // "<projectId>|<itemId>|<path>|<candidates>" → string[] | null | 'asking'
  const asked = new Map(); // #698 "<projectId>|<itemId>" → the files the Product Owner named | 'asking' | 'failed'
  const bases = new Map(); // projectId → the base commit last checked

  const changedOf = (runId) => (runId && changed.has(runId) ? { changedFiles: changed.get(runId).files, changedKeys: changed.get(runId).keys } : {});

  // kept once the run recorded its worktree: one that has none yet is looked up again at the next read (#1035)
  function worktreeOf(projectId, runId) {
    if (!worktrees.has(runId)) {
      let ready = null;
      try { ready = runEvents(runId).filter((e) => e.type === 'worktree.ready' && e.dir).at(-1) || null; } catch { /* no events */ }
      if (!ready) return null;
      worktrees.set(runId, { projectId, worktree: { dir: ready.dir, base: ready.commit || ready.base } });
    }
    return worktrees.get(runId).worktree;
  }

  // what one run changed, read now; a run with no worktree yet counts with the keys its issue declares
  function readRun(projectId, id) {
    const w = worktreeOf(projectId, id);
    if (!w?.base) return;
    const { changedFiles } = require('../engine/affected-tests');
    try {
      if (!fs.existsSync(w.dir)) throw new Error('the worktree is gone');
      const files = changedFiles(w.dir, w.base, { remote: false });
      changed.set(id, { projectId, files, keys: Object.fromEntries(files.filter(isCatalog).map((f) => [f, catalogKeys(w, f)])) });
    } catch {
      // #1035: the worktree is gone or git failed: the files as last read, the keys are stale
      changed.set(id, { projectId, files: changed.get(id)?.files || [], keys: null });
    }
  }

  // the project's running runs' changed files, read again; a run of this project no longer running is forgotten (the
  // other projects' runs stay: each project's dispatch reads its own)
  function readChanged(projectId, running) {
    for (const store of [changed, worktrees]) {
      for (const [id, v] of [...store]) if (v.projectId === projectId && !running.has(id)) store.delete(id);
    }
    for (const id of running) readRun(projectId, id);
  }

  // #1035: the items at work with what their runs changed until now (the dispatch read them before its first start)
  const readAgain = (projectId, others) => others.map((x) => {
    if (x.status !== 'running' || !x.runId) return x;
    readRun(projectId, x.runId);
    return { ...x, ...changedOf(x.runId) };
  });

  // the commit of the project's base, or null (no folder, no git, no base). Read synchronously (projectBaseBranchNow,
  // the domain's git): the dispatch checks and advances a roadmap with no turn of the event loop in between
  async function baseCommit(project) {
    if (!project?.folder || !fs.existsSync(project.folder)) return null;
    let base = null;
    try { base = projectBaseBranchNow(project, gitOut); } catch { return null; }
    for (const ref of baseRefCandidates(base, { remote: !!project.repo })) {
      const commit = await commitOf(project.folder, ref);
      if (commit) return commit;
    }
    return null;
  }

  // the answer the item's stored map already holds for this path and these candidates (an earlier check, before a
  // restart): no question asked again
  const storedAnswer = (item, entry, candidates) => item.fileMap?.changes?.find((c) => c?.kind === 'split' && c.from === entry
    && JSON.stringify(c.to) === JSON.stringify(candidates) && Array.isArray(c.chosen) && c.chosen.length)?.chosen || null;

  // the Product Owner's answer for a split path of an item, asked once in the background (none in a simulation), with
  // the text of all the item's issues; kept per item (two items listing the same folder may mean different halves)
  function askFor(projectId, project, item, mock) {
    const canAsk = !mock && !simulation.simulationOnly() && typeof ctx.productOwnerAgentOptions === 'function';
    return async ({ path: entry, candidates }) => {
      const key = `${projectId}|${item.id}|${entry}|${candidates.join(',')}`;
      if (answers.has(key)) return Array.isArray(answers.get(key)) ? answers.get(key) : null;
      const stored = storedAnswer(item, entry, candidates);
      if (stored) { answers.set(key, stored); return stored; }
      if (!canAsk) return null;
      answers.set(key, 'asking');
      const { askSplitFiles } = require('../domains/po/po-split-files');
      Promise.resolve()
        .then(() => askSplitFiles({ path: entry, candidates, issues: itemIssues(item), ...ctx.productOwnerAgentOptions(projectId, false) }))
        .then((paths) => answers.set(key, paths), (e) => { answers.set(key, null); console.error('roadmap files: the Product Owner could not place', entry, e.message); })
        .then(() => {
          for (const k of maps.keys()) if (k.startsWith(`${projectId}|`)) maps.delete(k);
          return redispatch();
        })
        .catch((e) => console.error('roadmap files:', e.message));
      return null;
    };
  }

  // #698: the Product Owner's guess for an item that names no file, written back into its first issue as
  // `## Expected files`; asked once per item in the background (none in a simulation nor for a simulated item); the
  // answer (its paths on the base or new, maybe none) is kept in memory and in the stored map's `question.answer`, so a
  // later check or a restart never asks again and the item never waits for an answer
  function withFilesAnswer(projectId, project, commit, item, mock, fileMap) {
    if (!fileMap.question) return fileMap;
    const key = `${projectId}|${item.id}`;
    const known = asked.get(key);
    const stored = Array.isArray(item.fileMap?.question?.answer) ? item.fileMap.question.answer : null;
    const answer = Array.isArray(known) ? known : stored;
    if (answer) return { ...fileMap, files: [...answer], question: { ...fileMap.question, answer } };
    if (known === 'asking' || known === 'failed' || mock || simulation.simulationOnly() || typeof ctx.productOwnerAgentOptions !== 'function') return fileMap;
    asked.set(key, 'asking');
    const issues = itemIssues(item);
    const { askItemFiles, saveExpectedFiles } = require('../domains/po/po-item-files');
    Promise.resolve()
      .then(() => askItemFiles({ issues, ...ctx.productOwnerAgentOptions(projectId, false) }))
      .then(async (guess) => {
        if (!guess) throw new Error('no valid answer');
        const tree = await treeOf(project.folder, commit);
        const files = guess.filter((f) => f.isNew || present(f.path, tree));
        // the paid guess is kept before the write: a write that fails (no network, no write access) only logs
        asked.set(key, files.map((f) => f.path));
        const issue = issues.find((i) => Number(i?.number) > 0);
        if (!files.length || !issue) return;
        try {
          const data = backlog.readBacklog(ctx.ws.backlog, projectId);
          const platform = data?.platform || backlog.platformOf(project);
          await saveExpectedFiles({ issue, files, platform, repo: data?.repo || project.repo, backlogDir: ctx.ws.backlog, projectId });
        } catch (e) { console.error('roadmap files: could not write the Expected files of', item.id, /** @type {Error} */ (e).message); }
      })
      // no answer (the budget, a failed turn, an invalid answer): marked in memory only, never stored, so a restart asks again
      .catch((e) => { if (asked.get(key) === 'asking') asked.set(key, 'failed'); console.error('roadmap files: the Product Owner could not name the files of', item.id, e.message); })
      .then(() => {
        for (const k of maps.keys()) if (k.startsWith(`${projectId}|`)) maps.delete(k);
        return redispatch();
      })
      .catch((e) => console.error('roadmap files:', e.message));
    return fileMap;
  }

  // an item's file map against `commit`, from its issues' text (kept per commit and text)
  async function mapOf(projectId, project, commit, item, mock) {
    const key = `${commit}|${itemIssues(item).map((i) => i?.body || '').join('\n')}`;
    const known = maps.get(`${projectId}|${item.id}`);
    if (known?.key === key) return known.fileMap;
    const checked = await checkItemFiles(item, { repo: project.folder, base: commit, ask: askFor(projectId, project, item, mock) });
    const fileMap = withFilesAnswer(projectId, project, commit, item, mock, checked);
    maps.set(`${projectId}|${item.id}`, { key, fileMap });
    return fileMap;
  }

  const withMaps = (r, fileMaps) => ({ ...r, stages: r.stages.map((s) => ({ ...s, items: s.items.map((x) => (fileMaps.has(x.id) ? { ...x, fileMap: fileMaps.get(x.id) } : x)) })) });
  const projectOf = (projectId) => { try { return readProject(projectId); } catch { return null; } };

  /** The dispatch's check of a project's roadmap: the planned items' file maps and the order built again. */
  async function checkRoadmap(projectId, runOf) {
    const read = roadmaps.readRoadmap(ctx.ws.backlog, projectId);
    if (!read.stages.length) return;
    const items = roadmaps.withStatus(read, runOf).stages.flatMap((s) => s.items);
    readChanged(projectId, new Set(items.filter((x) => x.status === 'running' && x.runId).map((x) => x.runId)));
    const project = projectOf(projectId);
    const commit = await baseCommit(project);
    if (!commit) return;
    bases.set(projectId, commit);
    const fileMaps = new Map();
    for (const x of items.filter((i) => i.status === 'planned')) {
      try { fileMaps.set(x.id, await mapOf(projectId, project, commit, x, !!x.mock || !!read.simulated)); } catch (e) { console.error('roadmap files:', projectId, x.id, /** @type {Error} */ (e).message); }
    }
    const order = rebuildOrder(roadmaps.withStatus(withMaps(read, fileMaps), runOf), read.fileOrder || null);
    // the same pairs as last time: the waits and clashes as they are now (a shared file renamed changes their reason
    // and files), what changed kept from the time it changed
    const next = (r) => ({ ...withMaps(r, fileMaps), fileOrder: r.fileOrder && sameOrder(r.fileOrder, order) ? { ...order, changes: r.fileOrder.changes || [] } : order });
    if (JSON.stringify(next(read)) !== JSON.stringify(read)) roadmaps.updateRoadmap(ctx.ws.backlog, projectId, next);
  }

  /** The last look before a start: why `item` (its issues just read) may not start beside `others` now, or ''. */
  async function startHold(projectId, item, others) {
    const project = projectOf(projectId);
    const commit = await baseCommit(project);
    // #1035: no check of the text just read: the stored map may be older than it, so either one holds
    const unchecked = () => {
      const near = readAgain(projectId, others);
      return filesHold(item, near) || filesHold({ ...item, fileMap: undefined }, near);
    };
    if (!commit) return unchecked();
    let fileMap;
    try { fileMap = await mapOf(projectId, project, commit, item, !!item.mock); } catch { return unchecked(); }
    if (JSON.stringify(fileMap) !== JSON.stringify(item.fileMap)) {
      roadmaps.updateRoadmap(ctx.ws.backlog, projectId, (r) => {
        const it = roadmaps.findItem(r, item.id);
        if (it) it.fileMap = fileMap;
        return r;
      });
    }
    return filesHold({ ...item, fileMap }, readAgain(projectId, others));
  }

  /** Whether the project's base moved since the last check (a push from outside the app). */
  async function baseMoved(projectId) {
    if (!bases.has(projectId)) return false;
    const commit = await baseCommit(projectOf(projectId));
    return !!commit && commit !== bases.get(projectId);
  }

  return {
    baseCommit,
    baseMoved,
    changedOf,
    checkRoadmap,
    startHold,
  };
};
