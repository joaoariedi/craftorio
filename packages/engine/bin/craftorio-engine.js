#!/usr/bin/env node
// The `craftorio-engine` bin (the engine package's, phase 2 of docs/reorganisation-study-2026-10.md;
// `npm run serve` at the repository root). Runs the engine as a server: the HTTP/WebSocket API
// (packages/engine/server) and the UI in a browser (the folder the root package.json's `craftorio.ui`
// names, served from the app root), or in
// the desktop app of another computer (Settings › Execution › Engine, apps/desktop/host/engine-connection.js).
//   npm run serve -- [--port 7300] [--host 127.0.0.1 | tailscale | <ip>] [--allow-host <name>]... [--insecure-http] [--workspace <dir>] [--fronts <id,id>] [--health-port 17300]
//
// The fronts it serves (phase 4, #590, docs/agents/engine/fronts.md): the composition of the UI app it
// serves (`<multiagent.ui>/../composition.js`, apps/web/composition.js), every installed front
// without one; --fronts narrows it to a list of ids (a one-front engine: its channels plus the
// kernel's, the others answer 404; the page stays the app's generated one).
//
// The token is full control of this machine (a shell, gate approval, paid runs, #479): the banner
// says so and prints the URL that carries it once (clear it from the shell history).
// The token comes from CRAFTORIO_SERVER_TOKEN, else a random one is generated; open the printed
// URL (it carries the token once, then a cookie keeps it). A desktop app saves the token: set
// CRAFTORIO_SERVER_TOKEN so it stays the same across restarts. Same workspace as the app unless
// --workspace is given; like the app, the server locks its workspace (#112): it refuses to start on a
// workspace the desktop app (or another server) has open. Runs need the same account as the app: sign in from the browser UI (the
// sign-in page opens on this machine) or set CRAFTORIO_AUTH=off. A desktop app on another computer
// cannot sign this server in (the sign-in page would open here): it uses CRAFTORIO_AUTH=off.
//
// Outside sessions on this machine (#42): the control channel (packages/engine/control), as in the desktop app, while
// its setting is on: its own loopback port, token and allowlist in <workspace>/control/endpoint.json, removed on stop.
//
// --host tailscale listens on this computer's Tailscale address only (100.64.0.0/10), not on the
// local network. Outside 127.0.0.1 the traffic is plain HTTP: put it behind a reverse proxy with TLS
// (on a tailnet WireGuard already encrypts it; `tailscale serve` adds HTTPS). Any other address
// (0.0.0.0, a LAN IP) is refused unless --insecure-http is given: only behind a VPN or a TLS proxy.
//
// Whether it answers (#975): GET http://127.0.0.1:<port + 10000>/health (--health-port), answered by a thread of its own
// also while the engine's is held; a stall of 30 s is recorded and said once (domains/machine/engine-watchdog.js). This
// process only guards the engine, its child process, so SIGTERM and Ctrl+C end both within 10 s whatever the engine does
// (domains/machine/engine-guard.js): the engine itself is bin/engine-server.js.
//
// HTTPS over Tailscale (#541): leave the server on 127.0.0.1 and run `tailscale serve --bg 7300`
// (it proxies only to loopback, not to this machine's own Tailscale IP). `tailscale serve` forwards
// the browser's Host (`<machine>.<tailnet>.ts.net`), which a loopback server refuses (DNS rebinding,
// SEC-16) unless allowed: this machine's MagicDNS name (`tailscale status --json`, Self.DNSName) is
// read at start, and --allow-host <name> (repeatable) adds names. The banner lists them; without
// Tailscale the server starts with the loopback names only and says so.

//
// Its identity (#1001, domains/machine/instance-identity.js): made on the first start and kept in the data folder;
// CRAFTORIO_INSTANCE_ID sets another. Refused (another running engine has it), the engine goes on without one and says why.

require('../domains/workspace/legacy-env'); // before the guard reads the data folder's variable
const {
  guard,
  instanceIdentity,
  isGuarded,
} = require('../domains/machine/engine-guard');

if (isGuarded()) require('./engine-server');
else {
  const { cause } = instanceIdentity();
  if (cause) console.error(cause);
  guard(__filename);
}
