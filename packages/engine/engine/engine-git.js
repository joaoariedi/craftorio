// @ts-check
// The engine's own git inside a project clone or a run's worktree. A repository, or an agent that wrote
// into its `.git`, can plant code that git runs by itself: `core.fsmonitor` (run by status, diff, add...),
// `core.hooksPath` or a hook in `.git/hooks` (run by commit, merge, rebase, checkout...). Every git the
// engine runs there turns both off with `-c core.fsmonitor=false -c core.hooksPath=<an empty folder the
// engine made>` (safeGitArgs: the command line wins over the repository's config), and gets the allowlisted
// environment (engineGitEnv: child-env.js, plus what git's own transport and signing need: the platform
// tokens for the credential helper, the SSH agent, the proxies, GnuPG), never the app's other keys.
// The engine's `--no-verify` on its commits and pushes stays as it was. #721: that folder is removed when the process
// exits, and the next engine removes those a killed one left (sweepNoHooks).
// gitLogSync(dir, args) (#580): a short synchronous `git log` read with both, '' when git cannot read it.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { timed } = require('./blocking'); // #657: a synchronous git holds the engine: its time is recorded

// what git needs beyond the allowlist to reach a remote and sign a commit (names, compared case-insensitively)
/** @type {string[]} */
const GIT_TRANSPORT = ['ALL_PROXY', 'GNUPGHOME', 'GPG_AGENT_INFO', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSH_AGENT_PID', 'SSH_AUTH_SOCK'];

const PREFIX = 'craftorio-no-hooks-';
let hooksDir = null;
let cleaning = false;

// whether the process `pid` still runs (EPERM: it runs as another user)
function alive(/** @type {number} */ pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e instanceof Error && 'code' in e && e.code === 'EPERM'; }
}

/**
 * #721: the folders earlier engines left in `tmp`: one whose process is gone (its pid is in its name), and an empty one
 * of a version before (no pid: one of a running old version is made again by it). Never one of a live process.
 */
function sweepNoHooks(tmp = os.tmpdir()) {
  let names = [];
  try { names = fs.readdirSync(tmp); } catch { return; }
  for (const name of names) {
    if (!name.startsWith(PREFIX)) continue;
    const pid = /^craftorio-no-hooks-(\d+)-/.exec(name)?.[1];
    const full = path.join(tmp, name);
    try {
      if (!pid) fs.rmdirSync(full); // empty only
      else if (Number(pid) !== process.pid && !alive(Number(pid))) fs.rmSync(full, { recursive: true, force: true });
    } catch { /* not empty, or another process's: left */ }
  }
}

/** The process's own folders, removed at its exit: a worker thread's too (#657), which runs no exit of its own. */
function removeNoHooks() {
  try {
    if (hooksDir) fs.rmSync(hooksDir, { recursive: true, force: true });
    const tmp = os.tmpdir();
    for (const name of fs.readdirSync(tmp)) if (name.startsWith(`${PREFIX}${process.pid}-`)) fs.rmSync(path.join(tmp, name), { recursive: true, force: true });
  } catch { /* the exit goes on */ }
}

/**
 * An empty folder of the engine's (made once per process, made again if anything was written into it). #721: named
 * with the process's pid, removed when the process exits; the first one also removes what earlier engines left
 * (a process killed never runs its exit), so starting the engine again and again leaves at most one.
 */
function noHooksDir() {
  try { if (hooksDir && fs.readdirSync(hooksDir).length === 0) return hooksDir; } catch { /* gone: made again */ }
  if (!cleaning) {
    cleaning = true;
    sweepNoHooks();
    process.once('exit', removeNoHooks);
  }
  hooksDir = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${process.pid}-`));
  return hooksDir;
}

/** The `-c` pairs before every engine git in a clone or worktree: no fsmonitor, no hook. */
function safeGitArgs() {
  return ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${noHooksDir().replace(/\\/g, '/')}`];
}

// git's command among `args` (`log`, `show`), after the `-c name=value` pairs
const gitCommand = (/** @type {string[]} */ args) => args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-c') || '?';

/** `args` with safeGitArgs first. */
const withSafeGit = (args) => [...safeGitArgs(), ...args];

/** The environment of an engine git: `base` (process.env) reduced to the allowlist and git's transport, no prompt; `extra` on top. */
function engineGitEnv(base = process.env, extra = {}) {
  // required here: safeGitArgs alone loads nothing (the test runner, affected-tests.js, copies few files)
  const { childEnv, PLATFORM_CLIS } = require('./child-env');
  return {
    ...childEnv(base, { platforms: [...PLATFORM_CLIS], passthrough: GIT_TRANSPORT }),
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    ...extra,
  };
}

/**
 * #580 a short synchronous read of a checkout's history (`git log <args>`, safe and allowlisted like every engine
 * git): its output, '' when git cannot read it (no repository, no git, a timeout). Read by repository-language.js
 * (the language of the recent commits) and conventional-commits.js (their style).
 * @param {string} dir @param {string[]} args the git log arguments @returns {string}
 */
function gitLogSync(dir, args) {
  try {
    return gitSync(dir, ['log', ...args], { timeout: 10000 });
  } catch {
    return '';
  }
}

/**
 * An engine git run synchronously (no turn of the event loop: a dispatch's read, affected-tests.js), its output as
 * text; throws when git fails. `env`: the environment (default engineGitEnv; affected-tests.js passes process.env, the
 * test runner copies few files); `timeout` in ms (none by default); `stderr: 'pipe'`: the error thrown says what git said.
 * #657: it holds the engine until git ends (blocking.js times it): only for a short call where nothing may run in
 * between; anything else is worktree.js `git`.
 * @param {string} cwd @param {string[]} args
 * @param {{ env?: NodeJS.ProcessEnv, timeout?: number, maxBuffer?: number, stderr?: 'ignore' | 'pipe' }} [options]
 * @returns {string}
 */
function gitSync(cwd, args, { env, timeout, maxBuffer = 64e6, stderr = 'ignore' } = {}) {
  return timed(`git ${gitCommand(args)}`, () => require('child_process').execFileSync('git', withSafeGit(args), {
    cwd, env: env || engineGitEnv(), encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', stderr], maxBuffer, ...(timeout ? { timeout } : {}),
  }));
}

module.exports = {
  engineGitEnv,
  GIT_TRANSPORT,
  gitLogSync,
  gitSync,
  noHooksDir,
  safeGitArgs,
  sweepNoHooks,
  withSafeGit,
};
