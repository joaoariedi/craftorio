// Service area: Self-healing applies merged fixes to the app (#279, packages/engine/domains/workspace/app-update.js). The source
// (the workspace project that is this app's repository) for Settings and the roadmap cards; the
// trigger the roadmap calls when a marked item merged or a stage ended (appUpdateEvent); the cycle
// with the roadmaps paused, the runs in progress waited for, the install (`npm install --ignore-scripts`
// and the allowScripts packages rebuilt) only on a lockfile change and the restart through the host (apps/desktop/host/main.js, as app:relaunch does);
// and, at the start of the new process, the intent read before the roadmap dispatch
// (appUpdateAfterRestart). Never in simulation-only mode, never without a host that can restart.
// #171: the stable branch's release check (domains/workspace/release-check.js): at start
// (watchReleases, from setWorkspace) and once a day, recorded as settings.releaseCheck.lastCheck for
// Settings › About (releaseState); the window's banner reads it (releaseCheck); Update now
// (releaseUpdate) fast-forwards to origin/stable and restarts. In simulation-only mode only the E2E
// hook CRAFTORIO_E2E_RELEASE_CHECK answers at start, and Update now is refused.

const path = require('path');
const appUpdate = require('../../domains/workspace/app-update');
const releaseCheckModel = require('../../domains/workspace/release-check');
const { resolveCommand } = require('../../engine/providers');
const notifier = require('../../domains/workspace/notifications');
const projects = require('../../domains/project/projects');
const roadmaps = require('../../domains/roadmap/roadmap');
const { runShim } = require('../../domains/machine/shell');
const simulation = require('../../engine/simulation');
const workspace = require('../../domains/workspace/workspace');

// the app folder of a source checkout: packages/engine/service/areas → its root
const { appRoot } = require('../../domains/workspace/app-root');
const { timedAs } = require('../../engine/blocking');

const APP_DIR = appRoot();
const SOURCE_TTL_MS = 15000;
const RELEASE_FRESH_MS = 10 * 60 * 1000;
const RELEASE_TICK_MS = 60 * 60 * 1000;

// one npm command in the app folder
function runNpm(args, { cwd }) {
  return new Promise((resolve, reject) => {
    const npm = resolveCommand('npm');
    if (!npm) { reject(new Error('npm not found in PATH')); return; }
    let child;
    try {
      child = runShim(npm.file, args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) { reject(e); return; }
    let err = '';
    child.stderr.on('data', (d) => { err = `${err}${d}`.slice(-2000); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`npm ${args[0]} exited with ${code}: ${err.trim().split('\n').pop() || ''}`))));
  });
}

// the app folder's dependencies from its committed lockfile, only allowScripts' lifecycle scripts run
// (domains/workspace/app-update.js installDependencies; not `npm ci`: the running Electron's files stay in place)
const npmInstall = ({ cwd }) => appUpdate.installDependencies({ cwd, npm: runNpm });

module.exports = (ctx) => {
  const { host } = ctx;
  let cycle = null; // the cycle in progress
  let releaseUpdating = null; // the stable release's Update now in progress (#171)
  let cached = null; // { root, at, source }
  const appDir = () => host.appDir || APP_DIR;
  const notice = (n) => ctx.notify(notifier.oracleNotice({ ...n, ok: n.ok !== false }));

  // { ok, project, short, behind } or { ok: false, reason }; `fresh` reads git again (the Settings screen)
  function appUpdateSource({ fresh = false } = {}) {
    if (!ctx.ws) return { ok: false, reason: 'no workspace is open' };
    if (!fresh && cached?.root === ctx.ws.root && Date.now() - cached.at < SOURCE_TTL_MS) return cached.source;
    const list = projects.listProjects(ctx.ws.projects).map((p) => ({ id: p.id, name: p.name, dir: p.folder }));
    const source = appUpdate.findSource({ appDir: appDir(), isPackaged: !!host.isPackaged, projects: list });
    cached = { root: ctx.ws.root, at: Date.now(), source };
    return source;
  }

  // what the Settings row and the roadmap cards show (no folder paths)
  function appUpdateState({ fresh = true } = {}) {
    const s = appUpdateSource({ fresh });
    return s.ok
      ? { applies: true, project: s.project, short: s.short, behind: s.behind, updating: !!(cycle || releaseUpdating) }
      : { applies: false, reason: s.reason, updating: !!(cycle || releaseUpdating) };
  }

  // nothing new starts: the running roadmaps pause with the reason (the only planned work, #446)
  function pauseRoadmaps(reason) {
    const { backlog: dir } = ctx.ws;
    const ids = [];
    for (const id of roadmaps.roadmapProjects(dir)) {
      roadmaps.updateRoadmap(dir, id, (r) => {
        if (r.state !== 'running') return null;
        ids.push(id);
        return { ...r, state: 'paused', pausedBy: null, error: reason };
      });
    }
    return ids;
  }

  // a refusal: what the cycle paused (and nobody changed since) goes on
  async function resumeAll(ids) {
    const { backlog: dir } = ctx.ws;
    for (const id of ids || []) {
      try { roadmaps.updateRoadmap(dir, id, (r) => (r.state === 'paused' && r.error === appUpdate.PAUSE_REASON ? { ...r, state: 'running', pausedBy: null, error: null } : null)); } catch (e) { console.error('app update resume:', id, e.message); }
    }
    await ctx.dispatchRoadmaps?.();
  }

  function startCycle({ sourceDir = null, apply } = {}) {
    if (cycle || releaseUpdating) throw new Error('The app is already updating.');
    if (!host.relaunch) throw new Error('This app cannot restart itself: update it by hand.');
    simulation.refuseReal('an app update');
    let paused = [];
    // the owner resumed every roadmap the cycle paused: the wait stops, nothing is updated
    const cancelled = () => paused.length > 0 && paused.every((id) => roadmaps.readRoadmap(ctx.ws.backlog, id).error !== appUpdate.PAUSE_REASON);
    cycle = appUpdate.runUpdateCycle({
      workspaceDir: ctx.ws.root,
      appDir: appDir(),
      sourceDir,
      apply,
      pause: (reason) => { paused = pauseRoadmaps(reason); return paused; },
      resume: resumeAll,
      activeRuns: () => [...ctx.active.entries()].map(([runId, live]) => ({ runId, gate: (live.approvals?.size || 0) > 0 })),
      install: npmInstall,
      notify: notice,
      relaunch: () => {
        ctx.prepareRestart({});
        host.relaunch();
      },
      cancelled,
    }).catch(async (e) => {
      console.error('app update:', e);
      notice({ title: 'The app was not updated', body: e.message, ok: false });
      await resumeAll(paused).catch(() => {});
      return { ok: false, reason: e.message };
    }).finally(() => { cycle = null; cached = null; });
    return cycle;
  }

  // Called by the roadmap (areas/roadmap.js advanceRoadmap) with { type: 'stage-done' }: true when
  // the cycle started (the caller starts nothing more).
  function appUpdateEvent(event) {
    if (cycle || releaseUpdating || !ctx.ws || !host.relaunch || simulation.simulationOnly()) return false;
    const o = workspace.readSettings(ctx.ws).oracle || {};
    const due = (behind) => appUpdate.updateDue({ selfHealing: o.selfHealing === true, on: o.appUpdate === true, event, behind });
    if (!due(1)) return false;
    let source;
    try { source = appUpdateSource({ fresh: true }); } catch (e) { console.error('app update source:', e.message); return false; }
    if (!source.ok || !due(source.behind)) return false;
    startCycle({ sourceDir: source.dir });
    return true;
  }

  // The Undo of an app.update ("Go back to <from>"): the same cycle, the app folder moved back.
  function appUpdateBack({ to }) {
    if (!/^[0-9a-f]{7,40}$/i.test(String(to || ''))) throw new Error('Go back to which commit? Give its hash.');
    if (host.isPackaged) throw new Error('The packaged app updates with a new install.');
    startCycle({ apply: (o) => appUpdate.goBack({ ...o, to: String(to) }) });
    return { started: true };
  }

  // At the start of a process (areas/workspace.js setWorkspace, before the roadmap dispatch): the
  // roadmaps an update paused run again; a late intent stays for the banner (appUpdateFailed).
  function appUpdateAfterRestart() {
    let res = null;
    try { res = appUpdate.afterRestart(ctx.ws.root, { backlogDir: ctx.ws.backlog }); } catch (e) { console.error('app update intent:', e.message); return null; }
    if (res?.status !== 'updated') return res;
    const n = res.subjects.length;
    const first = res.resumed[0];
    const stage = first ? roadmaps.currentStage(roadmaps.readRoadmap(ctx.ws.backlog, first)) + 1 : 0;
    const resumed = !res.resumed.length ? 'no roadmap was waiting for it'
      : `the roadmap resumed${stage > 0 ? ` at stage ${stage}` : ''}${res.resumed.length > 1 ? ` (${res.resumed.length} roadmaps)` : ''}`;
    notice({ title: `Updated the app: ${String(res.from).slice(0, 7)} → ${String(res.to).slice(0, 7)}`, body: `Updated (${n} commit${n === 1 ? '' : 's'}); ${resumed}.` });
    return res;
  }

  // ---- the stable branch's release check (#171, domains/workspace/release-check.js) ----------------

  let releaseTimer = null;
  let releasing = null; // the check in progress
  let latestRelease = null; // { at, result }: the window's banner reads it without checking again

  const releaseSettings = () => (ctx.ws ? workspace.readSettings(ctx.ws).releaseCheck || {} : {});

  // Checks now (one check at a time) and records it as the last check; `fresh: false` (the window
  // as it loads) takes a check of the last RELEASE_FRESH_MS made with the same switch. Every check
  // that did not fail is pushed as 'release:changed' (the banner redraws: the daily check finds a
  // release while the app stays open, the switch turned on or off).
  function releaseCheck({ fresh = true } = {}) {
    if (releasing) return releasing;
    const rc = releaseSettings();
    if (!fresh && latestRelease && latestRelease.enabled === rc.enabled && Date.now() - latestRelease.at < RELEASE_FRESH_MS) return Promise.resolve(latestRelease.result);
    releasing = releaseCheckModel.checkRelease({
      appDir: appDir(),
      packaged: !!host.isPackaged,
      enabled: rc.enabled,
      currentVersion: host.appVersion,
      simulated: simulation.e2eReleaseCheck(),
    }).then((result) => {
      const at = Date.now();
      latestRelease = { at, result, enabled: rc.enabled };
      // an off check is not a check: the last one stays
      if (ctx.ws && result.status !== 'off') {
        const lastCheck = { at, status: result.status, version: result.version || null };
        workspace.writeSettings(ctx.ws, { releaseCheck: { ...releaseSettings(), lastCheck } });
      }
      if (result.status !== 'error') {
        try { ctx.events.emit('release:changed', result); } catch (e) { console.error('release:changed:', e.message); }
      }
      return result;
    }).finally(() => { releasing = null; });
    return releasing;
  }

  // What Settings › About shows, without checking again: the switch in force and the last check
  async function releaseState() {
    const rc = releaseSettings();
    const hook = simulation.e2eReleaseCheck();
    const enabled = rc.enabled ?? (host.isPackaged || releaseCheckModel.defaultEnabled(hook ? (hook.branch || 'stable') : await releaseCheckModel.branchOf(appDir())));
    return { enabled, lastCheck: rc.lastCheck || null, packaged: !!host.isPackaged };
  }

  // Update now: the runs in progress are interrupted only when the owner confirmed it (prepareRestart),
  // then the fast-forward, the install and the restart. One update at a time (nor a #279 cycle);
  // a run that started during the install, which the owner never confirmed, holds the restart back.
  async function releaseUpdate({ interruptRuns = false } = {}) {
    simulation.refuseReal('an app update');
    if (!host.relaunch) throw new Error('This app cannot restart itself: update it by hand.');
    if (host.isPackaged) throw new Error('The packaged app updates with a new install.');
    if (cycle || releaseUpdating) throw new Error('The app is already updating.');
    // throws while runs are in progress and not confirmed
    const confirmed = new Set(ctx.prepareRestart({ interruptRuns }).interrupted.map((r) => r.runId));
    const relaunch = () => {
      const started = ctx.prepareRestart({ interruptRuns: true }).interrupted.filter((r) => !confirmed.has(r.runId));
      if (started.length) throw new Error(`${started.map((r) => r.runId).join(', ')} started during the update`);
      host.relaunch();
    };
    releaseUpdating = releaseCheckModel.updateFromStable({ appDir: appDir(), install: npmInstall, relaunch })
      .finally(() => { releaseUpdating = null; });
    return releaseUpdating;
  }

  // At start (areas/workspace.js setWorkspace) and once a day; never in an automated check, unless
  // the E2E hook answers in place of git
  function watchReleases() {
    stopReleaseWatch();
    if (simulation.simulationOnly() && !simulation.e2eReleaseCheck()) return;
    const check = () => releaseCheck().catch((e) => console.error('release check:', e.message));
    const tick = () => {
      if (ctx.ws && releaseCheckModel.checkDue({ lastCheckAt: releaseSettings().lastCheck?.at })) check();
    };
    check();
    releaseTimer = setInterval(timedAs('release check', tick), RELEASE_TICK_MS);
    releaseTimer.unref?.();
  }

  function stopReleaseWatch() {
    if (releaseTimer) clearInterval(releaseTimer);
    releaseTimer = null;
  }

  return {
    appUpdateAfterRestart,
    appUpdateBack,
    appUpdateEvent,
    appUpdateFailed: () => (ctx.ws ? appUpdate.failedUpdate(ctx.ws.root) : null),
    appUpdateState,
    dismissAppUpdate: () => { if (ctx.ws) appUpdate.dismissFailedUpdate(ctx.ws.root); return true; },
    releaseCheck,
    releaseState,
    releaseUpdate,
    stopReleaseWatch,
    watchReleases,
  };
};
