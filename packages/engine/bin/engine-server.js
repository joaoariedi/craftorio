// @ts-check
// The served engine itself (the `craftorio-engine` bin starts it as its child process, #975: domains/machine/engine-guard.js):
// the options, what it serves and its token are described in craftorio-engine.js.

require('../domains/workspace/legacy-env'); // MULTIAGENT_* → CRAFTORIO_* for scripts and shells written before the rename (T2b)
// #1006: before every other engine module, so a failure from here on is recorded
require('../domains/events').startEvents({ identity: () => require('../domains/machine/engine-guard').instanceIdentity() });
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { recordEvent } = require('@craftorio/shared/event-record');
const workspace = require('../domains/workspace/workspace');
const { createControlChannel } = require('../control');
const { createService, warmLoginShellPath } = require('../service');
const {
  createServer,
  normalizeHostName,
} = require('../server');
const { createAuth, fileStorage } = require('../domains/account/auth');
const authConfig = require('../domains/account/auth-config');
const runOwner = require('../domains/run/run-owner');
const {
  isLoopback,
  isTailscaleIp,
  lanAddresses,
  resolveListenHost,
} = require('../server/listen-host');
const { onStop } = require('../domains/machine/engine-guard');
const {
  endedStallOf,
  interruptedHeartbeat,
  startWatchdog,
  STALL_MS,
} = require('../domains/machine/engine-watchdog');
const { appPackage, appRoot } = require('../domains/workspace/app-root');

function parseArgs(/** @type {string[]} */ argv) {
  /** @type {{ port: number, host: string, healthPort: number | null, workspace: string | null, insecureHttp: boolean, fronts: string[] | null, allowHosts: string[] }} */
  const a = { port: 7300, host: '127.0.0.1', healthPort: null, workspace: null, insecureHttp: false, fronts: null, allowHosts: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => { const v = argv[++i]; if (v === undefined) throw new Error(`Missing value for ${k}`); return v; };
    if (k === '--port') a.port = Number(next());
    else if (k === '--health-port') a.healthPort = Number(next());
    else if (k === '--host') a.host = next();
    else if (k === '--allow-host') a.allowHosts.push(next());
    else if (k === '--insecure-http') a.insecureHttp = true;
    else if (k === '--workspace') a.workspace = path.resolve(next());
    else if (k === '--fronts') a.fronts = next().split(',').map((x) => x.trim()).filter(Boolean);
    else throw new Error(`Unknown argument: ${k}`);
  }
  if (!Number.isInteger(a.port) || a.port < 0 || a.port > 65535) throw new Error('--port must be a number between 0 and 65535.');
  if (a.healthPort !== null && (!Number.isInteger(a.healthPort) || a.healthPort < 0 || a.healthPort > 65535)) throw new Error('--health-port must be a number between 0 and 65535.');
  return a;
}
// #975: the health check's port when none is given: the same one at every start, 0 (any free one) when there is none
const healthPortOf = (/** @type {{ port: number, healthPort: number | null }} */ { port, healthPort }) => healthPort ?? (port && port + 10000 <= 65535 ? port + 10000 : 0);

// Opens the sign-in page in this machine's browser (and prints it, for a headless machine).
function openBrowser(url) {
  console.log(`Sign-in page: ${url}`);
  const [cmd, args] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', `start "" "${url}"`]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: process.platform === 'win32' }).on('error', () => {}).unref();
  } catch { /* printed above */ }
}

// This machine's MagicDNS name, the Host `tailscale serve` forwards (#541): { name } or { name: null,
// why }. Never fails the start: Tailscale missing, stopped or slow means loopback names only.
function readMagicDnsName() {
  return new Promise((resolve) => {
    execFile('tailscale', ['status', '--json'], { timeout: 3000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      let status = null;
      try { status = JSON.parse(stdout); } catch { /* below */ }
      if (!status) {
        const why = err?.code === 'ENOENT' ? 'the tailscale command is not installed or not on the PATH'
          : err?.killed ? 'tailscale status did not answer' : 'tailscale status failed';
        return resolve({ name: null, why });
      }
      if (status.BackendState && status.BackendState !== 'Running') return resolve({ name: null, why: `Tailscale is ${status.BackendState}` });
      const name = String(status.Self?.DNSName || '').replace(/\.$/, '');
      resolve(name ? { name } : { name: null, why: 'Tailscale has no MagicDNS name for this machine' });
    });
  });
}

// the composition of the UI app this server serves (apps/web/composition.js: `{ fronts: [ids] }`), if any
function uiComposition() {
  const ui = appPackage().craftorio?.ui;
  const file = ui ? path.join(appRoot(), ui, '..', 'composition.js') : null;
  if (!file || !fs.existsSync(file)) return null;
  const def = require(file);
  return Array.isArray(def.fronts) ? def.fronts : null;
}

// #1006: a start refused without an error to throw. The cause is fixed: no address and no path, as no workspace is
// open for the hub to take its path out
const startRefused = (/** @type {string} */ cause) => recordEvent({ kind: 'failure', name: 'engine.startup.failed', module: 'transport', cause });

const args = parseArgs(process.argv.slice(2));
const listen = resolveListenHost(args.host, os.networkInterfaces(), { insecureHttp: args.insecureHttp });
if (listen.error) {
  console.error(listen.error);
  startRefused('The address to listen on was refused.');
  process.exit(1);
}
/** @type {{ dir: string | null, source: string | null, fallback?: string }} */
const found = args.workspace ? { dir: args.workspace, source: 'arg' } : workspace.resolveWorkspace();
const ws = workspace.setupWorkspace(String(found.dir || found.fallback), { persist: !['arg', 'env', 'simulation'].includes(String(found.source)), check: false });

// One engine per workspace (#112): the desktop app holds this lock on the workspace it opens, and so
// does the server; two engines on one workspace would take each other's runs for interrupted.
/** @type {{ ok: boolean, holder?: any, release?: () => void }} */
const lock = runOwner.lockWorkspace(ws.root, { app: appRoot(), server: true });
if (!lock.ok) {
  const h = lock.holder;
  console.error(`This workspace is already open${h ? ` in process ${h.pid} on ${h.host}, since ${h.started_at}` : ' in another copy of the app'}: ${ws.root}`);
  console.error('Close the desktop app (or the other server) on this computer first, or pass --workspace <another folder>.');
  startRefused('The workspace is already open in another engine.');
  process.exit(1);
}

// #1008: the lock is ours, so the previous engine on this workspace is gone: read before the new watchdog replaces it
const heartbeatFile = path.join(ws.root, 'engine-heartbeat.json');
const interrupted = interruptedHeartbeat(heartbeatFile);

// #975: from here on, what holds this thread is seen from outside it. CRAFTORIO_ENGINE_STALL_MS: a shorter stall, for checks
/** @type {ReturnType<typeof createService> | null} */
let started = null;
const watchdog = startWatchdog({
  folder: ws.engineStalls, heartbeat: heartbeatFile, port: healthPortOf(args), stallMs: Number(process.env.CRAFTORIO_ENGINE_STALL_MS) || STALL_MS,
  onStall: (stall) => started?.reportStall(stall), onError: (message) => console.error('health check:', message),
});

// The account session of the server lives next to the user's home, readable only by this user
// (there is no OS encryption here as in the desktop app).
const accountFile = path.join(os.homedir(), '.craftorio', 'server-account.json');
// T2c: a server signed in before the rename to Craftorio keeps its session (copied once, the old file left)
const legacyAccountFile = path.join(os.homedir(), '.multiagent-orchestrator', 'server-account.json');
if (!fs.existsSync(accountFile) && fs.existsSync(legacyAccountFile)) {
  try {
    fs.mkdirSync(path.dirname(accountFile), { recursive: true });
    fs.copyFileSync(legacyAccountFile, accountFile);
    fs.chmodSync(accountFile, 0o600);
  } catch { /* signs in again */ }
}
const authOff = !authConfig.enabled || process.env.CRAFTORIO_AUTH === 'off';
const storage = fileStorage(accountFile);
const auth = createAuth({
  url: authOff ? '' : process.env.CRAFTORIO_SUPABASE_URL || authConfig.url,
  key: authOff ? '' : process.env.CRAFTORIO_SUPABASE_KEY || authConfig.publishableKey,
  providers: authConfig.providers,
  required: !authOff,
  storage: {
    ...storage,
    setItem: (k, v) => { storage.setItem(k, v); try { fs.chmodSync(accountFile, 0o600); } catch { /* Windows: per-user profile folder */ } },
  },
  openExternal: async (url) => openBrowser(url),
});

const service = createService({
  host: {
    // no system trash on a server: removed skills/workflows go to <workspace>/.trash
    trashItem: async (p) => {
      const dest = path.join(ws.root, '.trash', `${Date.now()}-${path.basename(p)}`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(p, dest);
    },
    appVersion: appPackage().version,
    isPackaged: false,
    // the engine host's language, as the app's app.getLocale(): an unset Interface and the agents' default follow it (#424)
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
  },
  fronts: args.fronts || uiComposition(),
});
started = service;
service.setWorkspace(ws);
// #1008: once, in the workspace's events. The cause is unknown (R22); names and times only. A stall in progress when it
// was ended is told by its own notice (reportEarlierStalls): the record only links it, and sends none (its policy)
if (interrupted) {
  try {
    const stall = endedStallOf(ws.engineStalls, interrupted.pid);
    recordEvent({
      kind: 'failure', name: 'engine.process.interrupted', module: 'transport', cause: 'unknown',
      evidence: { facts: { lastBeatAt: interrupted.lastBeatAt, startedAt: interrupted.startedAt ?? null, stall: stall?.id ?? null } },
    });
  } catch (e) { console.error('engine interrupted:', e.message); }
}
const cleanup = () => service.cleanupWorktrees().catch((e) => console.error('worktree cleanup:', e.message));
cleanup();
// then every 30 minutes, as in the app (#202)
setInterval(cleanup, 30 * 60 * 1000).unref();
service.clearPastedImages();

// #42: never given the server's token: the channel makes its own
const control = createControlChannel({ service });
const updateControl = () => control.update().then((s) => {
  if (s.error) console.error(s.error);
  return s;
}, (e) => console.error('control channel:', e.message));
service.events.on('settings:changed', updateControl);

const token = process.env.CRAFTORIO_SERVER_TOKEN || crypto.randomBytes(24).toString('base64url');
// a loopback server answers only the loopback names and these (#541); another address answers any Host
const loopback = isLoopback(listen.host);
/** @type {import('http').Server | null} */
let server = null;
// Beyond this machine: the addresses another computer can type (Tailscale's first), and where the
// desktop app takes them.
function printRemoteAccess(host, port) {
  const wildcard = host === '0.0.0.0' || host === '::';
  const addrs = wildcard ? lanAddresses(os.networkInterfaces()) : [{ address: host, tailscale: isTailscaleIp(host) }];
  const at = (a) => (a.address.includes(':') ? `[${a.address}]` : a.address);
  for (const a of addrs) console.log(`  reachable at http://${at(a)}:${port}${a.tailscale ? '  (Tailscale: this machine\'s MagicDNS name works too)' : ''}`);
  const first = addrs[0] ? `${at(addrs[0])}:${port}` : `<this machine>:${port}`;
  console.log(`Desktop app on another computer: Settings › Execution › Engine › Change… › Remote engine, address ${first}, and the token.`);
  if (!process.env.CRAFTORIO_SERVER_TOKEN) console.warn('The token changes at every start: set CRAFTORIO_SERVER_TOKEN to keep it (the desktop app saves it).');
  if (!addrs.every((a) => a.tailscale)) console.warn('Listening beyond this machine over plain HTTP (--insecure-http): only behind a VPN or a reverse proxy with TLS.');
  if (addrs.some((a) => a.tailscale)) console.log('On a tailnet WireGuard encrypts the traffic; `tailscale serve` adds HTTPS.');
}

// The names a loopback server answers besides localhost, 127.0.0.1 and [::1] (#541), never the token.
function printAllowedHosts(names, magic) {
  const unread = magic.name ? '' : `Tailscale's name not read: ${magic.why}`;
  if (names.length) {
    console.log(`Also answers (tailscale serve): ${names.join(', ')}${unread ? ` (${unread})` : ''}`);
  } else {
    console.log(`Answers only localhost, 127.0.0.1 and [::1] (no --allow-host; ${unread}): behind \`tailscale serve\` pass --allow-host <machine>.<tailnet>.ts.net.`);
  }
}

(async () => {
  await warmLoginShellPath(); // #657: before the first request, so no lookup of a CLI holds the engine for it
  const magic = loopback ? await readMagicDnsName() : { name: null };
  const allowedHosts = loopback ? [...new Set([...args.allowHosts, magic.name].map(normalizeHostName).filter(Boolean))] : [];
  const http = createServer({ service, auth, token, allowedHosts });
  server = http;
  http.listen(args.port, listen.host, async () => {
    const { port } = /** @type {import('net').AddressInfo} */ (http.address());
    const host = listen.host;
    const shown = host === '0.0.0.0' || host === '::' ? os.hostname() : host.includes(':') ? `[${host}]` : host;
    console.log(`Craftorio engine server — workspace ${ws.root}`);
    console.warn('The token is full control of this machine (a shell, gate approval, paid runs): share it only with yourself.');
    console.log(`Open: http://${shown}:${port}/?token=${encodeURIComponent(token)}`);
    console.log('  (shown once: the page keeps it in a cookie; clear this line from the shell history and the terminal\'s scrollback if others can read them.)');
    watchdog.ready();
    const health = await watchdog.port;
    if (health) console.log(`Health check (this machine only, no token): http://127.0.0.1:${health}/health`);
    service.reportEarlierStalls();
    if (loopback) printAllowedHosts(allowedHosts, magic);
    else printRemoteAccess(host, port);
    const opened = await updateControl();
    if (opened?.enabled) console.log(`Control channel for outside sessions on this machine: ${opened.file}`);
    if (authOff) console.warn('Sign-in is off: runs do not need an account.');
    else {
      const s = await auth.refresh().catch(() => auth.state());
      console.log(s.user ? `Account: ${s.user.email}` : 'Not signed in: sign in from the browser UI before starting runs.');
    }
  });
})();

let stopping = false;
const stop = async () => {
  if (stopping) return; // Ctrl+C reaches this process and its guard, which asks too
  stopping = true;
  // #1008: first, so an exit forced by the timeout below is an orderly stop too, and before the lock goes to the next engine
  watchdog.markStopped();
  setTimeout(() => process.exit(0), 3000).unref();
  service.shutdown();
  const closed = new Promise((resolve) => { if (server) server.close(resolve); else resolve(null); });
  // #42: the endpoint file goes before the lock: the next engine on this workspace writes its own
  await control.stop().catch((e) => console.error('control channel:', e.message));
  lock.release?.();
  await closed;
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
onStop(stop);
