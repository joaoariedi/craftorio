// @ts-check
// The engine's git runner in a clone or worktree (git, tryGit, currentBranch, defaultBase, identityArgs), moved out of
// worktree.js (#425) so the modules worktree.js uses (conventional-commits.js, history-clean.js) can run git
// without requiring worktree.js back. worktree.js still exports them for its callers.

const { execFile } = require('child_process');
const { engineGitEnv, withSafeGit } = require('./engine-git');

const GIT_TIMEOUT_MS = 120e3;

// Credential helper args for private GitHub repositories over https (gh auth), as for cloning.
function authArgs() {
  try { return require('../domains/workspace/workspace').gitAuthArgs(); } catch { return []; }
}

// Git for Windows' bash warns (no /tmp) before git's own line: keep git's lines first (#610)
const SHELL_WARNING = /^\S*\bba?sh(\.exe)?: warning:/i;
function gitStderr(stderr) {
  const lines = String(stderr).trim().split('\n');
  const kept = lines.filter((l) => !SHELL_WARNING.test(l.trim()));
  return (kept.length ? kept : lines).join('\n').trim();
}
// The git command an error names: past the `-c key=value` pairs (identityArgs) (#610)
function gitCommand(args) {
  let i = 0;
  while (args[i] === '-c') i += 2;
  return args[i] ?? args[0];
}

// the engine's git in a clone or worktree: no fsmonitor, no hook, the allowlisted environment (engine-git.js);
// #198: `env` (the SSH probe's GIT_SSH_COMMAND, push-access.js sshProbe) is added on top; prompts stay off;
// #796 `maxBuffer` for a long output (docs-push.js' `git log -p` of the commits to push)
function git(args, cwd, { timeout = GIT_TIMEOUT_MS, auth = false, env: extraEnv = {}, maxBuffer = 16 * 1024 * 1024 } = {}) {
  const env = engineGitEnv(process.env, extraEnv);
  return new Promise((resolve, reject) => {
    execFile('git', withSafeGit([...(auth ? authArgs() : []), ...args]), { cwd, env, timeout, windowsHide: true, maxBuffer }, (err, stdout, stderr) => {
      // no stderr: say how it ended (exit code, signal or timeout), not only the command line
      if (err) reject(new Error(`git ${gitCommand(args)} failed: ${gitStderr(stderr) || `${err.message.trim()} (${err.killed ? 'killed after the timeout' : `exit code ${err.code ?? '?'}${err.signal ? `, signal ${err.signal}` : ''}`})`}`));
      else resolve(String(stdout).trim());
    });
  });
}
const tryGit = (...a) => git(...a).catch(() => null);

const currentBranch = (dir) => tryGit(['symbolic-ref', '--short', '-q', 'HEAD'], dir);

/**
 * #579 The repository's default branch: origin/HEAD, else the branch checked out; null: neither (a detached HEAD,
 * no origin/HEAD), never `main` by habit. base-update.js (NO_BASE) and transitions.js use it.
 * @param {string} repo @returns {Promise<string|null>}
 */
async function defaultBase(repo) {
  const head = await tryGit(['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD'], repo);
  if (head) return head.replace(/^origin\//, '');
  return (await currentBranch(repo)) || null;
}

// the fixed identity of identityArgs (#304: projects.js initLocalDocs uses it in its synchronous commit)
const FALLBACK_IDENTITY = Object.freeze(['-c', 'user.name=Craftorio', '-c', 'user.email=orchestrator@localhost']);

// Committer identity for the engine's rebases and commits: the user's own when git has one, otherwise a fixed
// one (a machine or CI with no user.name/email must not make the merge fail). run: another git (#632, the
// onboarding's injected one), answering null on an error.
async function identityArgs(repo, run = tryGit) {
  const email = await run(['config', 'user.email'], repo);
  return email ? [] : [...FALLBACK_IDENTITY];
}

module.exports = {
  currentBranch,
  defaultBase,
  FALLBACK_IDENTITY,
  git,
  gitStderr,
  identityArgs,
  tryGit,
};
