// @ts-check
// #79: whether a clone can push, as the runs' agents push (git without the app's credential helper, no terminal
// prompt): `checkPushAccess(dir, { run, remote })` runs `git push --dry-run` with the caller's git runner and,
// when git refuses, names the fix (`pushFix`: git's HTTPS credentials and the platform CLI's setup-git, the SSH
// key, else the account's rights); its `reason` is git's useful line (`gitSaidLine`). `NO_HTTPS_CREDENTIALS` (git's
// messages without credentials) is shared with workspace.js explainGitError; `httpsFix(platform, host)` with the
// clone URL's choice (domains/workspace/workspace.js pushableUrl); `isSshUrl(url)` with the fork's remote
// (project-onboarding.js forkRemoteOf); `safeUrl(url)` drops a user:token@ before a URL is logged.
// `isGitUrl` is the onboarding model's rule (packages/shared/onboarding-model.js). Used by the import
// (service/areas/project-onboarding.js) and a Remote / Fork + PR run's start (engine/run/checkout.js checkPush).
// #198: `sshProbe(sshUrl, run, cwd)` (git ls-remote over SSH: the user's ssh command, GIT_SSH_COMMAND or
// core.sshCommand, with BatchMode and ConnectTimeout=10, a timeout; never rejects) decides the clone's transport (workspace.js pushableUrl, SSH first) and checkPushAccess's
// `switchToSsh: { url }` offer for an HTTPS origin without credentials; `sshUrlOf(url)` → git@host:path.git.
// #110: the fix stays English; `fixKey` + `fixParams` (httpsFixWithKey, pushFix) name its catalog text
// (onboarding.push_fix_*), which the wizard's push notice shows in the interface language.

'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const Platforms = require('@craftorio/shared/platforms');
const { isGitUrl } = require('@craftorio/shared/onboarding-model');
const { simulationOnly } = require('./simulation');

// git's messages when it has no credentials for an HTTPS remote (or they give no access)
const NO_HTTPS_CREDENTIALS = /could not read Username|could not read Password|terminal prompts disabled|Authentication failed|Repository not found/i;

// git's message for a push from a repository without a commit: nothing to push, not a refusal
const NOTHING_TO_PUSH = /src refspec \S+ does not match any/i;

// an SSH remote (ssh://… or git@host:path)
const isSshUrl = (url) => /^(ssh:\/\/|[\w.-]+@[\w.-]+:)/i.test(String(url || '').trim());

// git's useful line of an error (fatal:, ERROR:, denied), not its last one ("and the repository exists.") nor the
// app's own explanation before it (workspace.js explainGitError); its first line when none matches
function gitSaidLine(text) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /fatal:|error:|denied/i.test(l)) || lines[0] || '';
}

// a URL (or a line of text holding URLs) without their user:password@ (a token embedded in an HTTPS remote), for the logs
// (#1000: up to the last `@` before the path, as the user may be an e-mail)
const safeUrl = (text) => String(text || '').replace(/\b([a-z][\w+.-]*:\/\/)[^/\s]+@/gi, '$1');

// #198: the SSH URL of a repository URL (git@host:path.git), '' when it names no host and path
function sshUrlOf(url) {
  const parsed = Platforms.parseRepoUrl(url);
  return parsed ? `git@${parsed.host}:${parsed.path}.git` : '';
}

// #198: the SSH probe's limits: ssh never prompts (BatchMode) and gives up connecting after 10 s; git itself is
// stopped after SSH_PROBE_TIMEOUT_MS (a hanging SSH falls back within that)
const SSH_PROBE_TIMEOUT_MS = 15000;

// #198: the user's own ssh command, which the probe starts from (an agent's OpenSSH, a key given with -i):
// GIT_SSH_COMMAND, else git's core.sshCommand (in `cwd` when it exists), else 'ssh'; a simulated run reads
// nothing from the machine
function userSshCommand(cwd) {
  const own = String(process.env.GIT_SSH_COMMAND || '').trim();
  if (own || simulationOnly()) return Promise.resolve(own || 'ssh');
  const dir = cwd && fs.existsSync(cwd) ? cwd : undefined;
  return new Promise((resolve) => {
    execFile('git', ['config', '--get', 'core.sshCommand'], { cwd: dir, timeout: 5000, windowsHide: true }, (err, stdout) => resolve((!err && String(stdout || '').trim()) || 'ssh'));
  });
}

// #198: GIT_SSH_COMMAND of the probe: the user's command (`base`) with ssh never prompting and a connect timeout;
// a platform's own host (github.com, gitlab.com) gets its first host key accepted (accept-new), any other host
// must already be known
function sshCommand(url, base = 'ssh') {
  const parsed = Platforms.parseRepoUrl(url);
  const known = !!parsed && Platforms.platformOfRepoUrl(url)?.host === parsed.host;
  return `${base} -o BatchMode=yes -o ConnectTimeout=10${known ? ' -o StrictHostKeyChecking=accept-new' : ''}`;
}

/**
 * #198: whether SSH reaches the repository without a prompt: `git ls-remote <git@host:path.git>` with `run` (env
 * GIT_SSH_COMMAND = sshCommand over the user's own, a timeout). Never rejects: any error (no key, port 22 blocked,
 * ETIMEDOUT) → false.
 * @param {string} sshUrl
 * @param {(args: string[], cwd?: string, opts?: object) => Promise<any>} run
 * @param {string} [cwd]
 * @returns {Promise<boolean>}
 */
async function sshProbe(sshUrl, run, cwd) {
  const opts = { env: { ...process.env, GIT_SSH_COMMAND: sshCommand(sshUrl, await userSshCommand(cwd)) }, timeout: SSH_PROBE_TIMEOUT_MS };
  return Promise.resolve().then(() => run(['ls-remote', sshUrl, 'HEAD'], cwd, opts)).then(() => true, () => false);
}

// the platform of a repository URL (its host), GitHub's when the URL names none (an unknown origin)
const repoPlatformOrDefault = (url) => Platforms.platformOfRepoUrl(url) || Platforms.platformOrDefault();

// the platform CLI's command that makes git use its login over HTTPS (`gh auth setup-git`), '' when it has none
function setupGitText(platform) {
  const c = platform?.setupGitCommand?.();
  return c ? `${c.cli} ${c.args.join(' ')}` : '';
}

// what to do when git has no credentials for an HTTPS remote; no platform (a host none of them serves): a
// credential helper for that host
function httpsFix(platform, host = platform?.host) {
  return httpsFixWithKey(platform, host).fix;
}

// #110: httpsFix as { fix (English), fixKey, fixParams }: the screens show the catalog's text for fixKey
function httpsFixWithKey(platform, host = platform?.host) {
  const command = setupGitText(platform);
  if (command) {
    return { fix: `Run \`${command}\` so git pushes with the ${platform.cli} login, or set the remote to its SSH URL.`, fixKey: 'onboarding.push_fix_https_cli', fixParams: { command, cli: platform.cli } };
  }
  return host
    ? { fix: `Configure a git credential helper for ${host}, or set the remote to its SSH URL.`, fixKey: 'onboarding.push_fix_https_helper', fixParams: { host } }
    : { fix: 'Configure a git credential helper for this host, or set the remote to its SSH URL.', fixKey: 'onboarding.push_fix_https_helper_any', fixParams: {} };
}

// what to do about a refused push → { fix, setupGit? }: git's credentials over HTTPS (setupGit: the platform
// CLI's command that sets them, when it has one), the SSH key, else the account's rights. An origin on a host
// no platform serves gets the generic fix, never another host's CLI
function pushFix(reason, origin) {
  const host = Platforms.parseRepoUrl(origin)?.host || '';
  const platform = origin && host && !Platforms.platformOfRepoUrl(origin) ? null : repoPlatformOrDefault(origin);
  const command = setupGitText(platform);
  if (/Permission denied \(publickey|Host key verification failed|no such identity/i.test(reason)) {
    const sshHost = host || platform?.host || 'the host';
    return {
      fix: `git's SSH key is not accepted by ${sshHost}: add your SSH key to your account (test it with \`ssh -T git@${sshHost}\`), or set the remote to its HTTPS URL${command ? ` and run \`${command}\`` : ''}.`,
      fixKey: command ? 'onboarding.push_fix_ssh_cli' : 'onboarding.push_fix_ssh',
      fixParams: { host: sshHost, command },
    };
  }
  if (NO_HTTPS_CREDENTIALS.test(reason) && !isSshUrl(origin)) {
    return { ...httpsFixWithKey(platform, host), ...(command && platform ? { setupGit: { platform: platform.id, command } } : {}) };
  }
  return { fix: 'Check that your account may push to this repository (or fork it) and that the remote is reachable.', fixKey: 'onboarding.push_fix_rights', fixParams: {} };
}

/**
 * Whether the clone in `dir` can push: `git push --dry-run <remote>` to a branch name nobody uses, with `run`, a
 * git runner without the app's credential helper (as the runs' agents push: worktree.js git, workspace.js execGit
 * with auth: false). A repository without a commit has nothing to push: ok (unchecked). Never rejects. `reason`:
 * git's useful line (gitSaidLine); the fix is read from its whole message.
 * @param {string} dir
 * #110: `fix` stays English; `fixKey` + `fixParams` name its catalog text (onboarding.push_fix_*) for the screens.
 * #198: a push refused for want of HTTPS credentials on a non-SSH origin probes its SSH URL (sshProbe, in `dir`);
 * SSH works → `switchToSsh: { url }`, the repair the project page and the run's preflight offer.
 * @param {{ run: (args: string[], cwd?: string, opts?: object) => Promise<any>, remote?: string }} options
 * @returns {Promise<{ ok: boolean, unchecked?: true, reason?: string, fix?: string, fixKey?: string, fixParams?: object, setupGit?: { platform: string, command: string }, switchToSsh?: { url: string } }>}
 */
async function checkPushAccess(dir, { run, remote = 'origin' }) {
  const origin = await Promise.resolve().then(() => run(['remote', 'get-url', remote], dir)).then((s) => String(s || '').trim(), () => '');
  try {
    await run(['push', '--dry-run', '--no-verify', remote, 'HEAD:refs/heads/craftorio-push-check'], dir);
    return { ok: true };
  } catch (e) {
    const reason = String(e?.message || e).trim();
    if (NOTHING_TO_PUSH.test(reason)) return { ok: true, unchecked: true };
    const sshUrl = NO_HTTPS_CREDENTIALS.test(reason) && !isSshUrl(origin) ? sshUrlOf(origin) : '';
    const switchToSsh = sshUrl && await sshProbe(sshUrl, run, dir) ? { switchToSsh: { url: sshUrl } } : {};
    return { ok: false, reason: gitSaidLine(reason), ...pushFix(reason, origin), ...switchToSsh };
  }
}

module.exports = {
  checkPushAccess,
  gitSaidLine,
  httpsFix,
  isGitUrl,
  isSshUrl,
  NO_HTTPS_CREDENTIALS,
  pushFix,
  safeUrl,
  sshProbe,
  sshUrlOf,
};
