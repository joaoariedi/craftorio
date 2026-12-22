# Nothing long on the engine's thread (#657)

The engine serves every screen and every run from one thread: what may run on it, what goes to a worker thread, and how a program is called.

- **The rule**: while a synchronous call runs, no channel answers, so the app draws no menu and no
  list. Work that grows with the project (reading or parsing its files) never runs on that thread.
- **The limit** (#975): no channel and no periodic check holds the thread for more than **200 ms** at a time.
  The exceptions are listed under "Over the limit" below.
- **A run's log** (`events.jsonl`, up to hundreds of MB) is never read whole on the thread. `run-log.js` keeps what it
  read and reads only what the log grew: `lightEvents` (without the streamed output), `warmLight` and `eachEvent` (in
  slices), `whenRead` (a channel that draws from logs). Automatic retrospectives are off by default. When enabled in
  Skills > Self-improvement, they read logs in a worker
  (`domains/night/retrospective-evidence.js`), and only for a finding the caps let start.
- **A finding that waits costs nothing while nothing changes** (#983, `service/retrospective-wake.js`). Once a minute,
  after a run's end and after a saved setting, the engine compares what could let one start (mode, caps, budgets,
  prices, time zone, provider, day, Night watch, room in the daily cap, reservations, open proposals) and the index's
  `spendRevision` with those of the last evaluation. Only a difference evaluates the findings again. A start that
  failed is tried again after 1 minute, then after twice as long each time, up to 16.
  **Something new that can let a finding start is added to `conditions`**, or the finding waits for another change.
  Measured for 10 minutes each on a synthetic workspace (2,000 runs, summaries of 114 KB, 12 findings with no price),
  counting the holds of 250 ms or more:

  | Retrospectives | Code | Holds | Held in total | Longest |
  |---|---|---|---|---|
  | On | before #975 | 19 | 129.0 s | 15.4 s |
  | On | after #975 | 103 | 78.4 s | 2.2 s |
  | On | after #983 | 0 | 0 s | none |
  | Off | after #983 | 0 | 0 s | none |
- **The month's usage is computed in a worker and shared** (#983): `ctx.monthBudget()` (`service/areas/usage.js`), never
  `usage.budgetBaseline` on the engine's thread, which reads every run's summary. It is kept until a run's recorded
  spending, an agent's turn, the budgets, the prices, the time zone or the month changes; the CLIs' use outside the
  app is at most a minute old. It is a promise: check again, after the `await`, what may have changed meanwhile.
- **The memory guard's history** (#1033) is read from the index (`guard_events`, [index-db.md](../storage/index-db.md)),
  never from the runs' logs: `settings:machineProfile` read 7 days of them at once and held the engine for 260 s. The
  events of before the table are imported once, in slices (`domains/workspace/guard-history.js`). Its two time limits
  are checked in the slow suite (`machine-profile-500-runs.slow.test.js`).
- **One answer reads a thing once**: inside `readOnce(fn)`, `once(key, read)` (`read-once.js`) gives each run, workflow
  and project default read before. Forgotten when the answer ends.
- **The import graph** (affected-tests.js) goes through `packages/engine/engine/import-graph.js`:
  `testMap`, `affectedTests`, `relatedTests` and `classifyFailures` with the same arguments and result
  as a Promise, run in one worker thread (`import-graph-worker.js`). Engine code never calls those
  four in affected-tests.js directly; scripts do, since nobody waits for them. Measured on this
  repository: the map held the engine for 10 s and the affected tests for 6 s. `changedFiles` (several
  git calls) goes through the same file and worker.
- **Another long computation**: a worker file of its own started with `workerClient`
  (`packages/engine/domains/machine/worker-client.js`), which keeps one worker for the next calls.
  Only plain data crosses (no functions, no class instances).
- **After the `await`**: Stop may have been pressed, or another agent of the step may have run, while the
  work was awaited. Check `this.abort.signal.aborted` before starting anything, and take a counter's
  value before the `await`, never after it.
- **A program** (git, a CLI, a build): an asynchronous call (`git` of worktree.js, `runCommand`). A
  synchronous one stays only where it was measured short, or where nothing may run in between (the
  roadmap's dispatch, `roadmap-files.js`), and then never bare (`execFileSync`, `spawnSync`): git goes
  through `gitSync` (`engine-git.js`) and anything else through `timed(what, fn)` (`blocking.js`), so the
  measurement below names it.
- **The commit or the branch of a folder**: `headOf(dir)` (`git-head.js`), which reads git's files and
  starts no program. What git says of a full commit id never changes: keep it (`gitAtCommit` of
  `repository-workflows.js`).
- **What rarely changes is not worked out again on every list**: a workflow file is parsed and checked
  once per text (`run/load.js`, `workflowVersion(file)`); each caller of `loadWorkflow` gets its own copy.
- **What changes often is pushed, not asked for**: the engine sends `runs:queue-changed` when the run
  queue changed (`service/run-queue-push.js`); a window asks for `runs:queue` only as it opens, when its
  connection comes back and once a minute.
- **Still synchronous, on purpose**: the roadmap's dispatch, the template filters that read git
  (`run/templates.js`: a template is drawn in one go), the ship guard and the local docs' commits. All
  are short git calls, counted by the measurement.

## Over the limit

Measured on a synthetic workspace (1,200 runs, logs of 40 MB, 900 issues), none was left over 200 ms; the longest was
143 ms (the first `runs:list`, which reads every run). What stays synchronous and grows with the workspace, so look here first:

| Piece | Measured | Why it stays |
|---|---|---|
| `po:ask`, reading the backlog and the runs | 134 ms | One picture of the project per question. The runs' logs are read in slices before it |
| `roadmap:pause`, and the roadmap's dispatch | 118 ms | Nothing may run between its reads and its writes: two dispatches never interleave. Its logs are read in slices before it |
| `backlog:get` | 97 ms | One draw of the whole backlog, over files already read |
| `releases:list` | 96 ms | Short git calls, each named |

## Measuring it

- **While the app runs** (`service/areas/engine-load.js`): every channel is timed and a beat every 100 ms
  tells how late the event loop runs. The engine's log has an `engine load: …` line for an answer that
  took 500 ms or more and for a hold of 250 ms or more, with what held it and the channels that waited.
  The channel `engine:load` gives the whole report (times and names, never an argument). Each line has its time.
- **What is timed** (#975, `blocking.js`): the channels; what `timed`, `named` and `timedAs` run (git, the periodic
  checks, the listeners, the recovery, the dispatch); and what those start, after an `await` or in a callback, as
  `<name> (later)`. Short calls of a name are summed. Work nobody named reads `callback <kind>`. **A new timer or
  listener goes through `timedAs(what, fn)`**.
- **On demand**: `npm run engine:load` starts seven simulated runs on a clone of this repository, asks the
  menu's and the lists' channels and prints each one's p50, p95 and longest answer. `-- --busy N` adds N
  processes that only use CPU. It exits 1 when a channel is over **the target: 95 answers in 100 in
  under 500 ms** (`engine-load-657.slow.test.js` checks the same).
- **The numbers of #657** (seven runs, 80 questions per channel, the same computer): the slowest p95 went
  from 128 ms to 26 ms, and with `--busy 40` from 9.9 s to 153 ms. The longest hold with `--busy 40` went
  from 905 ms, 41 holds, to 505 ms, one hold: the first `workflows:list`, which reads every workflow.
- **Looking for what holds it**: read `synchronous work` in that report first. Many short calls add up:
  `workflows:list` parsed every workflow and started git twice per question.
- **A test** proves it by order, never by a clock: ask a channel again and again while the work runs
  and count the answers given before it ends
  (`packages/engine/test/service/engine-answers-during-test-graph-657.test.js`), or count the reads
  (`engine-answers-during-retrospectives.test.js`). A limit in milliseconds goes to the slow suite
  (`retrospective-tick-2000-runs.slow.test.js`: under 50 ms with 2,000 runs).

## When it does not answer (the served engine, #975)

- **The watchdog** (`domains/machine/engine-watchdog.js`) is a thread beside the engine's. It reads a beat, the work in
  progress and the channels waiting from shared memory, so it goes on while the engine's thread is held. It only
  reports: it restarts nothing and answers no gate. The desktop app has none.
- **Its health check**: `GET http://127.0.0.1:<port + 10000>/health` ([served-engine.md](served-engine.md)).
- **A stall** is 30 s without a beat. Its record is `<workspace>/engine-stalls/<start>.json`, written while the thread is
  still held: `startedAt`, `endedAt`, `lastedMs`, `work` (outermost first), `waiting` (channels), `reported`. The newest
  50 are kept.
  - `endedAt: null`: the engine was ended, or is still held. `lastedMs` is then right to 5 s.
  - `work: ["start-up"]`: it was not listening yet. An empty `work`: no JavaScript was running (a native call, or the
    garbage collector between two callbacks).
  - A computer that slept is no stall: both threads stopped.
- **It is told once** (`service/areas/engine-stalls.js`): a notification and a line in the Oracle's panel, when the
  engine answers again or at its next start. No model is called.
- **The heartbeat** (#1008): while the engine beats, the watchdog's thread rewrites `<workspace>/engine-heartbeat.json`
  every 2 s (whole or absent): `{ pid, startedAt, lastBeatAt, stopped: false }`. It is outside `engine-stalls/`, so the
  stall list and its trimming never see it.
  - An orderly stop (SIGINT, SIGTERM, the guard's `onStop`) marks it `stopped: true` first, before the lock is released;
    the thread writes it no more (the board's `heart` slot keeps the two threads from writing it at once).
  - The next start reads it once it holds the workspace lock, before its own watchdog replaces it. Not stopped: it
    records one `engine.process.interrupted` (`cause: 'unknown'`, R22; `evidence.facts`: `lastBeatAt`, `startedAt`,
    `stall`). `stall` is the id of that engine's stall with `endedAt: null`, if any: its notice is the only one, the
    record sends none (policy `unmapped`).
  - A computer that slept is no interruption until it starts again with `stopped: false`; `lastBeatAt` is then the time
    before the sleep. A missing or unreadable file records nothing and never stops the start.
- **The two hangs of 2026-12-16** (over 5 minutes) have no known cause: the next one leaves a record.
