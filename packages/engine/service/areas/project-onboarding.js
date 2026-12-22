// @ts-check
// Service area (#640, onboarding step 3 of craftorio-docs intents/2026-10-31-first-project-onboarding/plan.md): the jobs that
// follow a new project's import, chained by dependency: clone (#639, packages/engine/domains/project/projects.js)
// → facts → (the Ways of working profile ∥ the project map). #731: the project map job draws the city plan
// (project-map.js drawMap: the cartographer's turn, validated and saved) then runs the Oracle's report
// (analyzeMap), so the project's City is grouped by the plan after the onboarding. #730: the report's
// findings stay findings (no Refactor proposal, no Product Owner ranking): the wizard's review files them.
// The free part (facts and what git tells of the profile, spec R5) runs once the clone is ready; the paid part (the
// project map and, #74, the Oracle's turn on the profile fields git leaves open) only after onboardingAnalyze
// ("analyze later" never calls it, nor does a restart): until then such a profile job is `waiting` with git's
// profile. #721: a paid part a restart cut is resumed (service/project-onboarding-restart.js). A done analysis says what it cost, costUsd, when its record does; after a restart too (savedMap: the
// project's real report is its map, done and not paid twice). The project map takes the
// machine-wide slot SLOT (packages/engine/engine/machine-slot.js), so it waits for
// other heavy work on the machine. The state of each project is kept in memory:
//   { projectId, status: cloning | ready | analyzing | analyzed | failed, code?: clone-failed,
//     reason?, wanted? (#74: analyze asked during the clone, runs when it ends),
//     jobs: { clone, facts, profile, projectMap: { status: waiting | running | done | failed | skipped, error?, costUsd? } },
//     #725: a failed job is { status: 'failed', error (the full error), code: cli-missing | invalid-ranking |
//     no-folder | refused | timeout | failed, reason (≤ 160 characters), cli? } (failureOf); once the paid
//     part ended the status is analyzed even with a failed job, and analyzing again runs only what is not done;
//     cli: { provider: github | gitlab, status: checking | ok | missing | signed-out, reason? } | null,
//     remote?: { provider, status: creating | created | missing | signed-out | failed, url?, reason? },
//     #738: access?: { push } (gh's permissions.push, once read), fork?: { status: suggested | created | reused |
//     declined | failed, repo?, url?, reason? } (only without push: the wizard's "Create a fork / Work locally") }
// #632 (spec R4): create() makes a new project instead of importing one: git init on main, README and
// .gitignore in a first commit, then its private remote only when asked and gh / glab is signed in (`remote`);
// it is ready at once, nothing is cloned, and the three answers are its profile (jobs.profile.profile); its
// state also has the project's `name`, so the wizard follows it (remote: creating) before create() answers.
// and every change is pushed as `onboarding:changed` (channels/onboarding.js). A failed clone ends `failed`
// with a readable reason. #107: a refused access check creates no project at all: start answers { status: 'failed',
// code: repo-not-found | repo-no-access | not-a-git-repo | no-network | no-git, reason (git's own last line for the
// first three, the wizard words the cause), cli (gh / glab of the URL's provider) } with no projectId;
// CRAFTORIO_E2E_REPO_ACCESS stands for git's answer in a simulated run. onboardingRetry runs again what failed (the
// clone, a failed job) and always checks gh / glab again. A project removed while
// its jobs run loses its state; no error of a job escapes the chain.
// #741: the wizard's own state is saved with the project's record, `onboarding: { step, picks, finished }`
// (saveWizard on every change of the wizard, finish on Finish; status() answers it as `wizard`), so it outlives
// the process; start() with the repository of an existing project resumes its unfinished onboarding (no second
// project) or answers { exists, finished, projectId } for a finished one.
// #30: a clone with a package.json and no node_modules gets `deps: { status: missing | installing | installed |
// failed, manager, lockfile, folder, command, reason? }` (depsOf, in the change that makes it ready, and on restore):
// the machine checks (rule_check) need them. installDeps runs the command (#773: deps-cache.js dependencyInstallCommand,
// npm ci with an npm lockfile, npm install without one, pnpm / yarn / bun install by theirs; with --ignore-scripts
// under the project's setting, #472)
// in the clone, the project's copy (`folder`), through `install` (default: deps-cache.js runCommand).
// #869: an out-of-sync lockfile still installs (deps-install.js installWithFallback: deps.fallback, deps.outOfSync),
// `reason` is the install's own line, and deps.skipped lists newer lockfiles whose manager is not installed.
// #105: a folder imported by its file:// URL (the project's `source`): gh / glab follow its real remote (`repo`),
// no push permission or push check is read (its runs push to the folder), and with no remote the profile is local.
// #98: a plain file:// folder (or a repository without a commit) imports as a copy of its files with one first commit
// (folder-import.js planFolderImport; folderLimitBytes refuses a large one: folder-too-large); inspectFolder answers the wizard.
// #198: the clone's transport (`transport: { kind, reason }`, once it is ready) and pushCheck.switchToSsh, repaired by
// switchToSsh (git remote set-url origin); the machine push check and its E2E simulations: service/project-onboarding-push.js.
// #140: one analysis log per onboarding (service/project-onboarding-log.js), the state's `logPath`, followed by the wizard's
// step 3 terminal; each job has startedAt while it runs, endedAt and durationMs once it ended (the wizard's live times).
// #582: the docs reading (project-onboarding-readings.js) adds one short turn of the Oracle's model on the README
// (domains/project/project-says-turn.js askPurpose), its cost kept as the reading's `turn`; #74: only once the
// analysis is asked for (startPaid → askDocs), before that the docs are read by code alone.
// #600: finish starts the state's `deep` in the background, deepAnalysis/changed again: service/project-onboarding-deep-analysis.js.
// The E2E hooks of a simulated onboarding: service/project-onboarding-e2e.js.
// #1017: a failed install's record (once, closed by one that works or a removal): service/project-onboarding-install-failures.js.

const fs = require('fs');
const path = require('path');
const OnboardingModel = require('@craftorio/shared/onboarding-model');
const Platforms = require('@craftorio/shared/platforms');
// #848: the platform the gh E2E hook stands for, the GitHub adapter's own id (#351: no platform literal here)
const { id: E2E_REPOS_PLATFORM } = require('@craftorio/shared/platforms/github');
const agents = require('../../domains/agents/agents');
const arch = require('../../domains/oracle/oracle-architecture');
const depsCache = require('../../engine/deps-cache');
const { oneLine } = require('../../engine/gate-summary');
const { forgetInstall, noteInstall } = require('../project-onboarding-install-failures');
const folderImport = require('../../domains/project/folder-import');
const issues = require('../../domains/backlog/issues');
const { noBaseBranch, projectBaseBranch, projectSaysTurn } = require('../../domains/project');
const projectMap = require('../../domains/project/project-map');
// #291: the analysis's adjustments of the issue types' workflows, on the profile (typeAdjustments)
const { withTypeAdjustments: withTypes } = require('../../domains/project/project-onboarding');
const projects = require('../../domains/project/projects');
const { createOnboardingLog } = require('../project-onboarding-log');
const onboardingReadings = require('../project-onboarding-readings'); // #599: the state's `readings` and `questions`
const deepAnalysis = require('../project-onboarding-deep-analysis'); // #600: the state's `deep`
const onboardingRestart = require('../project-onboarding-restart'); // #721: the paid part a restart cut
const refusal = require('../project-onboarding-refusal'); // #107: an import refused before anything is created
const {
  e2eAnalyzeRefuse,
  e2eCityPlan,
  e2eCloneWait,
  e2eCosts,
  e2eImportDeployments,
  e2eJobs,
} = require('../project-onboarding-e2e');
const onboardingPush = require('../project-onboarding-push');
const {
  e2eAccessGit,
  e2eCloneGit,
  e2eGithubRepos,
  e2eNoPush,
} = require('../project-onboarding-simulated-repos');
const { logTail } = require('../../domains/session/session-tail');
const { missingTools, missingToolsError, skipPaid } = onboardingReadings;
const seedRuns = require('../seed-runs');
const simulation = require('../../engine/simulation');
const slots = require('../../engine/machine-slot');
const {
  cloneFolder,
  execGit,
  isGitUrl,
  sameRepo,
} = require('../../domains/workspace/workspace');
const { resolveCommandAsync } = require('../../engine/providers');
const {
  clientError,
  requireId,
  runTool,
} = require('../common');
const { toolSignIn } = require('./settings');

const SLOT = slots.ANALYSIS_SLOT;
const JOBS = ['clone', 'facts', 'profile', 'projectMap'];
const PAID = ['projectMap'];

// #107: an import refused before anything is created, and its reason (project-onboarding-refusal.js)
const refusedImport = (/** @type {any} */ access, /** @type {object | null} */ cli = null) => refusal.refusedImport(access, cli, JOBS);

// #725: a failed job's { code, reason, cli? } from its error: the known failures (refactor-priority.js's CLI
// missing, invalid ranking and no folder, a profile job without a profile, a refused job, providers.js's
// timeout) get their code, one of OnboardingModel.FAILURE_CODES (the wizard words them in its language),
// 'failed' else; reason: the error's first line, at most 160 characters
const cut = (text, n = 160) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const CLI_MISSING = /needs (\S+), which is not installed/;
const FAILURE_TESTS = {
  'cli-missing': (e, error) => CLI_MISSING.test(error),
  'invalid-ranking': (e, error) => /ranking (could not be read|is not valid)/.test(error),
  'no-folder': (e, error) => /has no folder on this machine/.test(error),
  'no-profile': (e) => Boolean(e?.noProfile),
  refused: (e) => Boolean(e?.refused),
  timeout: (e, error) => /^Timed out after/.test(error),
};
function failureOf(e) {
  const error = String(e?.message || e || '');
  const line = cut(error.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || 'The job failed without a reason.');
  const code = OnboardingModel.FAILURE_CODES.find((c) => FAILURE_TESTS[c](e, error)) || 'failed';
  return { code, ...(code === 'cli-missing' ? { cli: /** @type {RegExpMatchArray} */ (error.match(CLI_MISSING))[1] } : {}), reason: line };
}

// 'github' | 'gitlab' (a platform with a CLI) from the repository's URL, null for another host
// (the registry's rule, the one the wizard shows: packages/shared/platforms/index.js)
const providerOf = (repo) => Platforms.platformOfRepoUrl(repo)?.id || null;

// the cli part of the state from what the check answered
function cliState(provider, found) {
  const { cli: id, label } = issues.PLATFORMS[provider];
  const name = `${label} CLI`;
  if (!found?.installed) return { provider, status: 'missing', reason: `The ${name} (${id}) is not installed: the import goes on, but issues and pull requests are unavailable until you install it.` };
  if (!found.signedIn) return { provider, status: 'signed-out', reason: `The ${name} (${id}) is not signed in: the import goes on, but issues and pull requests are unavailable until you run ${id} auth login.` };
  return { provider, status: 'ok' };
}

// gh / glab on this machine: installed, and signed in (settings.js's probe)
const machineCli = (provider) => toolSignIn(issues.PLATFORMS[provider].cli);

// the wizard's repository step before any import (#669, mock-2): per platform with a CLI, { provider, cli,
// installed, signedIn, account? }, from the same probe as the import's check
const cliAccounts = (cli = accountsCli) => Promise.all(Platforms.PLATFORMS.filter((p) => p.cli)
  .map(async (p) => ({ provider: p.id, cli: p.cli, ...(await cli(p.id)) })));

const accountsCli = (provider) => (provider === E2E_REPOS_PLATFORM && e2eGithubRepos()
  ? { installed: true, signedIn: true, account: onboardingPush.E2E_LOGIN }
  : machineCli(provider));

// the signed-in account's repositories as its CLI lists them (mock-2's list under the field, the adapter's
// repoListCommand / parseRepos): [{ name: 'owner/repo', private, updatedAt }], [] for an unknown provider or
// when the CLI is missing, signed out or answers no JSON. #848: up to 100, so the wizard's filter finds
// older repositories too (GitLab's --per-page caps at 100)
async function machineRepos(provider) {
  const platform = Platforms.findPlatform(provider);
  if (!platform?.cli || typeof platform.repoListCommand !== 'function') return [];
  const e2e = provider === E2E_REPOS_PLATFORM ? e2eGithubRepos() : null;
  if (e2e) return e2e;
  const { cli, args } = platform.repoListCommand(100);
  const r = await resolveCommandAsync(cli);
  if (!r) return [];
  const out = await runTool(r.file, args);
  return out.ok ? platform.parseRepos(out.out) : [];
}

// #632: why a new project's remote was not created, when its CLI is missing or signed out
function remoteReason(provider, status) {
  const { cli: id, label } = issues.PLATFORMS[provider];
  return status === 'missing'
    ? `The ${label} CLI (${id}) is not installed, so no repository was created on ${label}: the project stays local.`
    : `The ${label} CLI (${id}) is not signed in, so no repository was created on ${label}: the project stays local until you run ${id} auth login.`;
}

// #632 (spec R4): the private repository of a new project, created by its platform's CLI from its folder
// (the adapter's repoCreateCommand, never public), then origin set and its branch pushed when it has a commit (#579)
// → { ok, url } | { ok: false, error }. The system boundary the tests replace.
async function machineRemote(provider, { name, folder }) {
  const platform = Platforms.findPlatform(provider);
  if (!platform?.cli || typeof platform.repoCreateCommand !== 'function') return { ok: false, error: `No CLI creates repositories on ${provider}.` };
  // a simulated run never publishes anything outside the machine
  if (simulation.simulationOnly()) return { ok: false, error: `Simulation only: no repository is created on ${platform.label}.` };
  const { cli, args } = platform.repoCreateCommand({ name, folder });
  const r = await resolveCommandAsync(cli);
  if (!r) return { ok: false, error: `${cli} is not installed.` };
  const created = await runTool(r.file, args, {}, { cwd: folder, timeout: 60000 });
  const url = (created.out.match(/https:\/\/\S+/g) || []).slice(-1)[0]?.replace(/\.git$/, '') || null;
  if (!created.ok || !url) return { ok: false, error: created.out || `${cli} did not create the repository.` };
  let branch = null; // #579: the branch the folder works on (projectBaseBranch), never `main` by habit
  try {
    await execGit(['remote', 'get-url', 'origin'], folder).catch(() => execGit(['remote', 'add', 'origin', `${url}.git`], folder));
    const committed = await execGit(['rev-parse', '--verify', '--quiet', 'HEAD'], folder).then(() => true, () => false);
    branch = committed ? await projectBaseBranch({ folder }) : null;
    if (committed && !branch) throw new Error(noBaseBranch({ name }));
    if (branch) await execGit(['push', '-u', 'origin', branch], folder, { timeout: 60000 });
  } catch (e) {
    return { ok: false, url, error: `The repository ${url} was created, but ${branch || 'its branch'} was not pushed: ${String(e?.message || e)}` };
  }
  return { ok: true, url };
}

// #738: gh / glab for a provider, args as given (the system boundary the tests replace) → { ok, out }; a
// simulated run never calls them (e2ePlatformCli's answers, else { ok: false })
async function machinePlatformCli(provider, args, /** @type {{ cwd?: string, timeout?: number }} */ { cwd, timeout = 60000 } = {}) {
  if (simulation.simulationOnly()) return e2eImportDeployments(args) || onboardingPush.e2eSetupGit(provider, args) || onboardingPush.e2ePlatformCli(args) || { ok: false, out: 'Simulation only: gh / glab are not called.' };
  const id = issues.PLATFORMS[provider]?.cli;
  const r = id ? await resolveCommandAsync(id) : null;
  if (!r) return { ok: false, out: `${id || provider} is not installed.` };
  return runTool(r.file, args, {}, { cwd, timeout });
}

const README = (name) => `# ${name}\n`;
const GITIGNORE = folderImport.NEW_PROJECT_GITIGNORE;

/** @typedef {{ ok: boolean, url?: string | null, error?: string }} RemoteAnswer */

/**
 * The onboarding of new projects: { start, status, analyze, retry } (the state is documented above).
 * git: projects.js's git (ls-remote and clone); cli(provider) → { installed, signedIn };
 * jobs: { facts, profile, projectMap }, each async ({ projectId, folder, facts }) => result; #74: profile also gets
 * oracle (the analysis was asked for: it may call the model), else it answers needsOracle: true when a model would;
 * slotsDir: the machine slots' folder (default: the machine's); pollMs: the slot's poll (default:
 * acquireSlot's); emit(event, state); #632: remote(provider, { name, folder }) → { ok, url?, error? } creates
 * a new project's private repository (default: gh / glab, machineRemote); #30: install(cmd, args, { cwd }) →
 * { code, output } runs the dependency install (default: deps-cache.js runCommand); #74: savedMap(project) →
 * { costUsd } | null, the project map an earlier process saved (default: none); #79: pushCheck(folder) → { ok, reason?,
 * fix?, setupGit? }, whether the clone can push (default: machinePushCheck); #98: folderLimitBytes, the largest folder
 * imported as a copy of its files (default: projects.FOLDER_IMPORT_LIMIT_BYTES). #599: readings, by id (default: by code).
 * #600: analyses { security, quality, map } → { attention } (default: none, no deep analysis), notify(notice, { projectId }),
 * deepRuns: the deep analyses running, shared by the onboardings of one service (default: its own); isOpen: whether
 * this onboarding's workspace is still the open one (default: always), else its deep analysis stops until it is again.
 * #721: log(line), the engine log's line when a restart cut the paid part (default: console.log).
 * #869: managerInstalled(manager) → whether a package manager is on this machine (default: its command on the PATH).
 * @param {{ projectsDir: string, reposDir: string, git?: typeof execGit, cli?: typeof machineCli, jobs: any, slotsDir?: string,
 *   emit?: (event: string, state: any) => void, pollMs?: number, remote?: (provider: string, spec: { name: string, folder: string }) => Promise<RemoteAnswer>,
 *   platformCli?: typeof machinePlatformCli, install?: typeof depsCache.runCommand, savedMap?: (project: any) => any,
 *   pushCheck?: typeof onboardingPush.machinePushCheck, folderLimitBytes?: number, readings?: Record<string, (input: { projectId: string, folder: string }) => Promise<any>>,
 *   analyses?: Record<string, (input: { projectId: string, folder: string }) => Promise<any>> | null, notify?: (notice: any, extra: { projectId: string }) => void, deepRuns?: Map<string, Set<Function>>, isOpen?: () => boolean,
 *   log?: (line: string) => void, managerInstalled?: (manager: string) => boolean }} options
 */
function createOnboarding({ projectsDir, reposDir, git = execGit, cli = machineCli, jobs, slotsDir, emit = () => {}, pollMs, remote = machineRemote, platformCli = machinePlatformCli, install = (cmd, args, opts) => depsCache.runCommand(cmd, args, opts), savedMap = () => null, pushCheck = onboardingPush.machinePushCheck, folderLimitBytes = projects.FOLDER_IMPORT_LIMIT_BYTES, readings = onboardingReadings.codeReadings(), analyses = null, notify = () => {}, deepRuns = new Map(), isOpen = () => true, log = (line) => console.log(line), managerInstalled = undefined }) {
  const states = new Map();
  // per project: { wanted (analyze was asked during the clone), asked (the paid part was started), facts (the
  // facts job's promise), free, paid (the running parts), resuming (#721: the paid part a restart cut, until it starts again), cli }
  const work = new Map();
  const workOf = (id) => { if (!work.has(id)) work.set(id, {}); return work.get(id); };
  const snapshot = (s) => JSON.parse(JSON.stringify(s));

  // no-op once the project's state is gone (the project was removed while a job ran); #198: quiet updates the state
  // without onboarding:changed (a finished project's push check: the wizard's tray would show it as just imported)
  function change(id, patch, jobPatch = {}, /** @type {{ quiet?: boolean }} */ { quiet = false } = {}) {
    const s = states.get(id);
    if (!s) return;
    Object.assign(s, patch);
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete s[k];
    for (const [job, value] of Object.entries(jobPatch)) s.jobs[job] = value;
    if (!quiet) emit('onboarding:changed', withWizard(snapshot(s), projectOf(id)));
  }

  // #741: a state with the wizard saved on the project's record (`wizard`), when it has one; #599: with `questions`
  function withWizard(snap, p) {
    const o = p?.onboarding;
    const checking = o && !o.finished && snap.status === 'ready' && snap.jobs.clone?.status === 'done';
    const tools = checking ? missingTools(p, snap.readings) : [];
    const readiness = tools.length ? { status: 'blocked', missingTools: tools } : {};
    return { ...onboardingReadings.withQuestions(snap), ...readiness, ...(o ? { wizard: { step: o.step, picks: o.picks || {}, finished: o.finished === true } } : {}) };
  }

  const projectOf = (id) => { try { return projects.readProject(projectsDir, id); } catch { return null; } }; // null once removed
  // #722: an import question gets its checkout from the project record, never from the prompt.
  const repositoryFor = (id) => {
    if (typeof id !== 'string' || id.includes(':')) return null;
    const p = projectOf(requireId(id, 'project id'));
    return p?.status === 'ready' && p.exists ? { folder: p.folder, repo: p.repo, platform: p.platform } : null;
  };
  const { askDocs, readingsOf, startReadings } = onboardingReadings.createReadings({ projectsDir, projects, readings, states, change, projectOf });
  // #721: what a restart does to the paid part (project-onboarding-restart.js); the deep analysis's map waits for it
  const restart = onboardingRestart.createRestart({ projectsDir, projects, states, work, workOf, change, startFree, startPaid, startReadings, skipPaid, paid: PAID, log });
  const deepAnalyses = analyses?.map ? { ...analyses, map: restart.afterPaid(analyses.map) } : analyses;
  const deep = deepAnalyses ? deepAnalysis.createDeep({ projectsDir, projects, analyses: deepAnalyses, states, change, projectOf, notify, live: deepRuns, isOpen }) : null;

  // an error outside the jobs (the project read, the clone's wait): the state is dropped when the project
  // was removed, else it ends failed with the error as its reason
  function stopped(id, e) {
    if (!projectOf(id)) { states.delete(id); work.delete(id); return; }
    change(id, { status: 'failed', code: undefined, reason: `The onboarding stopped: ${String(e?.message || e)}` });
  }

  // #74: what an analysis cost, the interview's or the project map's, when its record says it
  function costPart(result) {
    const cost = result?.costUsd ?? result?.cost_usd;
    return Number.isFinite(cost) ? { costUsd: cost } : {};
  }

  // #140: the project's analysis log (project-onboarding-log.js)
  const { cloneStarted, cloneStep, endJob, holdClone, logPathOf, resetLog, startLine, started, toolLine, waitLine } = createOnboardingLog({ projectsDir, jobOf: (id, name) => states.get(id)?.jobs?.[name], change });

  // a job of the chain: running (with the machine slot when `heavy`), then done or failed → its result, or null;
  // input() is read inside, so a removed project fails the job instead of escaping
  async function runJob(id, name, input, { heavy = false } = {}) {
    let slot = null;
    try {
      if (heavy) slot = await slots.acquireSlot(SLOT, { dir: slotsDir, pollMs, holder: `onboarding ${id} (${name})`, inherit: '' });
      change(id, {}, { [name]: { status: 'running', ...started() } });
      const given = input();
      startLine(id, name); // #140
      const result = await jobs[name]({ ...given, onItem: toolLine(id, name) });
      if (result?.refused) throw Object.assign(new Error(result.refused.text || String(result.refused.reason || result.refused)), { refused: true });
      // #725: a profile job without a profile failed (its Retry runs it again)
      if (name === 'profile' && !result?.profile) throw Object.assign(new Error('The ways of working analysis answered no profile.'), { noProfile: true });
      // #630: the profile job keeps its profile, for the wizard's step 3 (jobs.profile.profile); #738: its mode
      // follows the fork choice (no push access: an external contribution)
      // #105: a local folder's mode follows its remote (withRemoteMode)
      const profile = result?.profile ? withTypes(withForkMode(withRemoteMode(result.profile, projectOf(id)), states.get(id)?.fork)) : null;
      // #74: git's profile, the rest of it paid: it waits for the analysis (startPaid)
      if (result?.needsOracle) {
        waitLine(id, name);
        change(id, {}, { [name]: { status: 'waiting', profile } });
        return { result };
      }
      // #781: simulated: no model turn, the wizard's Oracle line reads "not needed" after a restart too
      endJob(id, name, { status: 'done', ...(profile ? { profile } : {}), ...(result?.simulated ? { simulated: true } : {}), ...costPart(result) });
      return { result };
    } catch (e) {
      // #725: the full error (the wizard's tooltip) and its short reason
      endJob(id, name, { status: 'failed', error: String(e?.message || e), ...failureOf(e) });
      return null;
    } finally {
      slot?.release();
    }
  }

  const inputOf = (id) => ({ projectId: id, folder: projects.readProject(projectsDir, id).folder });

  // the profile job; #74: the Oracle only once the analysis was asked for
  const runProfile = (id, facts) => runJob(id, 'profile', () => ({ ...inputOf(id), facts: facts?.result ?? null, oracle: !!workOf(id).asked }));

  // the free part: the facts, then the profile (#74: `profile` false: only the facts, a profile kept is not paid twice)
  function startFree(id, { profile = true } = {}) {
    startReadings(id); // #599: the readings by code first (those not done nor running), each on its own
    const w = workOf(id);
    w.facts = runJob(id, 'facts', () => inputOf(id));
    w.free = w.facts.then((facts) => (profile ? runProfile(id, facts) : null))
      .finally(() => { w.free = null; });
  }

  // #74: the Oracle's turn on a profile git left open (or a profile failed before the analysis was asked for),
  // after the free part; a turn that failed in the free part (a Retry) is not asked again: one paid try per click
  async function completeProfile(id, facts) {
    const w = workOf(id);
    const job = () => states.get(id)?.jobs?.profile;
    const again = !w.free && job()?.status === 'failed';
    await w.free;
    const waits = job()?.status === 'waiting' && !!job().profile; // git's profile, its open fields waiting
    if (waits || again) await runProfile(id, facts);
  }

  // the paid part: the project map once the facts are known (#730: no ranking after it) and, beside it, the profile's
  // Oracle turn (#74); analyzed once all ended.
  // #725: only the jobs not done run (a done project map is not paid twice), and a failed job is a state of
  // the analysis: the onboarding ends analyzed with it, never back to ready
  function startPaid(id) {
    const w = workOf(id);
    w.wanted = false;
    if (skipPaid(projectOf(id))) { change(id, { wanted: undefined }); return; }
    w.asked = true;
    const s0 = states.get(id);
    const done = (job) => s0?.jobs?.[job]?.status === 'done';
    const todo = Object.fromEntries(PAID.filter((job) => !done(job)).map((job) => [job, { status: 'waiting' }]));
    change(id, { status: 'analyzing', wanted: undefined }, todo);
    restart.keep(id, 'analyzing'); // #721: a restart from here on resumes it
    askDocs(id); // #582 + #74: the docs reading's AI turn, only now that the analysis is asked for
    w.paid = (async () => {
      const facts = await w.facts;
      const input = () => ({ ...inputOf(id), facts: facts?.result ?? null });
      const profile = completeProfile(id, facts);
      const map = done('projectMap') ? { result: w.map ?? null } : await runJob(id, 'projectMap', input, { heavy: true });
      if (map) w.map = map.result;
      await profile;
      await w.free; // a profile retried meanwhile
      if (states.get(id)) change(id, { status: 'analyzed' });
    })().catch((e) => stopped(id, e)).finally(() => { w.paid = null; restart.ended(id, w); });
  }

  // gh / glab for the repository's provider (none for another host)
  function checkCli(id, repo) {
    const provider = providerOf(repo);
    const w = workOf(id);
    if (!provider) { change(id, { cli: null }); w.cli = Promise.resolve(); return w.cli; }
    change(id, { cli: { provider, status: 'checking' } });
    w.cli = cliOf(provider).then((c) => change(id, { cli: c }));
    return w.cli;
  }

  // the state of gh / glab for a provider (a failed lookup counts as not found)
  function cliOf(provider) {
    return Promise.resolve().then(() => cli(provider)).then((found) => cliState(provider, found), () => cliState(provider, null));
  }

  // #107: gh / glab for a refused import's provider (no project to follow: checked once, answered with the refusal)
  function refusedCli(repo) {
    const provider = providerOf(repo);
    return provider ? cliOf(provider) : Promise.resolve(null);
  }

  // waits for the clone (and the CLI check), then ready with the free part, or failed with the clone's reason
  async function follow(id) {
    try {
      await e2eCloneWait();
      await projects.cloneJob(projectsDir, id);
      await workOf(id).cli;
      const p = projects.readProject(projectsDir, id);
      if (p.status !== 'ready') {
        endJob(id, 'clone', { status: 'failed', error: p.cloneError || null }, { status: 'failed', code: 'clone-failed', reason: `The clone failed: ${p.cloneError || 'no reason was given.'}` });
        return;
      }
      // #198: the transport the clone used and why (projects.js cloneTransport; simulated under CRAFTORIO_E2E_GIT_SSH)
      const transport = onboardingPush.transportOf(p);
      endJob(id, 'clone', { status: 'done' }, { status: 'ready', code: undefined, reason: undefined, deps: depsOf(p), ...(transport ? { transport } : {}) });
      checkPush(id).catch(() => {});
      startFree(id);
      if (workOf(id).wanted) startPaid(id);
    } catch (e) {
      stopped(id, e);
    }
  }

  // #30: { status: 'missing', manager, lockfile, folder, command } for a clone with a package.json and no installed
  // dependencies (#773: npm with or without a lockfile, pnpm, yarn and bun by theirs: depsCache.missingPackageDeps),
  // else undefined (not a Node project, installed); `folder` the project's copy the install runs in; the command
  // follows the project's setting (#472)
  function depsOf(p) {
    const d = p?.folder ? depsCache.missingPackageDeps(p.folder, managerInstalled ? { installed: managerInstalled } : undefined) : null;
    if (!d) return undefined;
    const command = depsCache.dependencyInstallCommand(d.manager, { lockfile: d.lockfile, ignoreScripts: p.ignoreInstallScripts !== false });
    return { status: 'missing', manager: d.manager, lockfile: d.lockfile, folder: p.folder, command, ...(d.skipped ? { skipped: d.skipped } : {}) };
  }

  // #30: runs the offered install in the clone → the state; never rejects (a failed install is deps.status failed)
  async function installDeps(projectId) {
    // throws for a project without an onboarding; restores the state of an earlier process
    status(projectId);
    const p = projectOf(projectId);
    const deps = states.get(projectId)?.deps;
    if (!p || !deps || deps.status === 'installing' || deps.status === 'installed') return status(projectId);
    const [cmd, ...args] = deps.command.split(' ');
    change(projectId, { deps: { ...deps, status: 'installing', reason: undefined, fallback: undefined, outOfSync: undefined } });
    const guarded = (/** @type {string} */ c, /** @type {string[]} */ a, /** @type {any} */ o) => Promise.resolve().then(() => install(c, a, o)).catch((e) => ({ code: null, output: String(e?.message || e) }));
    const r = await depsCache.installWithFallback(guarded, { manager: cmd, args, lockfile: deps.lockfile }, { cwd: p.folder });
    const tried = r?.fallback ? { fallback: r.fallback, outOfSync: oneLine(r.outOfSync || '', 160) } : {};
    const why = r?.reason || `${r?.fallback || deps.command} exited with code ${r?.code}`;
    noteInstall(projectsDir, p, projects.importSubject(projectId), r, deps.command, why, { wasFailed: deps.status === 'failed', current: projectOf(projectId) });
    change(projectId, { deps: { ...deps, ...tried, ...(r?.code === 0 ? { status: 'installed', reason: undefined } : { status: 'failed', reason: oneLine(why, 160) }) } });
    return status(projectId);
  }

  function cloning(id) {
    const waiting = Object.fromEntries(JOBS.map((j) => [j, { status: 'waiting' }]));
    change(id, { status: 'cloning', code: undefined, reason: undefined }, { ...waiting, clone: { status: 'running', ...started() } });
    // #140: its start line, then the commands the clone job ran (projects.js startClone's onStep)
    cloneStarted(id);
    follow(id);
  }

  /**
   * Checks the access, creates the project and starts its clone; never waits for the clone. #741: the
   * repository of an existing project creates nothing: its onboarding not finished resumes (that project's
   * state, with its wizard), else { exists: true, finished: true, projectId } (the wizard offers to open it).
   */
  async function start(/** @type {{ name?: string, repo?: string }} */ { name, repo } = {}) {
    if (typeof name !== 'string' || !name.trim()) throw clientError('The project name is missing.');
    if (typeof repo !== 'string' || !repo.trim()) throw clientError('The repository URL is missing.');
    // #105: a folder imported before is found by its source (its repo is the folder's remote)
    const existing = projects.listProjects(projectsDir).find((x) => !x.error && (sameRepo(x.repo, repo) || sameRepo(x.source, repo)));
    if (existing) {
      if (!existing.onboarding || existing.onboarding.finished) return { exists: true, finished: true, projectId: existing.id };
      return status(existing.id);
    }
    // #98: a plain folder (or a repository without a commit) is copied, never checked as a clone (refused when too large)
    const plan = await folderImport.planFolderImport(repo, { git, limit: folderLimitBytes });
    if (plan?.refused) return refusedImport(plan.refused);
    const access = plan ? null : await projects.checkAccess(repo, { git: e2eAccessGit(repo) || git });
    // #107: a repository that cannot be imported creates nothing; the wizard words the cause. #640: a
    // folder of repos/ that already is its clone still imports (offline too)
    if (access && access.status !== 'reachable' && !cloneFolder(repo, reposDir).existing) return refusedImport(access, await refusedCli(repo));
    const p = await projects.createProject(projectsDir, { name, repo }, { git: e2eCloneGit(repo, git), reposDir, fromFiles: !!plan, onStep: cloneStep });
    projects.updateProject(projectsDir, p.id, { onboarding: { step: 'repository', picks: {}, finished: false } });
    // #140: a new analysis log (a project removed then imported again under the same id starts an empty one)
    resetLog(p.id);
    states.set(p.id, { projectId: p.id, status: 'cloning', jobs: Object.fromEntries(JOBS.map((j) => [j, { status: 'waiting' }])), readings: readingsOf(null), cli: null, logPath: logPathOf(p.id) });
    // A folder can have a hosted origin, but its local flow does not need push permission on the platform.
    await readRepoInfo(p.id, p.repo || repo, { readAccess: !p.source || e2eNoPush() });
    checkCli(p.id, p.repo);
    cloning(p.id);
    return status(p.id);
  }

  // One repository lookup supplies both push permission and a hosted fork's parent, even if the clone has only origin.
  async function readRepoInfo(id, repo, { readAccess }) {
    const info = await onboardingPush.repositoryImportInfo(repo, platformCli, { readAccess });
    if (!info) return;
    const { name, upstream, push } = info;
    const patch = { ...(upstream ? { importUpstream: upstream } : {}), ...(typeof push === 'boolean' ? { pushAccess: push } : {}) };
    let p = projectOf(id);
    if (!p) return;
    if (Object.keys(patch).length) {
      try { p = projects.updateProject(projectsDir, id, patch); } catch { return; }
    }
    const fork = onboardingPush.importForkOffer(p, name);
    if (fork || typeof push === 'boolean') change(id, { ...(typeof push === 'boolean' ? { access: { push } } : {}), ...(fork ? { fork } : {}) });
  }

  // #738: the profile with the mode of the fork choice: fork while suggested or made, local once declined
  function withForkMode(profile, fork) {
    if (!fork) return profile;
    return { ...profile, mode: fork.status === 'declined' ? 'local' : 'fork' };
  }

  // #105: a folder imported from this computer (a source) follows its git: with no remote it has no pull request
  // to open (local mode), with a remote (its real repository) it opens pull requests there (remote mode)
  function withRemoteMode(profile, project) {
    if (project?.importUpstream) return { ...profile, mode: 'fork' };
    if (!project?.source) return profile;
    return { ...profile, mode: project.repo ? profile.mode || 'remote' : 'local' };
  }

  // #738: the fork's state, and the profile job's mode with it when the profile is there
  function forkChange(id, fork) {
    const s = states.get(id);
    const job = s?.jobs?.profile;
    change(id, { fork }, job?.profile ? { profile: { ...job, profile: withTypes(withForkMode(job.profile, fork)) } } : {});
  }

  function forkable(projectId) {
    const s = states.get(projectId);
    if (!s) throw clientError(`No onboarding runs for the project ${projectId}.`);
    if (!s.fork) throw clientError(`The project ${projectId} needs no fork: you can push to its repository.`);
    return s;
  }

  // #738: the owner's fork of `name` → { status: 'reused' | 'created', url }, through the repository's
  // platform adapter (gh / glab; the E2E hook's gh on another host): the signed-in account (userCommand), its
  // repository of the same name reused when it is a fork of that one (isForkOf), else forkCommand (it never
  // sets remotes: fork() does it with git); the new fork's URL from its output, else read again. Or throws.
  async function makeFork(name, repo, platformId) {
    const platform = Platforms.projectPlatform({ repo, platform: platformId }) || (e2eNoPush() ? Platforms.platformOrDefault() : null);
    if (!platform) throw new Error('The repository hosting platform could not be determined.');
    const host = Platforms.parseRepoUrl(repo)?.host || platform.host;
    const run = (command) => platformCli(platform.id, command.args, {});
    const user = platform.parseUser(onboardingPush.jsonOf(await run(platform.userCommand(host))));
    if (!user) throw new Error(`${platform.cli} did not say which account is signed in (${platform.cli} auth login).`);
    const mine = `${user}/${name.split('/').pop()}`;
    const read = async () => onboardingPush.jsonOf(await run(platform.repoInfoCommand(mine, host)));
    const urlOf = (info, out) => String(platform.parseForkUrl(out) || platform.repoWebUrl(info, host) || `https://${host}/${mine}`).replace(/\.git$/, '');
    const found = await read();
    if (platform.isForkOf(found, name)) {
      if (platform.parsePush(found) === false) throw new Error('You need push permission on your fork before you can use it.');
      return { status: 'reused', url: urlOf(found) };
    }
    const made = await run(platform.forkCommand(name, host));
    if (!made?.ok) throw new Error(String(made?.out || `${platform.cli} repo fork failed.`).trim());
    const url = platform.parseForkUrl(made.out) ? urlOf(null, made.out) : urlOf(await read());
    return { status: 'created', url };
  }

  /**
   * #738 "Create a fork": the owner's fork (reused when it exists), then in the project's clone origin = the
   * fork and upstream = the original; the project keeps fork: { url, upstream }. A failure leaves the
   * suggestion with its reason (fork: { status: 'failed' }), so the owner can try again or work locally.
   * #126: the fork is made (or reused) at once, while the clone goes on, and its state shown; only the remotes
   * wait for the clone. With the clone still running fork() answers at once (the remotes follow in the
   * background, a failure there is fork: failed too); with the clone done it answers once they are set.
   */
  async function fork(projectId) {
    const offer = forkable(projectId).fork;
    const p = projects.readProject(projectsDir, projectId);
    const repo = p.importUpstream || p.repo;
    const name = offer.repo || onboardingPush.ownerRepoOf(repo);
    const failed = (e) => forkChange(projectId, { ...offer, status: 'failed', repo: name, reason: String(e?.message || e) });
    let made;
    try {
      made = await makeFork(name, repo, p.platform);
    } catch (e) {
      failed(e);
      return status(projectId);
    }
    forkChange(projectId, made);
    const job = projects.cloneJob(projectsDir, projectId);
    const remotes = forkRemotes(projectId, made, repo).catch(failed);
    if (!job) await remotes;
    return status(projectId);
  }

  // #126: once the clone is done, origin = the fork and upstream = the original in it; the project keeps
  // fork: { url, upstream } only then (follow()'s push check at the clone's end must still read the original)
  async function forkRemotes(projectId, made, upstream) {
    await projects.cloneJob(projectsDir, projectId);
    const p = projects.readProject(projectsDir, projectId);
    const remotes = String(await git(['remote'], p.folder)).split(/\s+/).filter(Boolean);
    const origin = await onboardingPush.forkRemoteOf(made.url, p.repo, { run: git });
    if (origin.transport) cloneStep(projectId, `fork origin: ${origin.transport === 'ssh' ? 'SSH' : 'HTTPS'} (${origin.reason})`);
    await git(['remote', 'set-url', 'origin', origin.url], p.folder);
    await git(['remote', remotes.includes('upstream') ? 'set-url' : 'add', 'upstream', upstream], p.folder);
    projects.updateProject(projectsDir, projectId, { fork: { url: made.url, upstream } });
    // #79: the fork is the new origin: checked like an import (never a silent clone that cannot push)
    await checkPush(projectId).catch(() => {});
  }

  /** #738 "Work locally": no fork, origin stays the original, the profile's mode is local (no pull request). */
  async function workLocally(projectId) {
    forkable(projectId);
    const p = projects.readProject(projectsDir, projectId);
    projects.updateProject(projectsDir, projectId, { onboarding: { ...p.onboarding, forkChoice: 'declined' } });
    forkChange(projectId, { status: 'declined' });
    return status(projectId);
  }

  /**
   * The project's state, as the last onboarding:changed pushed it, with #741's wizard: { step, picks, finished }
   * (the project's record). A project removed drops its state; an onboarding of an earlier process (the app
   * restarted) is read back from the record (restore).
   */
  function status(projectId) {
    const p = projectOf(projectId);
    if (!p) { states.delete(projectId); work.delete(projectId); forgetInstall(projectsDir, projectId); }
    else if (!states.has(projectId) && p.onboarding) restore(p);
    const s = states.get(projectId);
    if (!s) throw clientError(`No onboarding runs for the project ${projectId}.`);
    return withWizard(snapshot(s), p);
  }

  // #741: the state of an onboarding this process did not start: its clone as the record says, the free part
  // run again once the clone is ready (the facts and the profile the wizard's step 3 reads); #74: a project map already
  // saved is done, with what it cost. #198: the clone's transport as the record says, and the push check again (an
  // origin that cannot push while SSH can: the project page's Switch to SSH)
  function restore(p) {
    const waiting = Object.fromEntries(JOBS.map((j) => [j, { status: 'waiting' }]));
    const ready = p.status === 'ready';
    // #30: the dependencies still missing after a restart (the project page's Next steps reads them)
    const deps = ready ? depsOf(p) : undefined;
    const map = ready ? savedMap(p) : null;
    const transport = ready ? onboardingPush.transportOf(p) : null;
    // #198: the push permission the onboarding saved (readPush): checkPush skips a repository without push and no fork
    const access = typeof p.pushAccess === 'boolean' ? { push: p.pushAccess } : null;
    const fork = !p.fork && p.onboarding.forkChoice === 'declined' ? { status: 'declined' } : onboardingPush.importForkOffer(p);
    states.set(p.id, { projectId: p.id, name: p.name, status: ready ? 'ready' : 'failed', jobs: { ...waiting, ...(map ? { projectMap: { status: 'done', ...costPart(map) } } : {}), clone: { status: ready ? 'done' : 'failed' } }, readings: readingsOf(p), cli: null, logPath: logPathOf(p.id), ...(deps ? { deps } : {}), ...(transport ? { transport } : {}), ...(access ? { access } : {}), ...(fork ? { fork } : {}), ...(deep && p.deepAnalysis ? { deep: deep.deepOf(p) } : {}), ...(ready ? {} :{ code: 'clone-failed', reason: `The clone failed: ${p.cloneError || 'no reason was given.'}` }) });
    // #599: a finished project reads by code what it has not read yet (no question waits for nothing); #721: the paid
    // part a restart cut goes on (restart.goOn)
    if (ready) { checkPush(p.id).catch(() => {}); restart.goOn(p); }
    if (ready && deep) deep.resumeDeep(p); // #600: a deep analysis cut by the restart goes on, an ended one does not
  }

  // #741: the wizard's state saved with the project (its step, the picks, finished kept); #606: SAVED_STEPS has the import's;
  // #607: a project of today (no onboarding) that goes through the import's questions stays active all along
  function saveWizard(projectId, /** @type {{ step?: string, picks?: any }} */ { step, picks } = {}) {
    if (!OnboardingModel.SAVED_STEPS.includes(String(step))) throw clientError(`The wizard step must be one of: ${OnboardingModel.SAVED_STEPS.join(', ')}.`);
    const p = projectOf(projectId);
    if (!p) throw clientError(`No onboarding runs for the project ${projectId}.`);
    if (!p.onboarding) projects.keepActive(projectsDir, projectId);
    projects.updateProject(projectsDir, projectId, { onboarding: { ...p.onboarding, step, picks: picks && typeof picks === 'object' ? picks : {}, finished: p.onboarding?.finished === true } });
    return status(projectId);
  }

  /** #140: the end of the project's analysis log → { text, size } ('' before anything is written); its path is the project's own. */
  function readLog(projectId, bytes) {
    status(projectId); // a client error for a project without an onboarding
    return logTail(logPathOf(projectId), bytes);
  }

  /** #741: Finish: the onboarding is finished (the Projects card no longer offers Continue). */
  function finish(projectId) {
    const p = projectOf(projectId);
    if (!p) throw clientError(`No onboarding runs for the project ${projectId}.`);
    const missing = p.onboarding && !p.onboarding.finished && status(projectId).jobs.clone?.status === 'done' && missingToolsError(p, states.get(projectId)?.readings);
    if (missing) throw clientError(missing);
    if (p.repo && !p.fork && p.runDefaults?.mode === 'fork') {
      if (!onboardingPush.canAdoptFork(p)) throw clientError('Create or reuse your own fork before activating this project in Fork + PR mode.');
      const projectWork = workOf(projectId);
      return projectWork.finish ||= adoptedFork(p).then(() => markFinished(p)).finally(() => { delete projectWork.finish; });
    }
    return markFinished(p);
  }

  // A folder import keeps its local origin until the person confirms Fork + PR.
  async function adoptedFork(p) {
    const fork = await onboardingPush.adoptForkRemotes(p, git);
    if (fork) projects.updateProject(projectsDir, p.id, { fork });
  }

  function markFinished(p) {
    const projectId = p.id;
    projects.updateProject(projectsDir, projectId, { importUpstream: null, onboarding: { ...p.onboarding, step: p.onboarding?.step || 'review', picks: p.onboarding?.picks || {}, finished: true } });
    if (deep && !p.onboarding?.finished && !skipPaid(p) && !status(projectId).deep) deep.startDeep(projectId); // #600: in the background, once
    return status(projectId);
  }

  // #600: deepAnalysis (again, nothing while one runs) and changed (CHANGED_A_LOT commits since) of an activated project
  function deepCall(projectId, call) {
    if (!status(projectId).wizard?.finished) throw clientError(`The project ${projectId} is not activated yet: its analysis starts when it is.`);
    if (!deep) throw clientError('The deep analysis is not available here.');
    call(deep);
    return status(projectId);
  }

  // #600: at the workspace's opening, the deep analyses a restart cut go on, and the projects that changed a lot run again;
  // #721: so does the import's paid part a restart cut (restored, which resumes it), without waiting to be asked
  async function wakeDeep() {
    const list = projects.listProjects(projectsDir);
    restart.wakeCut(list, status);
    return deep?.wake(list, status);
  }

  /** Asks for the paid part: runs it now on a ready project, else once the clone is ready. */
  async function analyze(projectId) {
    e2eAnalyzeRefuse();
    const s = states.get(projectId);
    if (!s) throw clientError(`No onboarding runs for the project ${projectId}.`);
    if (s.status !== 'cloning' && skipPaid(projectOf(projectId))) return status(projectId);
    const w = workOf(projectId);
    if (w.paid) return status(projectId);
    if (s.status === 'ready' || s.status === 'analyzed') startPaid(projectId);
    else {
      w.wanted = true;
      change(projectId, { wanted: true });
    }
    return status(projectId);
  }

  /** Runs again what failed: the clone, or the failed jobs; checks gh / glab again. */
  async function retry(projectId) {
    const s = states.get(projectId);
    if (!s) throw clientError(`No onboarding runs for the project ${projectId}.`);
    const p = projects.readProject(projectsDir, projectId);
    const w = workOf(projectId);
    checkCli(projectId, p.repo);
    if (s.status === 'failed') {
      // a project already cloned (its folder was kept) goes on without the access check and the clone
      // (#107: a refused access check never made a project, so there is no access check to run again)
      // #140: its commands held until the clone's start line
      holdClone(projectId);
      if (p.status !== 'ready') await projects.retryClone(projectsDir, projectId, { git, onStep: cloneStep });
      cloning(projectId);
    } else if (['ready', 'analyzing', 'analyzed'].includes(s.status)) {
      // #725: each part on its own: a failed profile runs again while the paid part still runs, and the
      // reverse; a part still running is left alone. A profile job done without a valid profile (the wizard's
      // column says the analysis failed) runs again too, unless the profile is a new project's answers (#632)
      const failed = (job) => s.jobs[job].status === 'failed';
      const profileDone = s.jobs.profile.status === 'done';
      const answersProfile = s.jobs.facts.status === 'skipped';
      const noProfile = profileDone && !answersProfile
        && OnboardingModel.workflowsColumnState({ mode: 'analyze', profileJob: s.jobs.profile }) === 'failed';
      const keep = s.jobs.profile.status === 'running' || (profileDone && !noProfile);
      if (!w.free && (failed('facts') || failed('profile') || noProfile)) startFree(projectId, { profile: !keep });
      if (!w.paid && PAID.some(failed)) startPaid(projectId);
    }
    return status(projectId);
  }

  // #632: the answers of the questions, each among its values (onboarding-model.js CREATE_ANSWERS); #57: kind too
  function cleanAnswers(answers) {
    const a = { ...OnboardingModel.CREATE_DEFAULTS, ...(answers && typeof answers === 'object' ? answers : {}) };
    for (const [k, values] of Object.entries(OnboardingModel.CREATE_ANSWERS)) {
      if (!values.includes(a[k])) throw clientError(`The answer ${k} must be one of: ${values.join(', ')}.`);
    }
    return { mode: a.mode, ci: a.ci, release: a.release, kind: a.kind };
  }

  // #632: the local repository of a new project: git init on main, README.md and .gitignore in a first commit
  // (starts 'readme') or nothing more ('empty')
  async function initRepository(folder, name, starts) {
    await folderImport.initOnMain(folder, { git });
    if (starts !== 'readme') return;
    fs.writeFileSync(path.join(folder, 'README.md'), README(name));
    fs.writeFileSync(path.join(folder, '.gitignore'), GITIGNORE);
    await git(['add', 'README.md', '.gitignore'], folder);
    await folderImport.commitAsIdentity(folder, ['-m', 'chore: initial commit'], { git });
  }

  /**
   * #632 (spec R4): creates a new project, #99: its repository in <reposDir>/<slug> like an import (an empty or
   * new folder; a non-empty one, an imported clone of that name, is refused before anything is written), its
   * record in <projectsDir>/<slug>.json: its local
   * repository (initRepository); then, only when asked and its CLI is signed in, its private remote. Nothing
   * is cloned and no facts are read (an empty repository); the state is ready at once, with the answers as
   * its profile, and is pushed before the remote is asked. A failed local repository removes the project; a
   * remote that fails leaves the local project.
   */
  async function create(/** @type {{ name?: string, starts?: string, remote?: { provider?: string } | null, answers?: any }} */ { name, starts = 'readme', remote: wanted = null, answers } = {}) {
    if (typeof name !== 'string' || !name.trim()) throw clientError('The project name is missing.');
    if (!['readme', 'empty'].includes(starts)) throw clientError('The project starts with readme or empty.');
    const provider = wanted?.provider || null;
    if (provider && !Platforms.findPlatform(provider)?.cli) throw clientError(`No CLI creates repositories on ${provider}.`);
    const profile = withTypes({ ...cleanAnswers(answers), tests: 'unit' });
    // #57: the kind answered is the owner's pick, saved on the project (runDefaultsWith reads it first)
    const p = await projects.createProject(projectsDir, { name, kind: profile.kind }, { git, reposDir, fresh: true }).catch((e) => { throw clientError(String(e?.message || e)); });
    projects.updateProject(projectsDir, p.id, { onboarding: { step: 'repository', picks: {}, finished: false } });
    const folder = p.folder;
    try {
      await initRepository(folder, p.name, starts);
    } catch (e) {
      projects.removeProject(projectsDir, p.id);
      fs.rmSync(folder, { recursive: true, force: true });
      throw clientError(`The repository of ${p.name} could not be created: ${String(e?.message || e)}`);
    }
    const waiting = Object.fromEntries(JOBS.map((j) => [j, { status: 'waiting' }]));
    const jobs = {
      ...waiting,
      clone: { status: 'skipped' },
      facts: { status: 'skipped' },
      profile: { status: 'done', profile },
    };
    states.set(p.id, { projectId: p.id, name: p.name, status: 'ready', jobs, readings: onboardingReadings.skippedReadings(), cli: null });
    change(p.id, {});
    if (provider) {
      const found = await Promise.resolve().then(() => cli(provider)).catch(() => null);
      const c = cliState(provider, found);
      if (c.status !== 'ok') {
        change(p.id, { remote: { provider, status: c.status, reason: remoteReason(provider, c.status) } });
      } else {
        change(p.id, { remote: { provider, status: 'creating' } });
        /** @type {RemoteAnswer} */
        const out = await Promise.resolve().then(() => remote(provider, { name: p.id, folder })).catch((e) => ({ ok: false, error: String(e?.message || e) }));
        if (out?.url) projects.updateProject(projectsDir, p.id, { repo: out.url });
        change(p.id, { remote: out?.ok ? { provider, status: 'created', url: out.url } : { provider, status: 'failed', reason: String(out?.error || 'The repository was not created.'), ...(out?.url ? { url: out.url } : {}) } });
      }
    }
    return status(p.id);
  }

  // #79: whether the clone can push (workspace.js checkPushAccess), once it is ready: pushCheck: { status: checking |
  // ok | failed | fixing, ok?, reason?, fix?, fixKey?, fixParams?, setupGit? } (#110: fixKey/fixParams, the fix line's
  // catalog key, so the wizard shows it in the interface language). Not checked without push permission until a fork is
  // made (the fork notice says it) nor for a local path; a simulated run checks only under its E2E hook
  // (CRAFTORIO_E2E_GIT_PUSH). Never fails the import. #198: switchToSsh: { url } when origin cannot push over HTTPS
  // while its SSH URL can (checkPushAccess), the push warning's "Switch to SSH" button (switchToSsh). A finished
  // onboarding's check is quiet (no onboarding:changed: the project page reads onboardingStatus while it checks).
  async function checkPush(id) {
    const s = states.get(id);
    const p = projectOf(id);
    if (!s || !p?.folder || (!p.fork && !onboardingPush.canAdoptFork(p))) return;
    // #105: a folder's clone pushes to the folder (its source), never to its remote
    if (simulation.e2eGitPush() === null && (simulation.simulationOnly() || !isGitUrl(p.repo) || p.source)) return;
    const quiet = { quiet: p.onboarding?.finished === true };
    change(id, { pushCheck: { status: 'checking' } }, {}, quiet);
    /** @type {{ ok: boolean, reason?: string, fix?: string, fixKey?: string, fixParams?: object, setupGit?: { platform: string, command: string }, switchToSsh?: { url: string } }} */
    const r = await Promise.resolve().then(() => pushCheck(p.folder)).catch((e) => ({ ok: false, reason: String(e?.message || e) }));
    change(id, { pushCheck: r.ok ? { status: 'ok', ok: true } : { status: 'failed', ok: false, reason: oneLine(String(r.reason || ''), 300), fix: r.fix || null, ...(r.fixKey ? { fixKey: r.fixKey, fixParams: r.fixParams || {} } : {}), ...(r.setupGit ? { setupGit: r.setupGit } : {}), ...(r.switchToSsh?.url ? { switchToSsh: { url: String(r.switchToSsh.url) } } : {}) } }, {}, quiet);
  }

  /** #198: the push warning's "Switch to SSH": sets origin to the SSH URL the check found working (`git remote
   * set-url origin`), then checks again; refused when the check offered no switch. */
  async function switchToSsh(projectId) {
    status(projectId);
    const check = states.get(projectId)?.pushCheck;
    const url = check?.ok === false ? check.switchToSsh?.url : null;
    if (!url) throw clientError(`The project ${projectId} has no SSH URL to switch to.`);
    const p = projectOf(projectId);
    const quiet = { quiet: p?.onboarding?.finished === true };
    change(projectId, { pushCheck: { ...check, status: 'fixing' } }, {}, quiet);
    try {
      // a simulated switch (CRAFTORIO_E2E_GIT_SSH) leaves the scratch clone's origin as it is
      if (!onboardingPush.e2eSwitchToSsh()) await git(['remote', 'set-url', 'origin', url], p.folder);
    } catch (e) {
      change(projectId, { pushCheck: { ...check, status: 'failed', reason: oneLine(`git remote set-url failed: ${String(e?.message || e)}`, 300) } }, {}, quiet);
      return status(projectId);
    }
    await checkPush(projectId);
    return status(projectId);
  }

  /** #79: the push warning's button: runs the platform CLI's setup-git (when the check named it), then checks again. */
  async function setupGit(projectId) {
    status(projectId);
    const check = states.get(projectId)?.pushCheck;
    if (!check || check.ok !== false) throw clientError(`The project ${projectId} can push: nothing to set up.`);
    const platform = check.setupGit ? Platforms.findPlatform(check.setupGit.platform) : null;
    const command = platform?.setupGitCommand?.();
    if (platform && command) {
      change(projectId, { pushCheck: { ...check, status: 'fixing' } });
      const answer = await Promise.resolve().then(() => platformCli(platform.id, command.args, {})).catch((e) => ({ ok: false, out: String(e?.message || e) }));
      if (!answer?.ok) {
        change(projectId, { pushCheck: { ...check, status: 'failed', reason: oneLine(`${check.setupGit.command} failed: ${String(answer?.out || 'no reason was given.')}`, 300) } });
        return status(projectId);
      }
    }
    await checkPush(projectId);
    return status(projectId);
  }

  return { analyze, changed: (id, o) => deepCall(id, (d) => d.changed(id, o || {})), create, deepAnalysis: (id) => deepCall(id, (d) => d.deepAnalysis(id)), finish, fork, installDeps, readLog, repositoryFor, retry, saveWizard, setupGit, start, status, switchToSsh, wakeDeep, workLocally };
}

module.exports = (ctx) => {
  let current = null;
  const deepRuns = new Map(); // #600: kept across the workspace's openings, so one opened again never analyses twice

  // one onboarding per open workspace, with the real jobs
  function onboarding() {
    const ws = ctx.ws;
    if (current?.ws === ws) return current.ob;
    const archRoot = path.join(ws.root, 'architecture');
    // #731: a plan already drawn for a project whose Oracle report then failed: its Retry reuses it (and its
    // cost) instead of paying the cartographer again; dropped once the report is saved
    const drawn = new Map();
    const jobs = {
      facts: ({ projectId, folder }) => projectMap.mapFacts({ folder, archRoot, projectId }),
      // { refused } (an interview already running, the Oracle's budget) fails the job, so Retry runs it again
      // #74: the free read until the analysis is asked for
      // #140: onItem writes the Oracle's tool calls to the analysis log
      profile: ({ projectId, oracle, onItem }) => ctx.workflowInterview({ projectId, free: !oracle, onItem }),
      // #731: the city plan first (the cartographer's turn, validated and saved), then the Oracle's report with
      // both turns' cost: a refused plan never pays the Oracle; after a saved plan and a failed report,
      // Retry runs only the report.
      // #730: the report's findings stay findings (the review and the Health tab file them as issues on a click)
      projectMap: async ({ projectId, folder, onItem }) => {
        e2eCityPlan();
        const mock = simulation.simulationOnly();
        const oracle = ctx.oracleService();
        const agent = agents.readAgent(ws.agents, agents.ORACLE_ID);
        const plan = drawn.get(projectId) || await projectMap.drawMap({ folder, archRoot, projectId, mock, oracle, agent, onItem, skillsDirs: [ws.skills, ctx.BUNDLED_SKILLS_DIR] });
        drawn.set(projectId, plan);
        const out = await projectMap.analyzeMap({ folder, archRoot, projectId, mock, oracle, agent, onItem, planCostUsd: plan.cost_usd, planTokens: plan.tokens });
        drawn.delete(projectId);
        return out;
      },
    };
    // #74: the project's last report a model made (a simulated one is not its map), since it was imported
    const savedMap = (p) => {
      const last = arch.listReports(archRoot, p.id)[0];
      return last && !last.simulated && seedRuns.sinceCreated(p, last.date) ? last : null;
    };
    // the security tools and the notices are the open workspace's; the same folder opened again is a new `ctx.ws`
    const isOpen = () => ctx.ws?.root === ws.root;
    const analyses = deepAnalysis.lowPriority(deepAnalysis.realAnalyses({ ctx, arch, archRoot, savedMap }), { isOpen }); // #600: one at a time, beside the runs
    // #582: the docs reading's one short turn of the Oracle's model (read-only, the README as data), its cost kept on
    // the reading; a simulation calls no model, no Oracle reads by code alone
    const ask = ({ folder, says }) => projectSaysTurn.askPurpose({ folder, says, mock: simulation.simulationOnly(), oracle: ctx.oracleService?.() || null, agent: agents.readAgent(ws.agents, agents.ORACLE_ID) });
    const readings = onboardingReadings.codeReadings({ ask, platformCli: machinePlatformCli });
    const ob = createOnboarding({ projectsDir: ws.projects, reposDir: ws.repos, jobs: e2eJobs(e2eCosts(jobs)), savedMap, emit: (event, state) => ctx.events.emit(event, state), analyses, deepRuns, isOpen, notify: (notice, extra) => ctx.notify?.(notice, extra), readings });
    current = { ws, ob };
    return ob;
  }

  return {
    onboardingAccounts: () => cliAccounts(),
    onboardingAnalyze: ({ projectId }) => onboarding().analyze(projectId),
    onboardingCreate: (data) => onboarding().create(data),
    onboardingDeepAnalysis: ({ projectId }) => onboarding().deepAnalysis(projectId),
    onboardingFinish: ({ projectId }) => onboarding().finish(projectId),
    onboardingFork: ({ projectId }) => onboarding().fork(projectId),
    // #98: what a picked folder is (no workspace needed)
    onboardingInspectFolder: (/** @type {{ folder?: string }} */ { folder } = {}) => folderImport.inspectFolder(folder),
    onboardingInstallDeps: ({ projectId }) => onboarding().installDeps(projectId),
    // #140: the analysis log's tail, resolved from the project id (never a path from the renderer)
    onboardingLogTail: (/** @type {{ projectId?: string, bytes?: number }} */ { projectId, bytes } = {}) => onboarding().readLog(projectId, bytes),
    onboardingRepos: (/** @type {{ provider?: string }} */ { provider } = {}) => machineRepos(provider),
    onboardingRepository: (id) => ctx.ws ? onboarding().repositoryFor(id) : null,
    onboardingRetry: ({ projectId }) => onboarding().retry(projectId),
    onboardingSaveWizard: (/** @type {{ projectId?: string, step?: string, picks?: any }} */ { projectId, step, picks } = {}) => onboarding().saveWizard(projectId, { step, picks }),
    onboardingSetupGit: ({ projectId }) => onboarding().setupGit(projectId),
    onboardingStart: (data) => onboarding().start(data),
    onboardingStatus: ({ projectId }) => onboarding().status(projectId),
    onboardingSwitchToSsh: ({ projectId }) => onboarding().switchToSsh(projectId),
    onboardingWorkLocally: ({ projectId }) => onboarding().workLocally(projectId),
    wakeDeepAnalyses: () => onboarding().wakeDeep(),
  };
};

module.exports.accessReason = refusal.accessReason;
module.exports.CHANGED_A_LOT = deepAnalysis.CHANGED_A_LOT;
module.exports.cliAccounts = cliAccounts;
module.exports.createOnboarding = createOnboarding;
module.exports.E2E_LOGIN = onboardingPush.E2E_LOGIN;
module.exports.inspectFolder = folderImport.inspectFolder;
module.exports.machinePlatformCli = machinePlatformCli;
module.exports.machineRemote = machineRemote;
module.exports.machineRepos = machineRepos;
module.exports.SLOT = SLOT;
