// @ts-check
// #721: what an engine restart does to an import's paid analysis (areas/project-onboarding.js). Once the analysis is
// asked for, the project's record says so (`importAnalysis: { status: analyzing | analyzed }`, keep). A paid part a
// restart cut goes on (resume, through goOn when the project's state is read back): analyzing again at once, the free
// part first (a profile the Oracle already answered comes back from its saved run, never paid twice; a saved project
// map is done), then the paid part; the engine log says so, then that it ended or failed (ended: a job that failed says
// why, with its Retry). wakeCut, at the workspace's opening, reads back each project whose analysis was cut, so it goes
// on by itself and the tray hears it. afterPaid(map): the deep analysis's map (#600) waits for the paid part and fails
// when the project map failed, so its notice never says it finished reading over a lost analysis.
// createRestart({ projectsDir, projects, states, work, workOf, change, startFree, startPaid, startReadings, skipPaid,
// paid, log }) → { afterPaid, ended, goOn, keep, wakeCut }.

/**
 * @param {{ projectsDir: string, projects: any, states: Map<string, any>, work: Map<string, any>, workOf: (id: string) => any,
 *   change: (id: string, patch: any, jobs?: any) => void, startFree: (id: string) => void, startPaid: (id: string) => void,
 *   startReadings: (id: string, options?: { quiet?: boolean }) => void, skipPaid: (project: any) => boolean, paid: string[],
 *   log: (line: string) => void }} deps
 */
function createRestart({ projectsDir, projects, states, work, workOf, change, startFree, startPaid, startReadings, skipPaid, paid, log }) {
  /** The paid part asked for (analyzing) or ended (analyzed), on the project's record (none once it is removed). */
  function keep(/** @type {string} */ id, /** @type {'analyzing' | 'analyzed'} */ status) {
    try { projects.updateProject(projectsDir, id, { importAnalysis: { status } }); } catch { /* removed meanwhile */ }
  }

  // the paid part a restart cut: analyzing again at once, the free part, then the paid part
  function resume(/** @type {string} */ id) {
    const w = workOf(id);
    log(`onboarding ${id}: the analysis cut by a restart goes on`);
    const s0 = states.get(id);
    const todo = Object.fromEntries(paid.filter((job) => s0?.jobs?.[job]?.status !== 'done').map((job) => [job, { status: 'waiting' }]));
    change(id, { status: 'analyzing' }, todo);
    startFree(id);
    w.resumed = true;
    w.resuming = Promise.resolve(w.free).then(() => { if (states.get(id)) startPaid(id); }).finally(() => { w.resuming = null; });
  }

  /** A ready project's state read back: its cut paid part goes on, else what it reads by code (the free part before Activate). */
  function goOn(/** @type {any} */ p) {
    const cut = p.importAnalysis?.status === 'analyzing';
    if (cut && !skipPaid(p)) { resume(p.id); return; }
    if (cut) keep(p.id, 'analyzed');
    if (p.onboarding?.finished) startReadings(p.id, { quiet: true });
    else startFree(p.id);
  }

  /** The paid part ended (done or failed): the record says so; a resumed one says how in the engine log. */
  function ended(/** @type {string} */ id, /** @type {any} */ w) {
    keep(id, 'analyzed');
    if (!w.resumed) return;
    w.resumed = false;
    const failed = ['profile', ...paid].filter((job) => states.get(id)?.jobs?.[job]?.status === 'failed');
    log(`onboarding ${id}: the analysis cut by the restart ${failed.length ? `failed (${failed.join(', ')}): Retry runs it again` : 'ended'}`);
  }

  /** At the workspace's opening: each project whose paid part was cut is read back (`statusOf`), which resumes it. */
  function wakeCut(/** @type {any[]} */ list, /** @type {(id: string) => any} */ statusOf) {
    for (const p of list) {
      if (p?.importAnalysis?.status !== 'analyzing' || !p.onboarding || states.has(p.id)) continue;
      try { statusOf(p.id); } catch (e) { log(`onboarding ${p.id}: the analysis cut by a restart could not resume: ${e instanceof Error ? e.message : String(e)}`); }
    }
  }

  /** The deep analysis's map, once the paid part ended; refused when the project map failed. */
  function afterPaid(/** @type {(input: any) => Promise<any>} */ map) {
    return async (/** @type {{ projectId: string }} */ input) => {
      const w = work.get(input.projectId);
      await w?.resuming;
      await w?.paid;
      const job = states.get(input.projectId)?.jobs?.projectMap;
      if (job?.status === 'failed') throw Object.assign(new Error(job.reason || job.error || 'The project map failed.'), { code: 'project-map-failed' });
      return map(input);
    };
  }

  return { afterPaid, ended, goOn, keep, wakeCut };
}

module.exports = { createRestart };
