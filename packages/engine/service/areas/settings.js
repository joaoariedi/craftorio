// Service area: the Settings screen's environment details: path, version and authentication of
// each CLI the workflows call (claude, codex, grok, gh, glab, git), and how to install a missing one
// (packages/engine/domains/machine/install-commands.js) or sign in (#319). Claude Code's sign-in is read from its credentials
// (packages/engine/domains/cli/claude-auth.js), never by running it; a failed probe returns its last output lines (`output`).
// accountStatus (#312): a provider account's folder, signed in or not, with its login command.
// #111: an installed CLI that caches its model list (Codex) lists the account's models (`models`, slugs).
// #134: git's entry carries the global commit identity (`identity`) and, when it is missing or a machine
// address, the two commands that set it (`identityCommands`, packages/engine/domains/machine/git-identity.js).
// #902: importAccounts finds the registered accounts and the CLIs signed in on their default folder, for the
// first activation of Accounts v2 (packages/engine/domains/accounts/import.js), and emits accounts:changed after it.
// #907: signedInOnDefault checks one CLI's default folder, also for Resume (areas/accounts.js).
// `ctx` is read at call time only.

const fs = require('fs');

const { resolveCommandAsync } = require('../../engine/providers');
const { turnAccountOptions } = require('../../engine/run-settings');
const accountsImport = require('../../domains/accounts/import');
const { readConfig } = require('../../domains/accounts/store');
const {
  IDENTITY_COMMANDS,
  commitIdentity,
} = require('../../domains/machine/git-identity');
const {
  claudeAccount,
  claudeSignedIn,
} = require('../../domains/cli/claude-auth');
const {
  installCommand,
  installHint,
  installHintKey,
  signInCommands,
} = require('../../domains/machine/install-commands');
const { cachedModels } = require('../../domains/cli/cli-sessions');
const providerAccounts = require('../../domains/cli/provider-accounts');
const {
  simulatedInstallCommand,
  simulatedState,
} = require('../../domains/machine/simulated-clis');
const { cliConfigDirs } = require('../../domains/platform');
const { readSettings } = require('../../domains/workspace');
const { runTool } = require('../common');

const lastLines = (text, n = 4) => String(text || '').split(/\r?\n/).filter((l) => l.trim()).slice(-n).join('\n') || null;

const TOOLS = [
  { id: 'claude', name: 'Claude Code', args: ['--version'], signedIn: claudeSignedIn, account: claudeAccount },
  { id: 'codex', name: 'Codex CLI', args: ['--version'], auth: ['login', 'status'] },
  // `grok models` fails when not logged in and prints "You are logged in with ..." otherwise
  { id: 'grok', name: 'Grok Build', args: ['--version'], auth: ['models'] },
  { id: 'gh', name: 'GitHub CLI', args: ['--version'], auth: ['auth', 'status'] },
  { id: 'glab', name: 'GitLab CLI', args: ['--version'], auth: ['auth', 'status'] },
  { id: 'git', name: 'Git', args: ['--version'] },
  // #49: optional, the secret scan of a run's commits
  { id: 'gitleaks', name: 'Gitleaks', args: ['version'] },
];

// #902: taken out of the import's probes: a key in the app's environment is not a signed-in default folder
const NO_API_KEYS = {
  CODEX_API_KEY: undefined,
  OPENAI_API_KEY: undefined,
  XAI_API_KEY: undefined,
};

// the account a sign-in probe names ("Logged in to github.com account eduardo", "Logged in to gitlab.com as eduardo")
const accountOf = (out) => (String(out || '').match(/account (\S+)/) || String(out || '').match(/as (\S+)/) || [])[1] || null;

// a CLI of TOOLS on this machine: installed, and signed in by its own probe (`gh auth status`) with its
// account; env: the probe's variables (#312: a provider account's folder). Also the onboarding's gh / glab
// check (#640) and the wizard's badges (#669).
async function toolSignIn(id, env) {
  const tool = TOOLS.find((t) => t.id === id);
  // #740: a CLI the E2E hook makes missing (simulation only), until its simulated Install
  const simulated = simulatedState(id);
  if (simulated === 'ready') return { installed: true, signedIn: true, account: 'simulated' }; // #97
  if (simulated) return { installed: simulated === 'installed', signedIn: false };
  const r = await resolveCommandAsync(id);
  if (!r) return { installed: false, signedIn: false };
  const a = tool?.auth ? await runTool(r.file, tool.auth, env) : null;
  return a?.ok ? { installed: true, signedIn: true, account: accountOf(a.out) } : { installed: true, signedIn: false };
}

module.exports = (ctx) => {
  async function envDetails() {
    // #398: the brew commands only with Homebrew (looked up on macOS only)
    const opts = { brew: process.platform === 'darwin' && !!(await resolveCommandAsync('brew')) };
    const list = await Promise.all(TOOLS.map(async (t) => {
      const signInCommand = signInCommands()[t.id] || null;
      // #740: a CLI the E2E hook makes missing (simulation only): not found, then found and signed out
      const simulated = simulatedState(t.id);
      if (simulated === 'missing') return { id: t.id, name: t.name, path: null, connected: false, installCommand: installCommand(t.id, process.platform, opts) || simulatedInstallCommand(t.id), installHint: null, signInCommand };
      // #97: a CLI the E2E hook makes ready: found and signed in
      if (simulated === 'ready') return { id: t.id, name: t.name, path: `(simulated) ${t.id}`, version: `${t.id} (simulated)`, connected: true, auth: !!t.auth, account: 'simulated', signInCommand };
      if (simulated === 'installed') return { id: t.id, name: t.name, path: `(simulated) ${t.id}`, version: `${t.id} (simulated)`, connected: false, auth: !!t.auth, signInCommand };
      const r = await resolveCommandAsync(t.id); // #389: never blocks the main process
      if (!r) return { id: t.id, name: t.name, path: null, connected: false, installCommand: installCommand(t.id, process.platform, opts), installHint: installHint(t.id, process.platform, opts), installHintKey: installHintKey(t.id, process.platform, opts), signInCommand };
      const v = await runTool(r.file, t.args);
      const out = { id: t.id, name: t.name, path: r.file, version: v.ok ? v.out.split(/\r?\n/)[0] : null, connected: v.ok, auth: !!(t.auth || (t.signedIn && v.ok)), signInCommand };
      if (!v.ok) out.output = lastLines(v.out);
      if (t.auth) {
        const a = await runTool(r.file, t.auth);
        out.connected = a.ok;
        out.account = accountOf(a.out);
        if (!a.ok) out.output = lastLines(a.out);
      } else if (t.signedIn && v.ok) {
        out.connected = t.signedIn();
        out.account = out.connected ? t.account() : null;
      }
      // #134: Git's global commit identity, with the two commands that set it when it is missing or a machine address
      if (t.id === 'git' && v.ok) {
        out.identity = await commitIdentity(null, { global: true });
        if (out.identity.problem) out.identityCommands = [...IDENTITY_COMMANDS];
      }
      return out;
    }));
    return list.map(withModels);
  }

  // #111: an installed CLI's entry gets the models its account offers (the CLI's model cache, cli-sessions.js
  // cachedModels: Codex), so the Setup and Settings can warn when the orchestrator's models are missing; no
  // `models` without a cache (nothing known)
  function withModels(entry) {
    if (!entry.path) return entry;
    const models = cachedModels(entry.id).map((m) => m.id);
    return models.length ? { ...entry, models } : entry;
  }

  // #312: the CLI's own sign-in probe (`codex login status`) run with the account's variable only:
  // true/false, or null when the CLI has no probe or is not installed. Its output is not returned.
  async function probeAccount(id, env) {
    if (!TOOLS.find((t) => t.id === id)?.auth) return null;
    const s = await toolSignIn(id, env);
    return s.installed ? s.signedIn : null;
  }

  // #312: a provider account's folder: signed in or not, and its login command (packages/engine/domains/cli/provider-accounts.js)
  async function accountStatus({ provider, dir } = {}) {
    const status = await providerAccounts.accountStatus({ provider, dir, probe: probeAccount });
    return { ...status, loginCommand: providerAccounts.accountLoginCommand(provider, dir) };
  }

  // #902: whether each CLI is signed in on its own default folder (dirs: cliConfigDirs)
  const defaultChecks = {
    // the folder's credentials and, on macOS, the Keychain (accountStatus never asks it)
    claude: async (dirs) => claudeSignedIn({ env: { CLAUDE_CONFIG_DIR: dirs.claude } }),
    codex: async (dirs) => (await providerAccounts.accountStatus({
      provider: 'codex', dir: dirs.codex, probe: (id, env) => probeAccount(id, { ...env, ...NO_API_KEYS }),
    })).signedIn,
    grok: async (dirs) => fs.existsSync(dirs.grok) && (await toolSignIn('grok', NO_API_KEYS)).signedIn,
  };

  // #907: one CLI's default folder, checked now; false for a provider that is not a CLI of the app
  async function signedInOnDefault(provider) {
    if (!Object.hasOwn(defaultChecks, provider)) return false;
    return defaultChecks[provider](cliConfigDirs(ctx.host.cliHome));
  }

  // #902: the CLIs signed in on their own default folder; a probe that fails leaves only its CLI out
  async function signedInDefaults(dirs) {
    const found = await Promise.all(Object.entries(defaultChecks).map(async ([id, signedIn]) => {
      try { return (await signedIn(dirs)) ? id : null; } catch (e) { console.error(`accounts import, ${id}:`, e); return null; }
    }));
    return found.filter(Boolean);
  }

  // #902: the first activation of Accounts v2, in the background: never rejects, an error is logged. Does nothing
  // with the flag off or an import already recorded, so both ways to turn the flag on call it freely
  async function importAccounts() {
    const ws = ctx.ws;
    const wanted = () => readSettings(ws).accountsV2 === true && !readConfig(ws).importedAt;
    try {
      if (!wanted()) return;
      // the caller answers first: the Keychain's reader is synchronous
      await new Promise((resolve) => { setImmediate(resolve); });
      const defaultDirs = cliConfigDirs(ctx.host.cliHome);
      const signedIn = await signedInDefaults(defaultDirs);
      if (!wanted()) return; // turned off, or imported, during the probes
      await accountsImport.importAccounts(ws, { registered: turnAccountOptions(ws).accounts, defaultDirs, signedIn });
      ctx.events?.emit('accounts:changed', {}); // #907: the windows list again
    } catch (e) { console.error('accounts import:', e); }
  }

  return {
    accountStatus,
    envDetails,
    importAccounts,
    signedInOnDefault,
  };
};

module.exports.toolSignIn = toolSignIn;
