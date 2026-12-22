// @ts-check
// The login shell's PATH on macOS and Linux (#316, from providers.js): `warmLoginShellPath()` merges it into the
// process's own without holding the engine (#657; the hosts call it as they start), `mergeLoginShellPath()` is what a
// lookup of a CLI (providers.js resolveCommand) asks first, synchronous and a no-op once merged.

'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { timed } = require('./blocking');

// macOS and Linux (#316): an app opened from Finder or the Dock inherits PATH=/usr/bin:/bin:...,
// without Homebrew, ~/.local/bin, nvm... Once per process, the login shell's PATH goes first and
// the process's own entries follow. A shell that fails, hangs (3 s) or prints no PATH changes
// nothing. Its stdout goes to a file, not a pipe: a child the shell leaves behind would
// keep a pipe open past the timeout. SIGKILL: an interactive bash or zsh ignores SIGTERM.
// fish expands "$PATH" with spaces, so it joins the list with colons itself.
// The shell runs in a session of its own (LOGIN_SHELL_HELPER: a Node child that spawns it detached, so
// setsid, and kills its process group after 3 s): an interactive shell started from a process that has a
// controlling terminal (the engine or the tests launched from a terminal, or through wsl) takes that
// terminal's foreground, and the kernel then stops the process that started it (SIGTTOU/SIGTTIN), whose
// own timeout can no longer fire: the engine, or an E2E worker, hung for good.
const LOGIN_SHELL_HELPER = [
  "const { spawn } = require('child_process');",
  "const fs = require('fs');",
  'const [shell, command, file] = process.argv.slice(1);',
  "const fd = fs.openSync(file, 'w');",
  "const c = spawn(shell, ['-ilc', command], { stdio: ['ignore', fd, 'ignore'], detached: true });",
  "const end = () => process.exit(0);",
  "const timer = setTimeout(() => { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } end(); }, 3000);",
  "c.on('exit', () => { clearTimeout(timer); end(); });",
  "c.on('error', () => { clearTimeout(timer); end(); });",
].join('\n');
let loginPathMerged = false;
// the helper's call for the login shell's PATH: what to run, and `merge`, which reads what it printed
function loginShellCall() {
  const shell = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/sh';
  const mark = '__CRAFTORIO_PATH__';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-path-'));
  const file = path.join(dir, 'out');
  const value = path.basename(shell) === 'fish' ? '(string join : $PATH)' : '"$PATH"';
  return {
    args: ['-e', LOGIN_SHELL_HELPER, shell, `printf '${mark}%s${mark}' ${value}`, file],
    // ELECTRON_RUN_AS_NODE: in the app, process.execPath is Electron's binary
    /** @type {{ stdio: 'ignore', timeout: number, killSignal: NodeJS.Signals, windowsHide: boolean, env: NodeJS.ProcessEnv }} */
    options: { stdio: 'ignore', timeout: 5000, killSignal: 'SIGKILL', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
    merge() {
      let out = '';
      try { out = fs.readFileSync(file, 'utf8'); } catch { /* no shell: PATH stays as it was */ }
      fs.rmSync(dir, { recursive: true, force: true });
      if (!loginPathMerged) mergePath(out, mark);
      loginPathMerged = true;
    },
  };
}
function mergeLoginShellPath() {
  if (process.platform === 'win32' || loginPathMerged) return;
  try {
    const call = loginShellCall();
    timed('login shell PATH', () => spawnSync(process.execPath, call.args, call.options));
    call.merge();
  } catch { /* no folder to write to: PATH stays as it was */ }
  loginPathMerged = true;
}
// #657: the same without holding the engine (a shell's start files can take seconds): the hosts call it as they start,
// before the first lookup; a lookup that comes first asks the shell itself. Never rejects.
async function warmLoginShellPath() {
  if (process.platform === 'win32' || loginPathMerged) return;
  try {
    const call = loginShellCall();
    await new Promise((resolve) => { spawn(process.execPath, call.args, call.options).on('error', resolve).on('close', resolve); });
    call.merge();
  } catch { /* the first lookup tries again */ }
}
/** @param {string} out what the shell printed @param {string} mark */
function mergePath(out, mark) {
  // The marked PATH's absolute folders, else a last line made only of absolute folders (a shell
  // that ignores -c); anything else is noise.
  const m = new RegExp(`${mark}(.*?)${mark}`, 's').exec(out);
  const entries = (m ? m[1] : out.trim().split('\n').pop() || '').split(path.delimiter).filter(Boolean);
  const login = m ? entries.filter((p) => path.isAbsolute(p)) : entries.every((p) => path.isAbsolute(p)) ? entries : [];
  if (!login.length) return;
  const current = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  process.env.PATH = [...new Set([...login, ...current])].join(path.delimiter);
}

module.exports = { mergeLoginShellPath, warmLoginShellPath };
