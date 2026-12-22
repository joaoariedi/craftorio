// @ts-check
// #600 (craftorio-docs intents/2026-12-10-project-import/ R21.1): the deep analysis of an onboarding
// (areas/project-onboarding.js), started by "Activate" (finish). In the background, one after the other: security (the
// free tools, no model), quality and the map (domains/workspace/notifications.js DEEP_ANALYSES order), each an
// async ({ projectId, folder, project }) => { attention } over the project's own clone. The state's
// `deep: { status: waiting | running | ready | failed, head?, analyses: { <id>: { status: waiting | running | ready | failed,
// attention? (ready), error?, code? (failed: the error's message and code, e.g. not_installed, too_large) } } }`, each
// change kept quietly (no onboarding:changed: #198, an activated project is not "just imported" in the wizard's tray)
// and saved on the project's record (`deepAnalysis`, projects.js): a restart keeps what is ready or failed and runs
// again, by itself, the analysis that was cut. A failed analysis never stops the next one. At the end, the clone's
// HEAD (`head`) and ONE notice (notifications.js deepAnalysisNotice, kept until seen) through `notify(notice, { projectId })`.
// Never twice at the same time: deepAnalysis() while one runs starts nothing; once ended it runs all of them again
// (a new notice). `live` holds the ones running: the service passes the same Map to each onboarding it makes, so a
// workspace opened again while one runs follows it instead of starting a second. A project removed halfway: the
// analysis at work ends, nothing else starts and no notice comes. Another workspace opened halfway (`isOpen()` false):
// it stops there with no failure and no notice, and goes on when its own workspace is opened again (wake).
// changed(id, { commits }) runs it again when the project changed a lot (CHANGED_A_LOT commits since).
// wake(list, statusOf) at the workspace's opening: an activated project's cut analysis goes on (statusOf restores it),
// an ended one whose clone has CHANGED_A_LOT commits since its `head` (seed-runs.js commitsSince) runs again; the
// other projects are not restored (a restore checks the push over the network).
// createDeep({ projectsDir, projects, analyses, states, change, projectOf, notify, live?, isOpen?, head? }) → { changed, deepAnalysis, deepOf, resumeDeep, startDeep, wake }.
// lowPriority(analyses, { slotsDir, pollMs, isOpen }): each analysis waits for the machine's analysis slot (machine-slot.js),
// so the real ones run beside the runs' heavy work instead of competing with it; none starts once its workspace closed.
// realAnalyses({ ctx, arch, archRoot, savedMap }): the service's defaults: security (channels/security.js
// ctx.securityRunAll, the open findings), quality (architecture-facts readFacts, the model's danger_zone; no complexity
// tool fails with code not_installed) and the map (the report a model drew since the import, savedMap, never paid
// again here: its findings; none yet: the map's facts drawn by code, project-map.js mapFacts, nothing to look at).

const path = require('path');
const project = require('../domains/project');
const workspace = require('../domains/workspace');
const slots = require('../engine/machine-slot');
const seedRuns = require('./seed-runs');

const ANALYSES = workspace.DEEP_ANALYSES;
/** The commits since the last deep analysis that make a project "changed a lot": it is analysed again. */
const CHANGED_A_LOT = 50;

const ENDED = ['ready', 'failed'];
/** The code of an analysis that did not start because its workspace is no longer the open one: it waits again. */
const WORKSPACE_CLOSED = 'workspace_closed';

/** Every analysis waiting. */
const allWaiting = () => ({ status: 'waiting', analyses: Object.fromEntries(ANALYSES.map((a) => [a, { status: 'waiting' }])) });

/**
 * The analyses, each taking the machine's analysis slot while it runs (the real defaults; the tests inject theirs).
 * @param {Record<string, Function>} analyses
 * @param {{ slotsDir?: string, pollMs?: number, isOpen?: () => boolean }} [options]
 */
function lowPriority(analyses, { slotsDir, pollMs, isOpen = () => true } = {}) {
  return Object.fromEntries(Object.entries(analyses).map(([id, fn]) => [id, async (/** @type {any} */ input) => {
    const slot = await slots.acquireSlot(slots.ANALYSIS_SLOT, { dir: slotsDir, pollMs, holder: `deep analysis ${input?.projectId} (${id})`, inherit: '' });
    try {
      if (!isOpen()) throw failure('Another workspace was opened.', WORKSPACE_CLOSED); // while it waited
      return await fn(input);
    } finally { slot.release(); }
  }]));
}

/** The clone's HEAD, null without a commit. */
const headOf = (/** @type {string} */ folder) => project.gitHistory.git(folder, ['rev-parse', '--verify', '--quiet', 'HEAD']);

/** An analysis's failure with its code (the state's `code`). */
const failure = (/** @type {string} */ message, /** @type {string} */ code) => Object.assign(new Error(message), { code });

/**
 * The real analyses of the service (no model: the map is the one Analyse already drew, else its facts by code).
 * @param {{ ctx: any, arch: { readSettings: Function }, archRoot: string, savedMap: (p: any) => any }} options
 */
function realAnalyses({ ctx, arch, archRoot, savedMap }) {
  return {
    // the free security tools, no model: the open findings deserve attention
    security: async (/** @type {{ projectId: string }} */ { projectId }) => {
      if (!ctx.securityRunAll) throw failure('The security tools are not available.', 'not_installed');
      const out = await ctx.securityRunAll?.(projectId);
      const ran = out?.ran || [];
      // no tool answered: nothing was looked at, so it says why instead of "0"
      if (ran.length && !ran.some((/** @type {any} */ r) => r.status === 'ok')) {
        const broke = ran.filter((/** @type {any} */ r) => r.status !== 'not_installed');
        if (broke.length) throw failure(`No security tool ran to its end: ${broke.map((/** @type {any} */ r) => `${r.id}: ${r.error || r.status}`).join('; ')}.`, 'failed');
        throw failure(`No security tool is installed: ${ran.map((/** @type {any} */ r) => r.id).join(', ')}.`, 'not_installed');
      }
      return { attention: out?.counts?.open || 0 };
    },
    // the quality facts (lizard when installed): the files in the Danger Zone deserve attention
    quality: async (/** @type {{ projectId: string, folder: string }} */ { projectId, folder }) => {
      const read = await project.architectureFacts.readFacts(folder, { exclude: arch.readSettings(archRoot, projectId).exclude });
      if (!read?.model) {
        if (read?.state === 'no-commits') return { attention: 0 };
        throw failure(`The quality facts could not be read: ${read?.state || 'no answer'}.`, read?.state || 'failed');
      }
      // no complexity tool for the code there (lizard missing): nothing was measured, so it says why instead of "0"
      const complexity = read.model.complexity || {};
      if (complexity.status !== 'measured' && (complexity.unmeasured || []).length) {
        throw failure(`The quality was not measured: ${complexity.reason || 'no complexity tool found on this machine'}.`, complexity.status === 'failed' ? 'failed' : 'not_installed');
      }
      return { attention: (read.model.danger_zone || []).length };
    },
    // the map the analysis drew since the import (never paid again here): its report's findings deserve attention;
    // none yet: the map's facts by code (no model), nothing to look at (a new project without a commit: no map yet)
    map: async (/** @type {{ projectId: string, folder: string, project: any }} */ { projectId, folder, project: p }) => {
      const last = savedMap(p);
      if (last) return { attention: (last.report?.findings || []).length };
      if (await headOf(folder)) await project.mapFacts({ folder, archRoot, projectId });
      return { attention: 0 };
    },
  };
}

/**
 * @param {{ projectsDir: string, projects: { readProject: Function, updateProject: Function }, analyses: Record<string, Function>,
 *   states: Map<string, any>, change: (id: string, patch: any, jobPatch?: any, options?: { quiet?: boolean }) => void,
 *   projectOf: (id: string) => any, notify: (notice: any, extra: { projectId: string }) => void,
 *   live?: Map<string, Set<Function>>, isOpen?: () => boolean, head?: (folder: string) => Promise<string | null> }} options
 */
function createDeep({ projectsDir, projects, analyses, states, change, projectOf, notify, live = new Map(), isOpen = () => true, head = headOf }) {
  // the deep analyses running (never two of a project at the same time): the project's record → the `change` of each
  // onboarding that follows it (the one that started it, and those of the workspace opened again meanwhile)
  const keyOf = (/** @type {string} */ id) => path.resolve(projectsDir, id);
  const isRunning = (/** @type {string} */ id) => live.has(keyOf(id));
  const removed = (/** @type {string} */ id) => !states.get(id) || !projectOf(id);

  // the deep analysis of an onboarding that starts or is restored: what the record saved ready or failed stays,
  // one cut by a restart (running) is waiting again; one still running in this process is as the record says
  function deepOf(/** @type {any} */ p) {
    const saved = p?.deepAnalysis;
    if (!saved) return allWaiting();
    if (isRunning(p.id)) return saved;
    const out = Object.fromEntries(ANALYSES.map((a) => {
      const x = saved.analyses?.[a];
      return [a, ENDED.includes(x?.status) ? { ...x } : { status: 'waiting' }];
    }));
    return { status: ENDED.includes(saved.status) ? saved.status : 'waiting', ...(saved.head ? { head: saved.head } : {}), analyses: out };
  }

  // the deep analysis's state, kept quietly (#198: no onboarding:changed for an activated project) and saved on the
  // project's record
  function setDeep(/** @type {string} */ id, /** @type {any} */ deep) {
    for (const follow of live.get(keyOf(id)) || [change]) follow(id, { deep }, {}, { quiet: true });
    try { projects.updateProject(projectsDir, id, { deepAnalysis: deep }); } catch { /* the project was removed */ }
  }

  const deepNow = (/** @type {string} */ id) => states.get(id)?.deep || allWaiting();

  function setAnalysis(/** @type {string} */ id, /** @type {string} */ a, /** @type {any} */ value) {
    const d = deepNow(id);
    setDeep(id, { ...d, analyses: { ...d.analyses, [a]: value } });
  }

  // one analysis: running, then ready with what deserves attention, or failed with why (waiting again when its
  // workspace closed meanwhile: that is no failure of the analysis); never rejects
  async function runOne(/** @type {string} */ id, /** @type {string} */ a, /** @type {any} */ p) {
    setAnalysis(id, a, { status: 'running' });
    try {
      const out = await analyses[a]({ projectId: id, folder: p.folder, project: p });
      const attention = Number(out?.attention);
      setAnalysis(id, a, { status: 'ready', attention: Number.isFinite(attention) && attention > 0 ? attention : 0 });
    } catch (e) {
      const code = e && typeof e === 'object' && 'code' in e && e.code ? String(e.code) : null;
      if (code === WORKSPACE_CLOSED || !isOpen()) { setAnalysis(id, a, { status: 'waiting' }); return; }
      setAnalysis(id, a, { status: 'failed', error: e instanceof Error ? e.message : String(e), ...(code ? { code } : {}) });
    }
  }

  // the analyses still waiting, one after the other, then the clone's HEAD and the one notice; stops where it is
  // when its workspace closes (the record stays not ended, so the next opening resumes it); never rejects
  async function runDeep(/** @type {string} */ id) {
    const p = projectOf(id);
    if (!p || removed(id)) return;
    setDeep(id, { ...deepNow(id), status: 'running' });
    for (const a of ANALYSES) {
      // ready or failed before a restart: kept; waiting again after its turn: its workspace closed, maybe opened since
      while (deepNow(id).analyses?.[a]?.status === 'waiting') {
        if (!isOpen()) return;
        await runOne(id, a, p);
        if (removed(id)) return;
      }
    }
    const at = await head(p.folder).catch(() => null);
    if (removed(id) || !isOpen()) return;
    const d = deepNow(id);
    const failed = ANALYSES.some((a) => d.analyses[a]?.status === 'failed');
    setDeep(id, { ...d, status: failed ? 'failed' : 'ready', endedAt: new Date().toISOString(), ...(at ? { head: at } : {}) });
    try { notify(workspace.deepAnalysisNotice({ project: { id, name: p.name }, analyses: d.analyses }), { projectId: id }); } catch { /* the notice is not the analysis */ }
  }

  // starts it, or follows the one that runs already
  function launch(/** @type {string} */ id) {
    const followers = live.get(keyOf(id));
    if (followers) { followers.add(change); return; }
    live.set(keyOf(id), new Set([change]));
    runDeep(id).catch(() => {}).finally(() => live.delete(keyOf(id)));
  }

  /** "Activate" or asked again: every analysis from the start (nothing when one runs already). */
  function startDeep(/** @type {string} */ id) {
    if (isRunning(id) || !states.get(id)) return;
    setDeep(id, allWaiting());
    launch(id);
  }

  /** After a restart: an activated project's deep analysis that had not ended goes on (the ready ones are kept);
   * one still running in this process is followed. */
  function resumeDeep(/** @type {any} */ p) {
    const saved = p?.deepAnalysis;
    if (!saved || ENDED.includes(saved.status) || !p.onboarding?.finished) return;
    launch(p.id);
  }

  /** The deep analysis again, when it is not running. */
  const deepAnalysis = (/** @type {string} */ id) => startDeep(id);

  /** The project changed: `commits` since the last deep analysis; at least CHANGED_A_LOT runs it again. */
  function changed(/** @type {string} */ id, /** @type {{ commits?: number | null }} */ { commits = 0 } = {}) {
    if (Number(commits) >= CHANGED_A_LOT) startDeep(id);
  }

  /**
   * At the workspace's opening, over its projects: an activated one's analysis cut by the app's closing goes on
   * (statusOf restores its state, which resumes it); an ended one whose clone moved CHANGED_A_LOT commits past its
   * `head` runs again. Never rejects.
   * @param {any[]} list @param {(id: string) => any} statusOf
   */
  async function wake(list, statusOf) {
    for (const p of list) {
      const saved = p?.deepAnalysis;
      if (!saved || !p.onboarding?.finished) continue;
      try {
        if (!ENDED.includes(saved.status)) { statusOf(p.id); continue; }
        const commits = await seedRuns.commitsSince(p, saved.head);
        if (Number(commits) < CHANGED_A_LOT) continue;
        statusOf(p.id);
        changed(p.id, { commits });
      } catch { /* one project never stops the others */ }
    }
  }

  return { changed, deepAnalysis, deepOf, resumeDeep, startDeep, wake };
}

module.exports = {
  CHANGED_A_LOT,
  createDeep,
  lowPriority,
  realAnalyses,
};
