# The served engine: its health and its stop (#975)

How to ask `npm run serve` whether it answers, how it stops, its identity, what a failed start leaves, and who may see recorded events.

- **Two processes**: `npm run serve` is a light guard (`packages/engine/domains/machine/engine-guard.js`) and the engine,
  its child (`packages/engine/bin/engine-server.js`). Signal the guard, never the child.
- **Health**: `GET http://127.0.0.1:17300/health` (the port plus 10000, `--health-port` for another; any free one when it
  is taken, and the start prints it). Loopback only, no token. 200 when the engine answers, 503 when not, with
  `{ answering, since, starting, work, waiting }`: names and times only. It answers while the engine's thread is held.
- **Stop**: SIGTERM or Ctrl+C asks for the orderly stop (3 s at most). After 6 s the guard ends the engine and every
  process under it, so all is over within 10 s; the next start opens the workspace and recovers the runs. On Windows
  only Ctrl+C does this: any other signal ends the guard at once, and the engine then stops by itself.
- **Identity (#1001)**: each installation has a stable private id, known before a workspace opens
  (`packages/engine/domains/machine/instance-identity.js`). An installation is its data folder: `CRAFTORIO_USER_DATA`, else
  the app's one in the user's home (`~/.config/craftorio` on Linux). Two engines meant to be separate need two data folders.
  - The id is made on the first start and kept in `<data folder>/instance-id`; it is never the process id. Its own folder is
    `<data folder>/instances/<id>/`, readable by its owner only (on Windows, as private as the user's profile).
  - `CRAFTORIO_INSTANCE_ID` sets another one: letters, digits, `-` and `_`, 64 at most. It is not kept: set it at every start.
  - The guard claims the id in `~/.craftorio/instances/<id>/` while it runs and gives it to its engine. The same id in
    another running installation of this user (the same override, a copied data folder) is refused.
  - Refused, or a folder that cannot be written: `instanceIdentity()` (`engine-guard.js`) gives a null `id` and `folder` and a
    `cause` with no local path. The start prints the cause on stderr and the engine goes on without an identity.
- **Startup order (#1006)**: the event hub is the first engine part to start, right after `legacy-env` (in the desktop app,
  `apps/desktop/host/main.js`, also after `ignoreBrokenPipe()`) and before any other engine module. Require new modules
  below `startEvents()` (`packages/engine/domains/events/engine-events.js`). The guard is not the engine and starts no hub.
  - Before the workspace opens, a record goes to `~/.craftorio/events/<instanceId>/`. The identity is asked for only then: the
    desktop app claims none in a normal start. `setWorkspace` then moves the hub to the workspace's folder.
  - No identity and no workspace: each record is one clean line on stderr, with its name and cause, and no folder is made.
  - A hub that cannot start, or an identity that throws, is one line on stderr, and the engine goes on.
  - A start refused with `process.exit(1)` and no error (the address, a held workspace) records `engine.startup.failed` itself,
    with a fixed cause: no path and no address. So does the desktop app for an error while it opens, with the error's
    message; the error is thrown again.
- **Fatal error (#1006)**: saved as `engine.process.crashed` before the process ends, with the same exit code. It is observed with
  `uncaughtExceptionMonitor`; never add an `uncaughtException` or `unhandledRejection` listener, which would keep the process
  alive. In Electron the error dialog still shows, and an unhandled rejection is only a warning, so it is not recorded.
  The process's `exit` event writes what is left in memory: Electron emits it for `app.quit()` and `app.exit()` too.
- **Who sees recorded events (#1004)**: one rule, `canSee(context, record)` of the events entry
  (`packages/engine/domains/events/event-access.js`). No channel reads events yet; each one that will passes its caller's context.
  - The holder of the server's token is the owner (`createOwnerContext()`): every project and the global events. The Monitor
    webhook and the mockup live links have keys of their own and never get this context.
  - Any other caller gets `createCallerContext({ projects, globalEvents })`. Global events, and those written with no workspace
    open, need their own permission: `projects: 'all'` does not include them. An unknown caller sees nothing.
  - A denied project looks like one that does not exist, with no error or log line. So filter all that a hub answers:
    `visibleHistory` (also the count of damaged lines) and `visibleCursor`. Count only the visible records.
  - Check each record at its delivery, as the hub saved it: a revocation (`revokeProject(id)`, `revoke()`) also stops a replay
    or a live delivery under way.
  - **Continuing (#1005)**: a channel that reads events calls the hub's `readAfter(context, { projects, globalEvents }, cursor)`,
    which applies the rule by itself, and gives its client the new `cursor` to send back. With `resync` `expired` or
    `malformed`, the client drops what it has and reads again with no cursor: [events.md](../storage/events.md).
  - A record with a top-level `sealed` other than `false` is for nobody, the owner included.
- What a stall leaves: [engine-thread.md](engine-thread.md).
