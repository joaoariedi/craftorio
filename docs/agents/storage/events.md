# Recorded events

The recorded events of each project and the global ones in `<workspace>/events/`, cleaned before they are saved (#1002).
Repeated failures are one occurrence with a count, and only waits expire (#1003). A reader continues from a cursor (#1005).
Explicit rules decide where each saved event goes (#1007).

## The events folder (#1002)

Files only, written by `packages/engine/domains/events/event-hub.js`. They are the only copy: the events are not in the
SQLite index. Only old waits are ever removed (Retention, below).

Each host starts the hub before any other engine part (`engine-events.js`, #1006;
[startup order](../engine/served-engine.md)), and `setWorkspace` changes its folder. A change of workspace first writes what is in
memory to the previous folder; earlier events are never copied or moved. With no workspace and no identity an event is
one line on stderr and is not saved.

| Event | Folder |
|---|---|
| Has a valid `scope.projectId` | `<workspace>/events/projects/<projectId>/` |
| Has no project | `<workspace>/events/global/` |
| No workspace is open | `~/.craftorio/events/<instanceId>/` |

- Each folder has `waits.jsonl` (kind `wait`) and `events.jsonl` (every other kind), one record of
  `packages/shared/event-record.js` per line. The first write creates them; reading creates nothing.
- The folder follows `scope.projectId`, never `scope.kind`. An event whose project id is not a plain folder name is
  kept as global, without the id. Removing a project leaves its events.

## Cleaning

It comes before the write queue, in the cause, evidence, correlation, actions and context, names of facts included:

- secrets (`scrub` of `packages/engine/domains/evidence/findings.js`);
- the home path becomes `~`, a Windows one also as Git Bash, WSL or Cygwin writes it (`/c/…`, `/mnt/c/…`); a link of any scheme loses user, password, query and fragment;
- a text the recorder cut loses its last word, which may be half a credential;
- outside a project's folder, `projectId`, `itemId` and `runId` are null and a path inside the workspace becomes
  `<workspace>`. A project's name typed as plain text is not detected: the code that records a global event leaves it out.

An event whose cleaning fails is kept without any of these texts, with `evidence.truncated` true.

## Occurrences (#1003)

`packages/engine/domains/events/occurrences.js` decides, with no disk access, whether a cleaned event repeats, replaces or
closes one already known. It groups failures, waits and plain progress (kind `progress` with a numeric
`evidence.facts.percent`) of one project and `correlation.subject`. Any other event, and one with no subject, is a record
of its own.

| `resolution.state` | When |
|---|---|
| `open` | a failure or a wait that still stands |
| `resolved` | a failure closed by a success, start, skip or removal |
| `superseded` | a failure replaced by a new occurrence |
| `ended` | a wait that finished; it started at `time.occurredAt` and ended at `resolution.at` |
| `noted` | a success, progress or decision |

- **Repeat**: a failure with the name, attempt (`correlation.id`), code and facts of the open one. The record keeps its
  `id` and `time.occurredAt`; `count` grows and `time.lastSeenAt` moves forward. The `cause` does not count. Evidence that
  was cut or dropped hides a changed fact, but two different codes are always two occurrences.
- **New occurrence**: anything else, also after a closed one. Its `resolution.previousId` is the previous failure.
- **Wait**: one entry for an attempt, whatever its facts say. A wait of another attempt ends it. Waits have no `previousId`.
- **Progress**: one record for an attempt, with its latest state (facts, `cause`, `actions`, `context`). What closes its
  action ends it, with no change to the record: progress after that is a new one. Changes of step, group and run are not
  grouped.
- **Closing**: a `success`, or a name ending in `.started` or `.skipped`, closes the failures and waits of its subject and
  action (the first two parts of the name); `.removed` closes all of the subject. `resolution.by` is the closing event and
  `resolution.at` its `time.occurredAt`. A failure or a wait closes nothing by its name.
- A new hub continues what it finds saved, read in the batch before the folder's first write. Outside a project's folder
  the project is not saved. After a restart there, an event that names a project does not continue or close a saved
  occurrence, and one that names none may continue or close a saved occurrence that was of a project, when subject and
  action are the same. It takes an invalid project id, or events received with no workspace open.
- A subject that cleaning changed in more than the home path, wherever it has it, no longer tells it from another: its
  events are not grouped.

## Routing (#1007)

After an event is saved, `packages/engine/domains/events/event-router.js` reads its rule, hands the record to the
consumers in effect, and the hub saves the routing state as one more line with the same `id` and `position`.

| `routing.state` | When | `routing.consumers` |
|---|---|---|
| `unmapped` | no rule, or a rule with no consumer in effect; no second line | `[]` |
| `routed` | at least one consumer in effect | their names, also one that then failed |
| `discarded` | a rule with `discard: true`; the record stays in the history | `[]` |

- **Rules**: `packages/engine/service/event-policies.js` has one entry per event; its header says how to add a policy and a
  consumer. The service area `events.js` connects them to every hub of the process, through a change of workspace, until
  `shutdown()`. The events module knows neither the service nor the Oracle.
- **In effect**: a notice or wake-up that already exists is recorded by name (`existing-notice`, `existing-oracle`) and
  never called. Any other consumer counts only once it is registered.
- **Once per record**: only the first save of a record is handed over, never a repeat, a count, a closing or a routing state.
  A record continued after a restart keeps its saved routing and is not handed over, an `unmapped` one included. A consumer
  receives what is saved after it is registered, with nothing sent again.
- **Failures**: consumers run after the save, outside it, and nobody waits for their answer. One that throws or rejects is
  one line in the app log, with its name and the event's. An event saved just before the process ends may stay `unmapped`.

## Writing and damaged lines

- An update, the routing state included, is one more line with the same id. A new occurrence or state goes in the next batch. A change of only the count
  waits until a minute after the occurrence's last write; `flush()` and `flushSync()` write it at once. An update renews
  `time.recordedAt` when it is written.
- Lines are only added, whole, except by the retention of waits.
- A failed write stays in memory for the next batch or flush, and the app log
  says so once until a batch works. When a disk that fills up takes a part of a batch, only the records not saved wait.
- A last line cut by a crash is left as it is and the next write starts on a new line. Reading skips a damaged line and
  counts it in `skipped`.
- An id saved more than once (an update, a retried write, the synchronous flush of a fatal exit) is read once, as last
  written.

## Identity, position and cursor (#1005)

- **Identity**: the `id` the recorder made. It is the same in every read, after a restart and after an update.
- **Position**: `position`, a safe integer the hub sets when it accepts the event: microseconds of the clock, or the last one
  plus 1 when that is not greater. It orders the records of an answer. An update, and an occurrence continued after a
  restart, keep the first one. When the clock was set back, the folder's first read moves what waits to be written above
  what is saved. A line saved before #1005 has none: it is ordered by `time.occurredAt` and never rewritten to add one.
- **Read**: `readAfter(context, { projects, globalEvents }, cursor)` of the hub resolves to `{ records, skipped, cursor, resync }`:
  what `context` may see and was saved after the cursor, each id once in its latest state, by position. With a null cursor it
  is everything. An occurrence that changed comes again with the same `id` and `position`: replace it by id. A last line
  with no end is left for a later read. The other reads keep the order of the files.
- **Cursor**: a text to hand back as it is (`packages/engine/domains/events/event-cursor.js`). For each project asked for, and
  the global events, it has the time of the read and the last visible line read in each file (a digest, and which of the
  equal lines). It has no position, as a late write or another process may save an older event after a newer one was read, and
  no byte offset, which would show the size of hidden records. A project not in the cursor is read from its start; one not
  asked for leaves the new cursor.
- **Resync**: the answer has no records, a null cursor and `resync`: `expired` when a removed wait is newer than the cursor or
  a marked line is gone, `malformed` when the text is no cursor of this version. One expired project is enough. The reader
  drops what it has and reads again with a null cursor.
- **Access**: the cursor is no permission; each read applies the rule of #1004. A denied project is not read, never causes a
  resync, and leaves the same entry as a project with no events.

## Retention (#1003)

- Only waits expire, after `notificationRetentionDays` of the workspace settings (30 with no workspace; `0` keeps them
  all). An ended wait's age counts from its end, an open one's from `time.lastSeenAt`. Everything else stays.
- The check runs before the folder's first write and at most once a day after that. It replaces `waits.jsonl` whole, without
  the lines of the expired waits; the other lines, damaged ones included, stay byte for byte. When the file's size changed
  since it was read, another process wrote to it: nothing is removed until the next check.
- **Oldest valid cursor**: `oldest-cursor.json` in the folder has the newest `time.recordedAt` among the removed waits. It
  is saved before they leave and never moves back. `oldestCursor(projectId)` returns it (null when nothing expired;
  `oldestCursor(null)` for the events with no project): a reader whose cursor is older missed waits and reads all again.
