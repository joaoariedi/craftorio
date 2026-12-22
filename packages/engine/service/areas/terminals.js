// Service area: embedded terminals (xterm.js in the UI + node-pty here, packages/engine/domains/machine/terminals.js). Opens a
// session's live log or CLI, a Sessions screen CLI, a shell in a workspace or project folder, a
// suggested command (an install command, #147), an account's sign-in on its own profile (#910), a gate's diff and the
// supervisor's chat; 'term:data' / 'term:exit' go out on `events`, and a CLI that stops to wait for the user becomes a notification.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  accountEnv,
  resolveCommand,
} = require('../../engine/providers');
const simulation = require('../../engine/simulation');
const projects = require('../../domains/project/projects');
const Language = require('@craftorio/shared/language');
const registry = require('@craftorio/shared/providers');
const skills = require('../../domains/agents/skills');
const supervisor = require('../../domains/supervisor/supervisor');
const notifier = require('../../domains/workspace/notifications');
const { accountLoginCommand } = require('../../domains/cli/provider-accounts');
const { Terminals } = require('../../domains/machine/terminals');
const workspace = require('../../domains/workspace/workspace');
const { SCOPE_HINT } = require('../../domains/usage/actions-usage');
const { LIZARD_INSTALL } = require('@craftorio/shared/architecture-model');
const {
  followFile,
  followSession,
} = require('../../domains/session/session-tail');
const {
  installCommands,
  pipInstallCommands,
  signInCommands,
} = require('../../domains/machine/install-commands');
const {
  BUNDLED_SKILLS_DIR,
  clientError,
  cliEnv,
  folderMatcher,
  q,
  requireId,
} = require('../common');

module.exports = (ctx) => {
  // CLIs in Sessions terminals that stop and wait for the user
  const waiting = new notifier.WaitDetector({ onWaiting: (id, info, message) => ctx.notify(notifier.sessionNotice(id, info, message)) });
  const terminals = new Terminals((channel, payload) => {
    if (channel === 'term:data') waiting.output(payload.id, payload.data);
    if (channel === 'term:exit') waiting.close(payload.id);
    ctx.events.emit(channel, payload);
  });

  // Interactive chat with the supervisor about a run: the provider's CLI in the run folder, with the
  // run report written to supervisor/context.md and a first message that points to it.
  function supervisorChatSpec(runId) {
    const runDir = ctx.runFolder(runId);
    const cfg = supervisor.supervisorConfig(runDir, ctx.workflowDirs());
    simulation.refuseReal(`the supervisor's CLI (${cfg.provider.command || 'claude'})`);
    const skill = skills.resolveSkill([ctx.ws.skills, BUNDLED_SKILLS_DIR], 'run-supervisor');
    const ctxFile = path.join(runDir, 'supervisor', 'context.md');
    fs.mkdirSync(path.dirname(ctxFile), { recursive: true });
    fs.writeFileSync(ctxFile, supervisor.runReport(runDir, { workflowsDir: ctx.workflowDirs() }));
    const cmd = resolveCommand(cfg.provider.command || 'claude');
    if (!cmd) throw new Error(`The supervisor needs ${cfg.provider.command}, which is not installed.`);
    // #327: the [Language] line of Settings › Language leads its first message (one line: a CLI argument)
    const first = `${Language.languageLine(workspace.readSettings(ctx.ws))} You are the supervisor of the multi-agent workflow run in this folder. Read ${path.join(skill.path, 'SKILL.md')} (your method) and supervisor/context.md (the run report); events.jsonl, sessions/ and the other files have the details. Then explain briefly what happened in this run and wait for my questions. Do not change any file.`;
    // read-only: the CLI's own plan mode, sandbox or tool list (its adapter's readOnlyChatArgs)
    const args = registry.byType(cfg.provider.type)?.readOnlyChatArgs?.({ model: cfg.model, skillDir: skill.path, prompt: first }) || [first];
    return { title: `supervisor · ${path.basename(runDir)}`, cwd: runDir, file: cmd.file, args, env: cliEnv() };
  }

  // A program in a pseudoterminal. .cmd/.bat shims (npm-installed CLIs) run through cmd.exe;
  // node-pty re-quotes array arguments on Windows, so cmd.exe gets its command line as a single string.
  // `windowsPty` tells xterm.js the program runs in ConPTY: ConPTY reflows the lines itself on a
  // resize, and xterm reflowing them too leaves pieces of the old layout on screen (full-screen
  // CLIs like Grok's end up garbled).
  function openProgram(spec, cols, rows) {
    const win = process.platform === 'win32';
    const shim = win && /\.(cmd|bat)$/i.test(spec.file);
    const opened = terminals.open({
      ...spec, cols, rows,
      file: shim ? 'cmd.exe' : spec.file,
      args: shim ? `/d /s /c "${[spec.file, ...spec.args].map(q).join(' ')}"` : spec.args,
    });
    return win ? { ...opened, windowsPty: { backend: 'conpty', buildNumber: Number(os.release().split('.')[2]) || undefined } } : opened;
  }

  // A shell in a folder of the workspace or of a project (Open the worktree at a gate)
  function shellSpec(folder) {
    const dir = path.resolve(String(folder || ''));
    const inside = [ctx.ws.root, ...projects.listProjects(ctx.ws.projects).map((x) => x.folder)].filter(Boolean).some((d) => folderMatcher()(dir, d));
    if (!inside) throw new Error('The folder is outside the workspace and the projects.');
    if (!fs.existsSync(dir)) throw new Error(`Folder not found: ${dir}`);
    const win = process.platform === 'win32';
    return { title: path.basename(dir), cwd: dir, file: win ? 'cmd.exe' : process.env.SHELL || '/bin/sh', args: [], env: cliEnv() };
  }

  // A command the app suggests (#147: an install command, gh's billing scope; #319: a CLI's sign-in)
  // in a shell in the workspace folder; the shell stays open afterwards to show the result or finish
  // a login. Any other command is refused: the play buttons only send these fixed strings (#398: the
  // same Homebrew-aware list as the hints; `opts.brew` overrides the lookup). One env for the whole
  // terminal, with the folders detection searched (#397), so the shell left open finds the CLI too.
  // #202: every variant of lizard's install on this platform (the one the facts gave stays valid when Python
  // was installed since) and, where this machine has no one-line one, the Quality tab's "pip install lizard"
  // (LIZARD_INSTALL).
  function commandSpec(command, platform = process.platform, opts = {}) {
    const allowed = [...Object.values(installCommands(platform, opts)), ...Object.values(signInCommands()), ...pipInstallCommands(platform), SCOPE_HINT, LIZARD_INSTALL].filter(Boolean);
    if (!allowed.includes(command)) throw new Error('Only the commands the app suggests can run in a command terminal.');
    const cwd = ctx.ws.root || os.homedir();
    const env = cliEnv(platform);
    if (platform === 'win32') return { title: command, cwd, file: 'cmd.exe', args: `/s /k "${command}"`, env };
    const shell = process.env.SHELL || '/bin/sh';
    return { title: command, cwd, file: shell, args: ['-c', `${command}; exec '${shell}'`], env };
  }

  // #783: in simulation a virtual terminal shows the command, as cli-setup's machineSpawn does: no real process
  // ever starts. onClose: called when the terminal is closed
  function openSimulated(spec, shown, onClose) {
    const start = (write) => {
      write(`$ ${shown}\n(simulated: no command runs in simulation)\n`);
      return onClose;
    };
    return { ...terminals.openVirtual({ title: spec.title, start }), cwd: spec.cwd };
  }

  // #910: the provider's own sign-in on one account's profile. The window names the account and nothing else. A
  // command is never accepted: it would run anything on this machine. Nor is a folder or a provider: a wrong one signs
  // the owner out of another account. Both come from the saved account (areas/accounts.js accountToSignIn, which also
  // refuses). The folder goes in this terminal's environment only: in the command's text each shell would need its own
  // quoting, and in process.env it would move the other accounts' CLIs.
  function openAccountSignIn({ kind: _kind, accountId, cols, rows, ...others }) {
    // neither the name nor the value of the field: a credential may have been sent by mistake
    if (Object.keys(others).length) throw clientError('An account sign-in takes only accountId, cols and rows.');
    const { provider, type, dir, onClose } = ctx.accountToSignIn(accountId);
    const consoleLogin = !!registry.byId(provider)?.consoleApi && type === 'api';
    const keyLogin = consoleLogin && dir && process.platform === 'linux';
    const command = keyLogin ? 'Claude API key' : consoleLogin ? 'claude auth login --console' : signInCommands()[provider];
    const spec = keyLogin ? {
      title: command, cwd: os.homedir(), file: process.execPath,
      args: [path.join(__dirname, '../claude-key-login.js')],
      env: { ...cliEnv(), ELECTRON_RUN_AS_NODE: '1' },
    } : consoleLogin ? {
      title: command, cwd: os.homedir(), file: process.platform === 'win32' ? 'cmd.exe' : 'claude',
      args: process.platform === 'win32' ? '/d /s /c "claude auth login --console"' : ['auth', 'login', '--console'],
      env: { ...cliEnv() },
    } : commandSpec(command);
    if (consoleLogin) {
      for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL']) delete spec.env[key];
    }
    if (simulation.simulationOnly()) return openSimulated(spec, consoleLogin ? command : accountLoginCommand(provider, dir) ?? command, onClose);
    const folder = accountEnv(registry.byId(provider).type, { dir });
    // adding an account never creates its folder
    for (const profile of Object.values(folder)) fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
    return { ...openProgram({ ...spec, env: { ...spec.env, ...folder }, onExit: onClose }, cols, rows), cwd: spec.cwd };
  }

  function openTerminal(request) {
    const { kind, runId, sessionId, cols, rows, ...opts } = request;
    if (kind === 'account-sign-in') return openAccountSignIn(request);
    if (kind === 'supervisor') return openProgram(supervisorChatSpec(runId || ctx.liveRun(null)?.runId), cols, rows);
    if (kind === 'shell') return { ...openProgram(shellSpec(opts.folder), cols, rows), cwd: path.resolve(String(opts.folder)) };
    if (kind === 'command') {
      const spec = commandSpec(opts.command);
      if (simulation.simulationOnly()) return openSimulated(spec, opts.command); // the allow list above still applies
      simulation.refuseReal(`the command "${opts.command}"`);
      return { ...openProgram(spec, cols, rows), cwd: spec.cwd };
    }
    if (kind === 'diff') {
      const spec = ctx.gateDiffSpec({ runId, approvalId: opts.approvalId, file: opts.file });
      return { ...openProgram(spec, cols, rows), cwd: spec.cwd };
    }
    if (kind === 'cli-resume' || kind === 'cli-new') {
      // #275: resuming needs the conversation's id (a new one has none yet)
      if (kind === 'cli-resume') requireId(sessionId, 'session id');
      const spec = ctx.cliSessionSpec({ kind, sessionId, ...opts });
      const opened = openProgram(spec, cols, rows);
      waiting.watch(opened.id, { title: spec.title });
      return { ...opened, cwd: spec.cwd };
    }
    // #465: a deterministic step's log (`path` in the run's logs/) or the base check's (`projectId`),
    // followed in this process as it grows; read-only like a live session
    if (kind === 'log' || kind === 'base-check') {
      // #275: a base-check terminal names the project it follows: say so when it is missing
      if (kind === 'base-check') requireId(opts.projectId ?? sessionId, 'project id');
      const target = ctx.logTarget(kind === 'log' ? { runId, logPath: opts.path ?? sessionId } : { projectId: opts.projectId ?? sessionId });
      return terminals.openVirtual({ title: target.title, start: (write) => followFile(target.file, write) });
    }
    const spec = ctx.terminalSpec(runId, sessionId, kind === 'cli' ? 'cli' : 'live');
    if (kind !== 'cli') {
      // live: follow the log in this process (see packages/engine/domains/machine/terminals.js for why not a child process)
      // #275: the run folder and the session id are the last two args: the native craftorio-tail
      // binary takes no script argument before them (Node's session-tail.js does)
      const [runDir, id] = spec.args.slice(-2);
      return terminals.openVirtual({ title: spec.title, start: (write) => followSession(runDir, id, write) });
    }
    return openProgram(spec, cols, rows);
  }

  return {
    commandSpec,
    openProgram,
    openTerminal,
    terminals,
    waiting,
  };
};
