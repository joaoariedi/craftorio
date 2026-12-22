// @ts-check
// The run's checkout (#250, from packages/engine/engine/workflow.js): the per-run git worktree and its branch
// (`setupWorktree` / `finishWorktree`: removed or retired, the worktree summary, HEAD and branch;
// #79 `checkPush`: a Remote / Fork + PR run's push access, before its first turn),
// its dependencies from the shared cache (`prepareDeps`, `depsGuide`; #200 `prepareBuildCache`: a Cargo
// project's shared CARGO_TARGET_DIR and sccache, `this.buildEnv` for the agents and the suite), the base worktree a suite
// compares against (`setupBaseWorktree`, `suiteBase`, `baseRefs`; #736 `suiteLastGreenBase`, the
// base's last green commit), the base brought into the branch
// before a suite round (`bringBaseIn`, #403), the scratch workspace (#120)
// and the processes agents leave running in it (`stopWorktreeProcesses`).
// #81: `decideTestCommand` sets `no_test_command` in the templates' context once the checkout is known
// (no test command given or found, before the first turn; checked again after each agent step, so a
// change that adds a test runner gets its tests run): feature.yaml / fix.yaml tell the test writer
// and the developer, and skip the test steps (the change reported as not tested: no test command).
// #116 `checkDeveloperCommit`: a writing `develop` step (#130: or refactor.yaml's `refactor`, templates.js
// DEVELOPER_STEPS) that leaves the worktree detached or with uncommitted changes fails at once; otherwise its
// output carries the worktree's real branch. #396 `branchDeveloperCommits`: a detached worktree whose HEAD holds
// the developer's commits is put on the run's branch first, so that step passes on its first visit.
// #188 `ensureRunBranch`: before a step or a delegation whose text reads `run_branch` (the PR steps), the worktree is
// put on a named branch (run/<run id> when detached) and ctx.run_branch names it. #706: a workflow with no step that
// makes the run's branch (`makesBranch`) gets it from `setupWorktree`.
// The git operations themselves are packages/engine/engine/worktree.js.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { headOf } = require('../git-head');
const I18n = require('@craftorio/shared/i18n');
const { checksOff } = require('@craftorio/shared/run-inputs');
const {
  currentBranch,
  git,
  prepareBaseWorktree,
  prepareWorktree,
  removeRunTmp,
  removeScratch,
  removeWorktree,
  restoreWork,
  retireWorktree,
  runBranch,
  syncWithBase,
  tryGit,
} = require('../worktree');
const capabilities = require('../capabilities');

function keepResumedBase(info, previous) {
  if ((info.reused || (previous?.branch && info.ref === previous.branch)) && previous?.baseCommit) {
    info.baseRef = previous.baseRef;
    info.baseCommit = previous.baseCommit;
  }
}
const checkStep = require('../check-step');
const { foundChecks } = require('../check-tools');
const depsCache = require('../deps-cache');
const buildCache = require('../build-cache');
const { pathCrates } = require('../cargo-affected');
const testPaths = require('../test-paths');
const { scratchWorkspace } = require('../../domains/local/local-preview');
const { isAgentStep } = require('./load');
const { dependencyGuard } = require('./step-registry');
const {
  DEVELOPER_STEPS,
  developerOutput,
  readsRunBranch,
  render,
} = require('./templates');
const {
  checkPushAccess,
  isGitUrl,
  safeUrl,
} = require('../push-access');
const {
  listProcesses,
  selectProcesses,
} = require('../processes');
const {
  readOwner,
  runOwnedElsewhere,
} = require('../../domains/run/run-owner');

// #7: the pids on this machine that own another live run of `runsDir` (not `ownRunDir`, not this
// process): their processes, and their trees, are never stopped in a worktree
function otherRunOwners(runsDir, ownRunDir) {
  let ids;
  try { ids = fs.readdirSync(runsDir); } catch { return []; }
  const pids = [];
  for (const id of ids) {
    const runDir = path.join(runsDir, id);
    if (runDir === ownRunDir || !runOwnedElsewhere(runDir)) continue;
    const owner = readOwner(runDir);
    if (owner && owner.host === os.hostname()) pids.push(owner.pid);
  }
  return pids;
}

// #470: a workflow's variables beyond the allowlist (accounts.js envPassthrough), [] for a run without them
const passthroughOf = (run) => (typeof run.envPassthrough === 'function' ? run.envPassthrough() : []);

// #232: the install scripts the run's base branch approves (projectApprovedScripts), in the project's package.json
// (the worktree's workDir, a subfolder when the project is not at the repository's root). A remote run starts from
// origin/<base> (worktree.js baseRef), so that ref is read when it exists, the local branch only when it does not;
// never the run's branch.
async function baseApprovedScripts(wt) {
  if (!wt?.repo || !wt.base) return [];
  const remote = `origin/${wt.base}`;
  const onOrigin = wt.remote !== false && await tryGit(['rev-parse', '--verify', '--quiet', `${remote}^{commit}`], wt.repo, { timeout: 10000 });
  const base = onOrigin ? remote : wt.base;
  const dir = wt.dir && wt.workDir ? path.relative(wt.dir, wt.workDir).split(path.sep).join('/') : '';
  return dependencyGuard().projectApprovedScripts({ repo: wt.repo, base, dir });
}

// #166: the install scripts the owner allowed at a dependency gate (the workspace's list) run after the install;
// #232: so do the ones the project's base branch approves (package.json allowScripts), never the run's own.
// The base's list is read once, before the install (#657: the install asks in the middle of its own work, where git would hold the engine).
async function scriptAllowance(run) {
  const approved = new Set(await baseApprovedScripts(run.worktree));
  const workspace = path.dirname(path.dirname(run.runDir));
  return (name, version) => approved.has(`${name}@${version}`)
    || dependencyGuard().installScriptAllowed(workspace, name, version);
}

// #472: the dependency install the run does for the lockfile `detect` found (`d`), said in a folder `where`
// (#510: ` in backend/`), or null without one
function installOf(d, ignoreScripts, where = '') {
  if (d?.manager && !d.notCached) return `\`${d.manager} ${depsCache.installArgs(d, ignoreScripts).join(' ')}\`${where}`;
  if (d?.notCached) return `none by the run${where} (${d.lockfile} is not cached: ${d.notCached})`;
  return null;
}

// #472: the dependency install of the run's checkout `dir` for its repository-commands line: the root's, else
// (#510) one per subproject in its own folder, else a package.json without a lockfile's, else null
function repoInstall(dir, ignoreScripts) {
  const d = depsCache.detect(dir);
  if (d) return installOf(d, ignoreScripts);
  const subs = depsCache.subprojects(dir);
  if (subs.length) return subs.map((sub) => installOf(depsCache.detect(path.join(dir, sub)), ignoreScripts, ` in ${sub}/`)).join(', ');
  return fs.existsSync(path.join(dir, 'package.json')) ? 'none by the run (package.json without a lockfile: npm scripts run only when an agent runs them)' : null;
}

// The agents' guide lines of a folder's deps-cache result `w` linked to the cache (`nm`: how its node_modules is
// named: `node_modules`, #510 `backend/node_modules`)
function readyLines(w, nm) {
  const lines = [`- Dependencies are ready: \`${nm}\` links to the shared dependency cache (installed once per ${w.lockfile} content). Never run ${w.manager === 'npm' ? '`npm ci`' : `a clean ${w.manager} install`} and never delete \`${nm}\`: it would empty the cache for every run. Adding a package with the package manager (\`${w.manager} ${w.manager === 'npm' ? 'install' : 'add'} <pkg>\`) is fine: the engine installs the new lockfile into the cache after your turn. To check that the dependencies match package.json, use \`npm ls --all\`.`];
  // #599: the workspace packages are links into this worktree, not into the cache
  if (w.workspace_links != null) lines.push(`- The workspace packages in \`${nm}\` (${w.workspace_links}) link to this worktree's own folders: edit them there; the other runs never see your changes.`);
  return lines;
}

const linkedToCache = (w) => !!w?.entry && ['hit', 'linked', 'miss'].includes(w.status);

// The agents' guide lines of deps-cache result `w`: cache link or install by hand, #510 per subproject, #575 a Python .venv
function worktreeDepsLines(w) {
  if (w?.manager === 'pip' || w?.python) return depsCache.pythonDepsLines(w, worktreeDepsLines);
  if (w?.subprojects) {
    return w.subprojects.flatMap((s) => (linkedToCache(s)
      ? readyLines(s, `${s.dir}/node_modules`)
      : [`- Dependencies of \`${s.dir}/\` are not linked from the shared cache (${s.reason || s.status}): install them yourself in \`${s.dir}/\` when they are missing.`]));
  }
  if (linkedToCache(w)) return readyLines(w, 'node_modules');
  return w && w.status !== 'none' ? [`- Dependencies are not linked from the shared cache (${w.reason || w.status}): install them yourself when they are missing.`] : [];
}

// The `deps.ready` event of a deps-cache result
function depsReady(which, dir, after, r) {
  return {
    for: which, dir, after, status: r.status, hit: r.status === 'hit' || r.status === 'linked', lockfile: r.lockfile || null, manager: r.manager || null, key: r.key || null,
    entry: r.entry || null, seconds: r.seconds != null ? Math.round(r.seconds * 10) / 10 : null, waited: !!r.waited, reason: r.reason || null,
    ...(r.workspace_links != null ? { workspace_links: r.workspace_links } : {}),
    // #232: the packages whose install script did not run (neither the owner nor the base approves it)
    scripts_blocked: r.scripts_blocked || [],
  };
}

// #232: the warn line naming the packages whose install script did not run, or null when none
function blockedLine(which, r) {
  if (!r.scripts_blocked?.length) return null;
  return `dependencies (${which}): install scripts blocked: ${r.scripts_blocked.join(', ')} (allow one at a dependency gate or approve it in the base branch's package.json allowScripts)`;
}

// The `dependencies (<which>, <lockfile>): …` line of a deps-cache result (#198)
function depsLine(which, r) {
  const what = {
    hit: `linked from the cache (key ${r.key})`, linked: `linked from the cache (key ${r.key})`, miss: `installed once into the cache (key ${r.key})`,
    local: `installed in the worktree only: ${r.reason}`, failed: `not ready: ${r.reason}`, not_cached: `not cached: ${r.reason}`,
  }[r.status];
  // #599: a workspaces project's links to this worktree's own packages, made again
  const links = r.workspace_links != null && ['hit', 'miss'].includes(r.status) ? `; workspace links recreated (${r.workspace_links})` : '';
  return `dependencies (${which}, ${r.lockfile}): ${what}${links}${r.seconds != null ? ` in ${r.seconds.toFixed(1)} s` : ''}`;
}

// orchestrator.worktree with the run's values (`ctx`: at least { inputs }) → { repo, base, remote, fork }; also
// what says a run is local before it starts (#805, service/areas/local-push.js localRunTarget)
function worktreeTarget(cfg, ctx) {
  return {
    repo: render(cfg.repo, ctx).trim(),
    base: render(cfg.base, ctx).trim() || null,
    // remote: false = a local workflow: start from the local base and merge back into it;
    // #630: a template too (feature/fix: "{{ inputs.mode == 'remote' }}", the fetched origin/<base> in Remote mode)
    remote: cfg.remote !== false && render(String(cfg.remote ?? ''), ctx).trim().toLowerCase() !== 'false',
    // #738 Fork + PR (a template too: "{{ inputs.mode == 'fork' }}"): the fork's base is synced with upstream's first
    fork: cfg.fork === true || render(String(cfg.fork ?? ''), ctx).trim().toLowerCase() === 'true',
  };
}

// #706: a step that puts the detached worktree on the run's branch: an agent (its prompt names the branch), or a
// machine step with its own `branch:` (record_docs, release_notes…)
const makesBranch = (step) => isAgentStep(step) || !!step.branch;

// #706: no step makes the run's branch (style.yaml): the engine does, or its local merge has nothing to merge
async function branchWithoutAgent(run, dir) {
  if ((run.wf.steps || []).some(makesBranch)) return;
  const branch = await runBranch({ dir, runId: run.runId });
  run.emitEvent('log', { level: 'info', message: `worktree: no step of this workflow creates the run's branch; the engine put it on ${branch}` });
}

const methods = {
  // ---- git worktree per run (orchestrator.worktree: { repo, base }) ------------------------
  // The run works in its own checkout, <worktreesDir>/<run_id>, detached at the freshly fetched
  // origin/<base>; `worktree_dir` in the templates points to it. A resumed run reuses the previous
  // run's folder (recreated from its branch if it was deleted), so resumed CLI sessions keep their cwd.
  // Not a git repository, or no worktreesDir (simulation): worktree_dir = the repository folder.
  // #811 `again`: the run's own worktree was removed while it waited in its PR monitor: recreated in its folder,
  // on its branch, before a fix from the pull request
  async setupWorktree({ again = null } = {}) {
    const cfg = this.wf.orchestrator?.worktree;
    if (!cfg) return;
    const { repo, base, remote, fork } = worktreeTarget(cfg, this.ctx);
    // #738: a dependent roadmap item (inputs.parent_branch) starts from its parent's branch on the fork;
    // #807: a stacked one (Remote mode) from its parent's branch on origin
    const parentBranch = fork || remote ? String(this.ctx.inputs?.parent_branch ?? '').trim() || undefined : undefined;
    this.ctx.worktree_dir = repo;
    const log = (level, message) => this.emitEvent('log', { level, message });
    if (!this.worktreesDir) {
      log('info', `worktree: ${this.machine.simulated ? 'simulation, ' : ''}no worktree for this run; agents work in ${repo}`);
      this.logRepoCommands(repo);
      return;
    }
    // #607: a recovered run continues in its own worktree (same id, same folder and branch)
    const prev = this.resume?.worktree || this.recovered?.worktree || again;
    if (this.resume?.worktree && !this.recovered && !again) await methods.refuseLiveWorktree.call(this, this.resume.worktree.dir);
    const dir = prev?.dir || path.join(this.worktreesDir, this.runId);
    const info = await prepareWorktree({ repo, base, dir, branch: prev?.branch || null, log, remote, fork, parentBranch });
    if (!info) {
      log('info', `worktree: ${repo} is not a git repository; agents work in it directly`);
      this.logRepoCommands(repo);
      return;
    }
    keepResumedBase(info, prev);
    this.worktree = info;
    this.ctx.worktree_dir = info.workDir;
    // #202: on the previous run's branch, whose WIP commit (saveWork) holds what that attempt left
    // uncommitted: back as uncommitted (staged) changes, whether the folder was recreated or reused
    // (its removal failed, EBUSY). The first agent prompt of the run tells it (a resume may start at a gate).
    if (prev?.branch && (await currentBranch(info.dir)) === prev.branch && await restoreWork(info.dir)) {
      info.commit = await git(['rev-parse', 'HEAD'], info.dir);
      this.restoredWorkNote = 'The worktree holds uncommitted work from the previous attempt of this run (saved as a WIP commit when it ended, restored as staged changes): check it with `git status` and `git diff --cached`, keep what is right and commit it with your own work.';
      log('info', `worktree: restored the previous attempt's uncommitted work on ${prev.branch}`);
    }
    await branchWithoutAgent(this, info.dir);
    const how = info.reused ? 'reusing' : info.recreated ? 'recreated' : 'created';
    this.emitEvent('worktree.ready', {
      dir: info.dir, work_dir: info.workDir, repo: info.repo, base: info.base, ref: info.ref, commit: info.commit, reused: info.reused, recreated: info.recreated, ...(info.fork ? { fork: true } : {}),
      base_ref: info.baseRef, base_commit: info.baseCommit, remote, parent_branch: parentBranch,
    });
    log('info', `worktree: ${how} ${info.dir} at ${info.ref || 'its branch'} (${String(info.commit || '').slice(0, 8)})`);
    this.logRepoCommands(info.workDir);
    await methods.prepareWorktreeCaches.call(this, info.workDir);
    if (!again) await methods.checkPush.call(this);
  },

  // #7: a resume never takes over the worktree of a run that is still running (two runs in one
  // folder, the second stopping the first's processes): refused while the resumed run's owner is
  // alive (a live pid on this host or a fresh heartbeat). With no owner file at all (a runner that
  // wrote none), live processes in the folder say it: listed, never stopped. A dead owner's leftovers,
  // and those of a run that ended (summary.json; release() removed its owner file), are stopped as
  // before (#406).
  async refuseLiveWorktree(dir) {
    const fromId = this.resume.runId;
    const fromDir = path.join(path.dirname(this.runDir), String(fromId || ''));
    if (fromId && runOwnedElsewhere(fromDir)) {
      throw new Error(`Run ${fromId} is still running (its owner, pid ${readOwner(fromDir)?.pid}, is alive): its worktree ${dir} is not reused; resume it once it has stopped`);
    }
    if (!this.stopProcesses || !dir || !fs.existsSync(dir)) return;
    if (fromId && (readOwner(fromDir) || fs.existsSync(path.join(fromDir, 'summary.json')))) return;
    let live;
    try {
      live = selectProcesses(await listProcesses(), dir);
    } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `worktree: could not check ${dir} for live processes before reusing it: ${e.message}` });
      return;
    }
    if (live.length) {
      const pids = live.map((p) => p.pid).join(', ');
      throw new Error(`Run ${fromId} may still be running: ${live.length} process(es) are live in its worktree ${dir} (pid ${pids}) and it has no owner file; the worktree is not reused and they are left running`);
    }
  },

  // #79: a Remote or Fork + PR run checks it can push its branch (workspace.js checkPushAccess, git as the agents
  // run it) before its first turn, and fails at once with the fix instead of at its `ci` step. Not for a simulated
  // run, a recovered one, a run without a worktree or an origin that is no remote URL (a local path).
  async checkPush() {
    const cfg = this.wf.orchestrator?.worktree;
    if (!cfg || !this.worktree || this.machine.simulated || this.recovered) return;
    const { remote, fork } = worktreeTarget(cfg, this.ctx);
    if (!remote && !fork) return;
    const origin = await git(['remote', 'get-url', 'origin'], this.worktree.workDir).then((s) => String(s || '').trim(), () => '');
    if (!isGitUrl(origin)) return;
    const r = await checkPushAccess(this.worktree.workDir, { run: git });
    const where = safeUrl(origin);
    if (r.ok) {
      this.emitEvent('log', { level: 'info', message: `push check: ${r.unchecked ? 'nothing to push yet (no commit), not checked for' : 'the run can push to'} ${where}` });
      return;
    }
    // r.reason: git's useful line (push-access.js gitSaidLine). #198: SSH reaches the repository → the repair
    // the project page offers (Switch to SSH) with its command
    if (r.switchToSsh) {
      throw new Error(`The run cannot push its branch to ${where} over HTTPS, but SSH works: Switch to SSH on the project page, or run \`git remote set-url origin ${r.switchToSsh.url}\` in the project's folder (git said: ${safeUrl(r.reason)})`);
    }
    throw new Error(`The run cannot push its branch to ${where}: ${r.fix || ''} (git said: ${safeUrl(r.reason)})`);
  },

  // #472 (SEC-7): one `log` event, before the install and the first step, naming the commands the
  // run executes from the repository (its dependency install, its check script or the checks found in it #50, its test command),
  // so the recording shows the repository code the run is about to run
  logRepoCommands(dir) {
    if (!dir) return;
    const install = repoInstall(dir, this.ignoreInstallScripts);
    const given = this.ctx?.inputs?.check_command;
    const checks = checkStep.checkCommands(dir, given);
    // #50: said here too, for a workflow whose route skips a check step with nothing to run
    const rewrites = checksOff(given) || checkStep.checkCommand(dir, given) ? [] : foundChecks(dir).rewrites;
    const tests = this.suiteCommand();
    methods.decideTestCommand.call(this, dir, tests);
    const parts = [
      install && `dependency install ${install}`,
      checks.length && `check ${checks.map((c) => `\`${c}\``).join(', ')}`,
      tests && `tests \`${tests}\``,
    ].filter(Boolean);
    for (const r of rewrites) this.emitEvent('log', { level: 'info', message: `rule checks: \`${r.name}\` is not run: it rewrites files (${r.why})` });
    if (!parts.length) return;
    this.emitEvent('log', { level: 'info', message: `repository commands: this run executes the repository's own scripts: ${parts.join('; ')}` });
  },

  // #81: `no_test_command`, decided before the first turn in the run's real checkout (never a mock or
  // simulated run: they never detect one), then again after each agent step (`stepId`): a change that
  // adds a test runner (a package.json with a test script) gets its tests run, as before. Logged when
  // it is decided and each time it changes.
  decideTestCommand(dir, given, stepId = null) {
    if (!this.ctx || this.machine?.simulated || !dir || !fs.existsSync(dir)) return;
    const tests = given === undefined ? this.suiteCommand() : given;
    const none = !tests;
    const before = this.ctx.no_test_command;
    this.ctx.no_test_command = none;
    if (stepId ? before === undefined || before === none : !none) return;
    const message = none
      ? `no test command: none was given (the test_command input) nor found in the project${stepId ? ` after step ${stepId}` : ''}: the test steps are skipped and the run reports "not tested: no test command"`
      : `test command found after step ${stepId}: \`${tests}\`: the test steps run`;
    this.emitEvent('log', { level: 'info', message });
  },

  // ---- dependencies from the shared cache (#198, packages/engine/engine/deps-cache.js) ---------------------
  // Installed once per lockfile content in <workspace>/cache/deps and linked into the worktree when
  // it is ready, again after each agent step (a lockfile the step changed: the new key is installed
  // once), before each build, suite, check and agent step (#778: an entry another run's agent changed
  // is left for a usable generation), and into the base worktree. Records `deps.ready`; agents are
  // told in their command guide. which: 'worktree' | 'base'. A simulated run has no worktree, so nothing is installed.
  async prepareWorktreeCaches(dir) {
    if (!methods.worktreeDependencies.call(this)) return;
    await this.prepareDeps('worktree', dir, 'worktree ready');
    await methods.prepareBuildCache.call(this, dir);
  },

  worktreeDependencies() {
    return render(String(this.wf?.orchestrator?.worktree?.dependencies ?? true), this.ctx).trim() !== 'false';
  },

  async prepareDeps(which, dir, after) {
    if (this.machine.simulated || !dir || !methods.worktreeDependencies.call(this)) return null;
    this.deps ??= {};
    const previous = this.deps[which] || null;
    let r;
    try {
      r = await depsCache.ensureDeps({
        workDir: dir,
        cacheDir: path.join(path.dirname(path.dirname(this.runDir)), 'cache', 'deps'),
        project: this.projectId || path.basename(this.worktree?.repo || dir),
        env: capabilities.AGENT_ENV,
        // the workflow's own variables beyond the allowlist (#470), as its agents get them
        passthrough: passthroughOf(this),
        signal: this.abort.signal,
        previous,
        log: (level, message) => this.emitEvent('log', { level, message }),
        ignoreScripts: this.ignoreInstallScripts !== false,
        allowScript: await scriptAllowance(this),
      });
    } catch (e) {
      if (this.abort.signal.aborted) throw e;
      r = { status: 'failed', reason: e.message };
    }
    this.deps[which] = r.status === 'none' ? null : r;
    // nothing to say: no lockfile, or the folder already links its key
    if (r === previous || r.status === 'none' || (r.status === 'linked' && previous?.key === r.key) || (r.status === previous?.status && r.status === 'not_cached')) return r;
    this.emitEvent('deps.ready', depsReady(which, dir, after, r));
    this.emitEvent('log', { level: r.status === 'failed' || r.status === 'local' ? 'warn' : 'info', message: depsLine(which, r) });
    const blocked = blockedLine(which, r);
    if (blocked) this.emitEvent('log', { level: 'warn', message: blocked });
    return r;
  },

  // #778: the worktree's dependencies checked before a step runs (the build, a suite or e2e, a check,
  // their Retry): a link to an entry another run's agent changed is relinked first; never throws
  async depsBeforeStep(step) {
    if (!this.worktree || this.abort.signal.aborted) return;
    await this.prepareDeps('worktree', this.ctx.worktree_dir, `before step ${step.id}`).catch(() => {});
  },

  // #200 (packages/engine/engine/build-cache.js): a Cargo project's runs share the compiled targets of
  // their project and toolchain in <workspace>/cache/cargo, one slot per checkout building at the same
  // time, and sccache when installed. `which`: 'worktree' (this.buildEnv, for the agents and the suite),
  // 'base' or 'green' (that checkout's own slot, its env in suiteBase / suiteLastGreenBase). A checkout
  // keeps its slot until finishWorktree; every slot taken → no shared target (the checkout's own
  // target/). Nothing for a simulated run or a project without Cargo.toml; never throws.
  async prepareBuildCache(dir, which = 'worktree') {
    if (this.machine.simulated || !dir) return {};
    this.buildSlots ||= {};
    this.buildSlots[which]?.release();
    delete this.buildSlots[which];
    const log = (level, message) => this.emitEvent('log', { level, message });
    const env = await buildCache.buildCacheEnv({
      workDir: dir,
      cacheDir: path.join(path.dirname(path.dirname(this.runDir)), 'cache', 'cargo'),
      project: this.projectId || path.basename(this.worktree?.repo || dir),
    });
    if (env.CARGO_TARGET_DIR) {
      const workspaceCrates = (checkout, cargoEnv) => pathCrates(checkout, { env: cargoEnv });
      const slot = await buildCache.claimTargetSlot({ targetDir: env.CARGO_TARGET_DIR, checkout: dir, env: capabilities.agentEnv(), log, workspaceCrates });
      if (slot) {
        this.buildSlots[which] = slot;
        env.CARGO_TARGET_DIR = slot.dir;
        log('info', `build cache: Cargo builds of the ${which} checkout use ${slot.dir}${env.RUSTC_WRAPPER ? ' (sccache as RUSTC_WRAPPER)' : ''}`);
      } else {
        delete env.CARGO_TARGET_DIR;
        log('warn', `build cache: no free slot in the shared Cargo target: the ${which} checkout builds in its own target/`);
      }
    }
    if (which === 'worktree') this.buildEnv = env;
    return env;
  },

  // #200: the Cargo target slots of the run's checkouts, freed when the run ends (a resume claims again)
  releaseBuildSlots() {
    for (const slot of Object.values(this.buildSlots || {})) slot.release();
    this.buildSlots = {};
  },

  // The lines of an agent's command guide about dependencies: what is ready and what never to run
  depsGuide() {
    const w = this.deps?.worktree;
    const b = this.deps?.base;
    const lines = worktreeDepsLines(w);
    // #166: the dependency check's gate shows each new direct dependency with the developer's own reason
    if ((this.wf?.steps || []).some((s) => s.type === 'dependency_check')) {
      lines.push('- A new direct dependency (a package added to a package.json) stops the run at the owner\'s New dependency gate, after the dependency check: name each one in your answer as `new_dependencies: [{ "name": "<package>", "reason": "<why it is needed>", "alternatives": ["<an existing dependency or the standard library you considered>"] }]`. Prefer an existing dependency or the standard library.');
    }
    const target = this.buildEnv?.CARGO_TARGET_DIR;
    if (target) {
      lines.push(`- Rust builds use this checkout's slot of the project's shared compiled target, \`${target}\` (CARGO_TARGET_DIR, already set): the dependencies are compiled already and only what changed recompiles. Never run \`cargo clean\` and never change CARGO_TARGET_DIR: the dependencies would compile again. Run the affected crates first (\`cargo test -p <crate>\` for the crates you changed and their dependents), then the whole workspace.`);
    }
    if (b && this.ctx.base_worktree_dir) {
      lines.push(`- The base worktree \`${this.ctx.base_worktree_dir}\` (for a pre-existing-failure check) is ready${b.entry ? ' with its dependencies' : ''}: use it, never create another one${b.entry ? ' and never install in it' : ''}.`);
      const baseTarget = this.baseWorktree?.buildEnv?.CARGO_TARGET_DIR;
      if (baseTarget) lines.push(`- Cargo in the base worktree: pass \`--target-dir ${baseTarget}\` (its own compiled target), never the run's: Cargo would take this run's binaries as up to date there.`);
    }
    return lines.join('\n');
  },

  // `base_worktree: true` on a step: the run's checkout of the base, <worktreesDir>/<run_id>-base,
  // refreshed to the current base on each visit, with its dependencies from the same cache;
  // `base_worktree_dir` in the templates (empty without a worktree). Removed with the run's worktree.
  async setupBaseWorktree() {
    const wt = this.worktree;
    if (!wt || !this.worktreesDir) { this.ctx.base_worktree_dir = ''; return; }
    const log = (level, message) => this.emitEvent('log', { level, message });
    try {
      const info = await prepareBaseWorktree({ repo: wt.repo, base: wt.base, dir: path.join(this.worktreesDir, `${this.runId}-base`), log, remote: wt.remote !== false });
      if (!info) return;
      this.baseWorktree = info;
      this.ctx.base_worktree_dir = info.workDir;
      this.emitEvent('log', { level: 'info', message: `worktree: base checkout ${info.dir} at ${info.ref} (${String(info.commit || '').slice(0, 8)})` });
      await this.prepareDeps('base', info.workDir, 'base worktree ready');
      info.buildEnv = await methods.prepareBuildCache.call(this, info.workDir, 'base');
    } catch (e) {
      if (this.abort.signal.aborted) throw e;
      this.ctx.base_worktree_dir = '';
      log('warn', `worktree: could not prepare the base checkout: ${e.message}`);
    }
  },

  // The base checkout the suite step checks its failures on (#211): the test writer's when it made
  // one, else prepared now (runs with unit_tests run_existing/off have no test writer). → { dir,
  // commit } or null (no worktree, or it could not be prepared).
  async suiteBase() {
    if (!this.baseWorktree) await this.setupBaseWorktree();
    // #200: env, the base's own Cargo target (suite-step's checkoutEnv)
    return this.baseWorktree && this.ctx.base_worktree_dir ? { dir: this.ctx.base_worktree_dir, commit: this.baseWorktree.commit || null, env: this.baseWorktree.buildEnv || {} } : null;
  },

  // #736: a checkout of the base's last green commit (the base health's lastGreen), where a failure red
  // on the current base too is checked again: <worktreesDir>/<run_id>-green, detached, with its
  // dependencies, removed with the run's worktree. → { dir, commit } or null (no project, no worktree,
  // no last green commit, or it is the current base's commit: the current base decides).
  async suiteLastGreenBase(root) {
    const wt = this.worktree;
    const commit = this.projectId ? this.machine.lastGreenOnMain?.(root, this.projectId) : null;
    if (!commit || !wt || !this.worktreesDir) return null;
    const current = await this.suiteBase();
    if (current?.commit && String(current.commit).startsWith(String(commit))) return null;
    if (this.greenWorktree?.commit !== commit) {
      const log = (level, message) => this.emitEvent('log', { level, message });
      const info = await prepareBaseWorktree({ repo: wt.repo, base: wt.base, dir: path.join(this.worktreesDir, `${this.runId}-green`), log, remote: false });
      if (!info) return null;
      await git(['checkout', '--detach', '--force', commit], info.dir);
      this.greenWorktree = { ...info, commit };
      log('info', `worktree: last green base checkout ${info.dir} at ${String(commit).slice(0, 8)}`);
      await this.prepareDeps('green', info.workDir, 'last green base checkout ready');
      this.greenWorktree.buildEnv = await methods.prepareBuildCache.call(this, info.workDir, 'green');
    }
    return { dir: this.greenWorktree.workDir, commit, env: this.greenWorktree.buildEnv || {} };
  },

  // The run's scratch workspace (#120), { workspace, userData } under <run>/scratch: a copy of the
  // owner's agents, skills, workflows and settings with project entries pointing to empty folders
  // (local-preview.scratchWorkspace). Agents get it in their environment, so the app's tools they
  // run from the worktree (npm run run, npm run screenshot, the app itself) never write to the
  // owner's workspace. Only runs with a worktree; created on the first agent turn, removed with it.
  // #414: plus `tmp`, the run's temp folder (<run>/tmp, TMP/TEMP/TMPDIR in agentEnv) from the
  // machine adapter; none in a simulation.
  scratchWorkspace() {
    if (!this.worktree) return null;
    if (!this.scratch) {
      const scratch = scratchWorkspace({ root: path.dirname(path.dirname(this.runDir)) }, path.join(this.runDir, 'scratch'));
      const tmp = this.machine.runTmp?.(this.runDir);
      this.scratch = tmp ? { ...scratch, tmp } : scratch;
    }
    return this.scratch;
  },

  // Paused (#368): the folder stays as it is.
  // Success: remove the worktree and its local branch when merged, and the run's scratch workspace.
  // Otherwise (#202) the branch keeps the work (uncommitted changes as a WIP commit, a detached
  // worktree gets a branch) and the folder and the scratch go; a resume recreates the folder.
  // Any end but paused: the run's temp folder goes (#414), with or without a worktree.
  async finishWorktree(status) {
    const log = (level, message) => this.emitEvent('log', { level, message });
    if (status !== 'paused' && removeRunTmp(this.runDir)) log('info', `worktree: removed the run's temp folder ${path.join(this.runDir, 'tmp')}`);
    const copy = status !== 'paused' ? this.throwawayCopy : null; // #598: the probe's copy its report did not remove (a stopped run's)
    if (copy) await this.dropRunProbeBranches(); // a run stopped during its pull request: its branch goes too
    if (copy) log('info', `worktree: ${this.removeRunThrowawayCopy() ? 'removed' : 'could not remove (the next cleanup will)'} the throwaway copy ${copy}`);
    methods.releaseBuildSlots.call(this);
    const wt = this.worktree;
    if (!wt) return;
    // the base checkout (base_worktree) is recreated when needed: it goes whatever the status
    if (this.baseWorktree) {
      const b = this.baseWorktree;
      await removeWorktree({ repo: b.repo, dir: b.dir, base: null, log, remote: false }).catch((e) => log('warn', `worktree: could not remove the base checkout: ${e.message}`));
      this.baseWorktree = null;
    }
    if (this.greenWorktree) {
      const g = this.greenWorktree;
      await removeWorktree({ repo: g.repo, dir: g.dir, base: null, log, remote: false }).catch((e) => log('warn', `worktree: could not remove the last green base checkout: ${e.message}`));
      this.greenWorktree = null;
    }
    try {
      if (status === 'paused') {
        // #368: a paused run keeps its folder as it is (uncommitted work included): Resume continues in it
        Object.assign(wt, { removed: false, branch: await currentBranch(wt.dir) });
        this.emitEvent('worktree.kept', { dir: wt.dir, branch: wt.branch, paused: true });
        log('info', `worktree: kept ${wt.dir} (paused)${wt.branch ? ` on ${wt.branch}` : ''}`);
      } else if (status === 'success') {
        const r = await removeWorktree({ repo: wt.repo, dir: wt.dir, base: wt.base, log, remote: wt.remote !== false });
        Object.assign(wt, { removed: r.removed, branch: r.branch, branchDeleted: r.branchDeleted });
        this.emitEvent('worktree.removed', { dir: wt.dir, removed: r.removed, branch: r.branch, branch_deleted: r.branchDeleted });
        log('info', `worktree: removed ${wt.dir}${r.branch ? `; branch ${r.branch} ${r.branchDeleted ? 'deleted (merged)' : 'kept'}` : ''}`);
        if (r.removed && removeScratch(this.runDir)) log('info', `worktree: removed the run's scratch workspace ${path.join(this.runDir, 'scratch')}`);
      } else {
        const r = await retireWorktree({ repo: wt.repo, dir: wt.dir, runId: this.runId, log });
        Object.assign(wt, { removed: r.removed, branch: r.branch, branchDeleted: false });
        this.emitEvent('worktree.removed', { dir: wt.dir, removed: r.removed, branch: r.branch, branch_deleted: false, wip_commit: r.wipCommit });
        log('info', `worktree: ${r.removed ? 'removed' : 'could not remove (the cleanup retries)'} ${wt.dir}; branch ${r.branch} keeps the work to resume the run`);
        if (r.removed && removeScratch(this.runDir)) log('info', `worktree: removed the run's scratch workspace ${path.join(this.runDir, 'scratch')}`);
      }
    } catch (e) {
      log('warn', `worktree: cleanup failed: ${e.message}`);
      if (status !== 'success' && !wt.removed) {
        // the work could not be saved on the branch: the folder stays, as it is
        Object.assign(wt, { removed: false, branch: await currentBranch(wt.dir) });
        this.emitEvent('worktree.kept', { dir: wt.dir, branch: wt.branch });
      }
    }
  },

  // Programs an agent started from the worktree and left running (a UI check's electron.exe, a
  // dev server) hold its files: every later `npm ci` fails with EBUSY and no agent may stop them.
  // Stopped after each agent turn and at the end of the run; see packages/engine/engine/processes.js.
  // #7: the owner of another live run (owner.json) and its processes are never stopped.
  async stopWorktreeProcesses(after) {
    if (this.baseWorktree?.dir) await this.stopProcessesIn(this.baseWorktree.dir, after);
    await this.stopProcessesIn(this.worktree?.dir, after);
  },

  async stopProcessesIn(dir, after) {
    if (!dir || !this.stopProcesses) return;
    let found;
    try {
      found = await this.stopProcesses(dir, { spare: otherRunOwners(path.dirname(this.runDir), this.runDir) });
    } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `worktree: could not check for processes left in ${dir}: ${e.message}` });
      return;
    }
    if (!found?.length) return;
    const processes = found.map((p) => ({ pid: p.pid, exe: p.exe || null, cwd: p.cwd || null, reason: p.reason, stopped: !!p.stopped, error: p.error }));
    this.emitEvent('worktree.processes_stopped', { dir, after, processes });
    const list = processes.map((p) => `${path.basename(p.exe || '?')} (pid ${p.pid}${p.stopped ? '' : `, not stopped: ${p.error}`})`).join(', ');
    this.emitEvent('log', { level: 'warn', kind: 'worktree_processes', message: `worktree: stopped ${processes.filter((p) => p.stopped).length} process(es) left running in ${dir} after ${after}: ${list}` });
  },

  worktreeSummary() {
    const wt = this.worktree;
    if (!wt) return this.ctx.worktree_dir ? { dir: null, work_dir: this.ctx.worktree_dir } : null;
    return {
      dir: wt.dir, work_dir: wt.workDir, repo: wt.repo, base: wt.base, ref: wt.ref, commit: wt.commit,
      branch: wt.branch || null, removed: !!wt.removed, branch_deleted: !!wt.branchDeleted,
    };
  },

  // The commit checked out in the run's worktree, or null (no worktree: a simulation, not a git repo).
  worktreeHead() {
    return this.worktree ? headOf(this.worktree.workDir || this.worktree.dir)?.commit || null : null;
  },

  // The branch checked out in the run's worktree, or null (none, or a detached HEAD).
  worktreeBranch() {
    return this.worktree ? headOf(this.worktree.workDir || this.worktree.dir)?.branch || null : null;
  },

  // #188: the run's branch for its PR steps (`run_branch` in the templates, fragments/pr-pipeline.yaml), in ctx.run_branch:
  // the worktree's branch; a detached worktree: the developer's branch when a develop/refactor step named one (a
  // resume whose branch is checked out elsewhere, a worktree recreated for a PR fix: its PR's branch, never a new
  // one), else put on run/<run id> (worktree.js runBranch), so the CI Pusher pushes a named branch whatever step wrote
  // the work (Security's fixers commit on the detached HEAD). A switch git refuses (a rebase in progress) is logged
  // and falls back to the named outputs. Without a worktree: the developer's branch, else the first step output
  // naming one (Security's fixers), else the repository's checked-out branch; '' when none.
  async ensureRunBranch() {
    const wt = this.worktree;
    const named = (o) => (o && typeof o.branch === 'string' && o.branch.trim()) || '';
    const fromOutputs = () => named(developerOutput(this.ctx.steps))
      || (this.wf.steps || []).map((s) => named(this.ctx.steps[s.id]?.output)).find(Boolean) || '';
    let branch = '';
    if (wt) {
      branch = await currentBranch(wt.dir) || named(developerOutput(this.ctx.steps));
      if (!branch) {
        try {
          branch = await runBranch({ dir: wt.dir, runId: this.runId });
          this.emitEvent('log', { level: 'info', message: `worktree: the run's work was on a detached HEAD; it is now on branch ${branch}` });
        } catch (e) {
          branch = fromOutputs();
          this.emitEvent('log', { level: 'warn', message: `worktree: could not put the detached HEAD on a branch (${String(e?.message || e).split('\n')[0]}); the PR steps use ${branch || 'no branch'}` });
        }
      }
    } else {
      const repo = String(this.ctx.worktree_dir || '');
      branch = fromOutputs() || (repo && fs.existsSync(repo) ? await currentBranch(repo) : '') || '';
    }
    this.ctx.run_branch = branch;
    return branch;
  },

  // #188: before an agent step or a delegation (workflow.js runAgentStep, transitions.js delegateTurn):
  // ensureRunBranch only when one of its texts reads run_branch, so no run/<run id> branch is left behind by steps
  // before the work is written. The branch, or undefined when no text reads it.
  async prepareRunBranch(...texts) {
    if (texts.some(readsRunBranch)) return this.ensureRunBranch();
    return undefined;
  },

  // #396: a detached worktree whose HEAD holds commits made since the run's start point (the developer committed
  // where it stood: fix.yaml's prompt never reads run_branch, so prepareRunBranch did not run) is put on the run's
  // branch (run/<run id>, worktree.js runBranch) at that HEAD, instead of failing the step and wasting a turn. The
  // branch, or null: no start point known, nothing committed since it, or a git error (the detached cause stays).
  async branchDeveloperCommits(wt) {
    if (!wt.commit) return null;
    try {
      const ahead = Number(await git(['rev-list', '--count', `${wt.commit}..HEAD`], wt.dir));
      if (!(ahead > 0)) return null;
      const branch = await runBranch({ dir: wt.dir, runId: this.runId });
      this.emitEvent('log', { level: 'info', message: `worktree: the developer committed on a detached HEAD; the run's work is now on branch ${branch}` });
      return branch;
    } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `worktree: could not put the developer's commits on a branch (${String(e?.message || e).split('\n')[0]})` });
      return null;
    }
  },

  // #116: after a writing `develop` step (#130: or `refactor`), the run's worktree must be on a branch with everything committed (a
  // sandboxed CLI that could not commit, or an agent that forgot, failed only at the merge before). Returns the
  // output with the worktree's real branch (never the agent's free text); throws "The developer did not commit:
  // <cause>" otherwise. No worktree (a simulation, not a git repository), a read-only agent: the output as it is.
  async checkDeveloperCommit(step, output) {
    const wt = this.worktree;
    if (!DEVELOPER_STEPS.includes(step.id) || step.agents || !wt || !output || typeof output !== 'object') return output;
    // the step's effective capabilities, as the turn got them (sessions.js: defaults, agent, step on top)
    const agent = { ...(this.wf.defaults || {}), ...(this.wf.agents?.[step.agent] || {}) };
    const caps = capabilities.merge(agent.capabilities, step.capabilities);
    if (caps && !capabilities.writes(caps)) return output;
    const branch = await currentBranch(wt.dir) || await methods.branchDeveloperCommits.call(this, wt);
    let cause = null;
    let shown = null;
    if (!branch) {
      cause = 'the run\'s worktree is not on a branch (detached HEAD)';
      shown = I18n.t('engine.develop_not_committed_detached');
    } else {
      // a git error (a lock, a timeout) fails the step: it is not a clean worktree
      const top = await git(['rev-parse', '--show-toplevel'], wt.dir);
      const files = (await testPaths.localChanges(top)).sort();
      if (files.length) {
        const first = files.slice(0, 10).join(', ');
        const more = files.length - 10;
        cause = `uncommitted changes in ${first}${more > 0 ? ` and ${more} more` : ''}`;
        shown = more > 0
          ? I18n.t('engine.develop_not_committed_dirty_more', { files: first, count: more })
          : I18n.t('engine.develop_not_committed_dirty', { files: first });
      }
    }
    if (!cause) return 'branch' in output ? { ...output, branch } : output;
    // shown on screen: in the interface language (#330)
    this.emitEvent('log', { level: 'error', kind: 'develop_not_committed', step_id: step.id, message: I18n.t('engine.develop_not_committed', { cause: shown }) });
    throw new Error(`The developer did not commit: ${cause}`);
  },

  // #116: an agent step's answer after checkDeveloperCommit (throws when the developer did not commit, so the
  // step's normal failure path runs: the on-call supervisor, then on_error). No answer (a failed turn) and a
  // question to the owner (#567, ask_human: not a finished turn) are not checked.
  async committedOutput(step, output) {
    if (output === undefined) return output;
    if (step.ask_human && String(output?.needs_human?.question || '').trim()) return output;
    return this.checkDeveloperCommit(step, output);
  },

  // #116: an agent step's turn (one agent or a fan-out), its answer through committedOutput: a develop step
  // that left nothing committed fails here, before review, verify or merge.
  async agentStepAnswer(step, st) {
    const answer = step.agents ? await this.runFanOut(step, st) : await this.runAgentStep(step, st, step.agent);
    return this.committedOutput(step, answer);
  },

  // #116: an output the supervisor fixed, on a still uncommitted tree, fails like the turn did: undefined, the
  // cause in lastStepError, so on_error may take it.
  async fixedCommittedOutput(step, output) {
    try {
      return await this.committedOutput(step, output);
    } catch (e) {
      this.lastStepError = e.message;
      return undefined;
    }
  },

  // The run's base branch, local and remote: commits reachable from it are not the agent's.
  baseRefs() {
    const base = this.worktree?.base || render(this.wf.orchestrator?.worktree?.base || '', this.ctx).trim();
    // #738: in Fork + PR the original's base (upstream) is not the agent's either
    return base ? [`refs/heads/${base}`, `refs/remotes/origin/${base}`, ...(this.worktree?.fork ? [`refs/remotes/upstream/${base}`] : [])] : [];
  },

  // #403: before a suite or E2E round of a local workflow (worktree.remote: false), the local base is
  // brought into the run's branch when it moved (worktree.js syncWithBase, real git in a simulation
  // too), so the round tests the change on top of the current base; a resumed run gets it before its
  // first round the same way. Skipped for `base_check: false` (the worktree is the base) and for a
  // remote workflow (its branch may be pushed: rebasing it would rewrite a pushed history). A log line
  // only when the base moved or did not apply; the next agent turn is told (baseSyncNote). A rebase
  // that could not be aborted (`blocked`) blocks the round (suiteRound). null: nothing checked.
  // #197 `keep_merges: true` (workflows/sync-fork.yaml): the moved base is merged into the branch instead
  // of rebasing it (a rebase would replay a fork's merge of the original and drop its conflict
  // resolutions); the suite's base check stays on.
  async bringBaseIn(step) {
    const wt = this.worktree;
    if (!wt?.dir || !wt.base || wt.remote !== false || step.base_check === false) return null;
    const keepMerges = step.keep_merges === true;
    let sync;
    try {
      sync = await syncWithBase({ repo: wt.repo, dir: wt.workDir || wt.dir, base: wt.base, keepMerges });
    } catch (e) {
      this.emitEvent('log', { level: 'warn', kind: 'base_sync', step_id: step.id, message: `${step.id}: could not bring ${wt.base} into the branch (${e.message.split('\n')[0]}): tested as it is` });
      return null;
    }
    if (!sync) return null;
    const tip = sync.base_commit ? sync.base_commit.slice(0, 7) : '?';
    const list = sync.commits.length ? `: ${sync.commits.join('; ')}${sync.count > sync.commits.length ? ` (and ${sync.count - sync.commits.length} more)` : ''}` : '';
    if (sync.blocked) {
      this.emitEvent('log', { level: 'error', kind: 'base_sync', step_id: step.id, message: `${step.id}: ${sync.blocked}` });
    } else if (sync.moved) {
      this.emitEvent('worktree.rebased', { base_ref: sync.base, base_commit: sync.base_commit, commit: sync.to });
      this.emitEvent('log', { level: 'info', kind: 'base_sync', step_id: step.id, message: `${step.id}: brought ${wt.base} (${tip}) into the branch: ${sync.count} commit(s)${list}` });
      const note = sync.merged
        ? `Before the ${step.id} round the orchestrator merged ${wt.base} (${tip}), which had moved, into the branch: it got ${sync.count} commit(s)${list}. Your earlier commits and merges are kept.`
        : `Before the ${step.id} round the orchestrator rebased the branch onto ${wt.base} (${tip}), which had moved: it got ${sync.count} commit(s)${list}. Your earlier commits now sit on top of them.`;
      this.baseSyncNote = this.baseSyncNote ? `${this.baseSyncNote}\n${note}` : note;
    } else if (sync.conflict || sync.skipped) {
      const why = sync.conflict ? `it conflicts with the branch${sync.files.length ? ` in ${sync.files.join(', ')}` : ''}` : sync.skipped;
      sync.note = `${wt.base} moved (${sync.count} commit(s)) but was not brought in: ${why}. The branch was tested as it is; ${sync.conflict ? 'the conflict is left to the final merge (resolve_merge).' : 'commit the changes to get the base in the next round.'}`;
      this.emitEvent('log', { level: 'warn', kind: 'base_sync', step_id: step.id, message: `${step.id}: ${sync.conflict ? 'base conflict: ' : ''}${sync.note}` });
    }
    return sync;
  },
};

module.exports = {
  methods,
  worktreeTarget,
};
