// @ts-check
// The onboarding's machine push check and the E2E simulations it answers (split out of
// service/areas/project-onboarding.js, its size cap):
// - #79 machinePushCheck(folder): whether the clone can push (workspace.js checkPushAccess, git without the app's
//   credential helper); simulated under CRAFTORIO_E2E_GIT_PUSH, the simulated setup-git (e2eSetupGit) makes it pass.
// - #738 e2ePlatformCli(args): the simulated gh of an E2E run (CRAFTORIO_E2E_REPO_PUSH, CRAFTORIO_E2E_FORK_FAIL);
//   E2E_LOGIN, its signed-in user.
// - #198 the SSH probe of a simulated check answers CRAFTORIO_E2E_GIT_SSH (simulation.e2eGitSsh); e2eSwitchToSsh()
//   is the simulated "Switch to SSH" (the next check passes); transportOf(project): the transport the clone used
//   and why ({ kind: 'ssh' | 'https', reason, reasonKey }, projects.js cloneTransport, simulated under CRAFTORIO_E2E_GIT_SSH);
//   forkRemoteOf(forkUrl, repo, { run }): the fork's origin, by the clone's rule (SSH first), and why.
// - #717 repositoryImportInfo(repo, platformCli, options): push permission and a hosted fork's parent from one lookup;
//   adoptForkRemotes(project, git): the remotes of a confirmed Fork + PR import (upstream the original, origin the fork).
// No ssh, no git push, no network in a simulated run.

const Platforms = require('@craftorio/shared/platforms');
const { forkSuggestion } = require('@craftorio/shared/onboarding-model');
const simulation = require('../engine/simulation');
const {
  checkPushAccess,
  execGit,
  isSshUrl,
  pushableUrl,
  sshUrlOf,
} = require('../domains/workspace/workspace');

// #738: a platform CLI's JSON answer, null when it failed or answered something else.
function jsonOf(answer) {
  if (!answer?.ok) return null;
  try { return JSON.parse(String(answer.out)); } catch { return null; }
}

const ownerRepoOf = (repo) => /** @type {{ repo: string }} */ (forkSuggestion({ repo, push: false })).repo;

// A hosted fork needs affirmative write access. Keep the offline flow for a locally configured upstream.
function canAdoptFork(project) {
  return project.pushAccess !== false && (!project.importUpstream || project.pushAccess === true);
}

// A folder import keeps its local origin until the person confirms Fork + PR: then upstream is the original and
// origin the fork → the project's `fork`, or null with no original known. `git(args, cwd)` rejects on failure.
async function adoptForkRemotes(project, git) {
  const configured = await git(['remote', 'get-url', 'upstream'], project.folder).then((out) => String(out).trim(), () => '');
  const upstream = configured || project.importUpstream;
  if (!upstream) return null;
  if (!configured) await git(['remote', 'add', 'upstream', upstream], project.folder);
  if (project.source) await git(['remote', 'set-url', 'origin', project.repo], project.folder);
  return { url: project.repo, upstream };
}

function importForkOffer(project, fallback = '') {
  if (project.fork || project.onboarding?.finished || canAdoptFork(project)) return null;
  const origin = Platforms.parseRepoUrl(project.repo)?.path || fallback;
  const upstream = Platforms.parseRepoUrl(project.importUpstream)?.path;
  return { status: 'suggested', repo: upstream || origin, ...(upstream && origin ? { origin } : {}) };
}

/** @param {string} repo @param {(provider: string, args: string[], opts: {timeout: number}) => Promise<any>} platformCli @param {{ readAccess: boolean }} options */
async function repositoryImportInfo(repo, platformCli, { readAccess }) {
  const e2e = simulation.simulationOnly() && ['0', '1'].includes(/** @type {string} */ (process.env.CRAFTORIO_E2E_REPO_PUSH));
  const target = Platforms.parseRepoUrl(repo);
  const platform = Platforms.projectPlatform({ repo }) || (e2e ? Platforms.platformOrDefault() : null);
  if (!platform || (!target && !readAccess)) return null;
  const name = platform.subgroups ? target?.path || '' : ownerRepoOf(repo);
  const answer = await Promise.resolve().then(() => platformCli(platform.id, platform.repoInfoCommand(name, target?.host).args, { timeout: 5000 })).catch(() => null);
  const info = jsonOf(answer);
  const parent = platform.forkParentPath(info);
  const upstream = target && parent !== target.path && /^[\w.-]+(?:\/[\w.-]+)+$/.test(parent || '') ? `https://${target.host}/${parent}` : null;
  return { name, upstream, push: readAccess || upstream ? platform.parsePush(info) : undefined };
}

// #738: the simulated gh of an E2E run (features/steps/onboarding.steps.js): CRAFTORIO_E2E_REPO_PUSH=0|1 is
// the imported repository's permissions.push, whatever its host (a local file:// one too); with it, the
// signed-in user is e2e-owner, who has no fork yet, and `gh repo fork` answers a fork URL without the network.
// Without the hook a simulated run reads nothing (null: unknown). #126: CRAFTORIO_E2E_FORK_FAIL=1 makes that
// `gh repo fork` fail ('The simulated fork failed (e2e).').
const E2E_LOGIN = 'e2e-owner';
function e2ePlatformCli(args) {
  const hook = process.env.CRAFTORIO_E2E_REPO_PUSH;
  if (hook !== '0' && hook !== '1') return null;
  const a = args.map(String);
  const api = a[0] === 'api' ? a.find((x, i) => i > 0 && !x.startsWith('-')) || '' : null;
  if (api === 'user') return { ok: true, out: JSON.stringify({ login: E2E_LOGIN }) };
  if (api && api.startsWith(`repos/${E2E_LOGIN}/`)) return { ok: false, out: 'gh: Not Found (HTTP 404)' };
  if (api && api.startsWith('repos/')) return { ok: true, out: JSON.stringify({ full_name: api.slice(6), fork: false, permissions: { pull: true, push: hook === '1' } }) };
  if (a[0] === 'repo' && a[1] === 'fork' && process.env.CRAFTORIO_E2E_FORK_FAIL === '1') return { ok: false, out: 'The simulated fork failed (e2e).' };
  if (a[0] === 'repo' && a[1] === 'fork') return { ok: true, out: `https://github.com/${E2E_LOGIN}/${String(a[2] || '').split('/').pop()}\n` };
  return null;
}

// #79: the simulated git credentials of an E2E run (simulation.e2eGitPush, CRAFTORIO_E2E_GIT_PUSH=0): the push
// check fails as git does without credentials until the simulated setup-git (e2eSetupGit) sets them up
let e2eGitSetUp = false;
function e2eSetupGit(provider, args) {
  const command = Platforms.findPlatform(provider)?.setupGitCommand?.();
  if (simulation.e2eGitPush() === null || !command || args.map(String).join(' ') !== command.args.join(' ')) return null;
  e2eGitSetUp = true;
  return { ok: true, out: '' };
}

// #198: the simulated "Switch to SSH" of an E2E run (simulation.e2eGitSsh): the next push check passes. true when
// it answered (the caller skips the real `git remote set-url`: a simulated clone's origin never points to the network)
let e2eSshSwitched = false;
function e2eSwitchToSsh() {
  if (simulation.e2eGitSsh() === null) return false;
  if (simulation.e2eGitSsh()) e2eSshSwitched = true;
  return true;
}

// #198: the transport a project's clone used and why → { kind: 'ssh' | 'https', reason, reasonKey?, reasonParams? }
// (reasonKey: the catalog text of the reason, workspace.js pushableUrl), null when unknown (a local path, a project
// cloned before #198); a simulated import answers CRAFTORIO_E2E_GIT_SSH (no ssh, no network)
function transportOf(p) {
  const ssh = simulation.e2eGitSsh();
  const key = (k) => `onboarding.transport_reason_${k}`;
  if (ssh !== null) return ssh ? { kind: 'ssh', reason: 'SSH key found', reasonKey: key('ssh_key') } : { kind: 'https', reason: 'no SSH key', reasonKey: key('no_key') };
  const t = p?.cloneTransport;
  if (!t?.transport) return null;
  return { kind: t.transport, reason: String(t.reason || ''), ...(t.reasonKey ? { reasonKey: String(t.reasonKey), reasonParams: t.reasonParams || {} } : {}) };
}

/**
 * #738 #198: the fork's remote → { url, transport?, reason? }: an SSH original (git@host:… or ssh://) gets the fork's
 * SSH URL (sshUrlOf), so an owner who signs in by SSH key keeps pushing; else <fork url>.git chosen by the clone's
 * rule (workspace.js pushableUrl: SSH first, probed with the onboarding's git `run`); the onboarding log says which.
 * @param {string} forkUrl
 * @param {string} repo
 * @param {{ run?: (args: string[], cwd?: string, opts?: object) => Promise<any> }} [options]
 */
async function forkRemoteOf(forkUrl, repo, { run } = {}) {
  const ssh = isSshUrl(repo) && sshUrlOf(forkUrl);
  if (ssh) return { url: ssh, transport: 'ssh', reason: 'the original is cloned over SSH' };
  const { url, transport, reason } = await pushableUrl(`${forkUrl}.git`, { run });
  return { url, transport, reason };
}

/** #79: whether the clone in `folder` can push (workspace.js checkPushAccess, git without the app's credential
 * helper, as the runs' agents push); simulated under CRAFTORIO_E2E_GIT_PUSH. #198: the runner passes the SSH
 * probe's opts (GIT_SSH_COMMAND, its timeout) on; simulated, the probe answers CRAFTORIO_E2E_GIT_SSH. */
function machinePushCheck(folder) {
  const hook = simulation.e2eGitPush();
  if (hook === null) return checkPushAccess(folder, { run: (args, cwd, opts = {}) => execGit(args, cwd, { auth: false, timeout: 60000, ...opts }) });
  const refused = 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled';
  const sshRefused = 'git@github.com: Permission denied (publickey).';
  return checkPushAccess(folder, {
    run: (args) => {
      if (args[0] === 'ls-remote') return simulation.e2eGitSsh() ? Promise.resolve('') : Promise.reject(new Error(sshRefused));
      return args[0] === 'push' && !hook && !e2eGitSetUp && !e2eSshSwitched ? Promise.reject(new Error(refused)) : Promise.resolve('https://github.com/e2e-owner/repo.git');
    },
  });
}

module.exports = {
  adoptForkRemotes,
  canAdoptFork,
  E2E_LOGIN,
  e2ePlatformCli,
  e2eSetupGit,
  e2eSwitchToSsh,
  forkRemoteOf,
  importForkOffer,
  jsonOf,
  machinePushCheck,
  ownerRepoOf,
  repositoryImportInfo,
  transportOf,
};
